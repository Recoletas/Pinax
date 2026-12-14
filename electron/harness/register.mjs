import { createHash, randomUUID } from 'node:crypto'
import { normalizeAssistantPermission, evaluateAssistantProposal } from '../../shared/assistantPermission.js'
import { passageNeighborhoods, passageConversation, prepareReviewContext } from './reviewContext.mjs'
import { mkdir, mkdtemp, readFile, rename, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateAssistantChanges } from '@pinax/core/assistantEditProposal'
import { stageTurnReferences } from './turnReferences.mjs'
import { nativeDelta } from './sessionHistory.mjs'
import workerSource from './reviewMcp.cjs?raw'
import catalogSource from './reviewToolCatalog.mjs?raw'
import socketSource from './toolSocket.mjs?raw'
import relaySource from './wslToolRelay.mjs?raw'
import searchSource from '../../shared/manuscriptSearch.mjs?raw'
import { boundReviewProject, kernelReviewProject, openKernelToolChannel } from './kernelTools.mjs'
import { discover, installationFromFile, probe, runtimeModels, runtimePath } from './launch.mjs'
import { openReviewSession } from './runReview.mjs'
import { saveReview, loadReviews } from '../../shared/chapterReviewFiles.mjs'
import { buildVerifiedReview } from '../../shared/reviewEvidenceValidator.mjs'
import { isReferenceOnlyQuestion } from '../../shared/projectWritingContext.mjs'

export function registerHarness({ ipcMain, trusted, project, app, dialog, kernelHost }) {
  const getActive = () => kernelHost?.getActive() || project.getActive()
  const stillActive = async active => {
    const current = await getActive()
    return current?.projectId === active.projectId && current.directory === active.directory && current.storage === active.storage
  }
  let runtimes = []
  const registry = join(app.getPath('userData'), 'assistant-installations.json')
  const sessionRoot = join(app.getPath('userData'), 'assistant-sessions')

  async function readNativeSession(path) {
    try { return JSON.parse(await readFile(path, 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const sessionPath = identity => join(sessionRoot, createHash('sha256').update(identity).digest('hex'))
  async function legacyBinding(identityParts, input) {
    if (!input.previousMessageId || input.historyBranch) return
    for (const editable of [false, true]) {
      const path = sessionPath(JSON.stringify([...identityParts, input.model || '', editable]))
      const record = await readNativeSession(path + '.json')
      if (record?.messageId === input.previousMessageId && record.checkpoint === (input.contextCompactedAt || 0)) {
        return { ...record, sessionId: input.sessionId, legacyCwd: path }
      }
    }
  }
  const workerDir = join(app.getPath('userData'), 'harness')
  const workerPath = join(workerDir, 'electron/harness/reviewMcp.cjs')
  let workerReady = false
  async function installWorker() {
    if (workerReady) return
    for (const [file, source] of [
      [join(workerDir, 'shared/manuscriptSearch.mjs'), searchSource],
      [join(workerDir, 'electron/harness/toolSocket.mjs'), socketSource],
      [join(workerDir, 'electron/harness/wslToolRelay.mjs'), relaySource],
      [join(workerDir, 'electron/harness/reviewToolCatalog.mjs'), catalogSource],
      [workerPath, workerSource]
    ]) {
      await mkdir(join(file, '..'), { recursive: true })
      const current = await readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (current !== source) {
        await writeFile(file + '.next', source)
        await rename(file + '.next', file)
      }
    }
    workerReady = true
  }
  const visible = ({ id, name, host, version, binary }) => ({ id, name, host, version, binary })
  async function readImports() {
    try { return JSON.parse(await readFile(registry, 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return []; throw error }
  }
  async function resolveRuntime(id) {
    const cached = runtimes.find(item => item.id === id)
    if (cached) return cached
    const [host, name] = JSON.parse(id)
    if (typeof host !== 'string' || host.startsWith('-') || !['codex', 'agy'].includes(name)) throw new Error('未知助手')
    const imported = (await readImports()).find(item => item.name === name && item.host === host)
    const runtime = await probe(imported || { host, name })
    runtimes = [...runtimes.filter(item => item.id !== id), runtime]
    return runtime
  }
  let importing = false
  let running
  const warmPool = new Map()
  let quitting = false
  async function release(entry) {
    if (!entry) return
    if (warmPool.get(entry.key) === entry) warmPool.delete(entry.key)
    clearTimeout(entry.timer)
    if (entry.onDestroyed) entry.sender.removeListener('destroyed', entry.onDestroyed)
    entry.session?.close()
    await entry.tools?.close()
    await rm(entry.temp, { recursive: true, force: true, maxRetries: 3 })
  }
  async function park(entry) {
    warmPool.set(entry.key, entry)
    entry.onDestroyed = () => { void release(entry).catch(error => console.error('Pinax session cleanup', error)) }
    entry.sender.once('destroyed', entry.onDestroyed)
    entry.timer = setTimeout(entry.onDestroyed, 10 * 60 * 1000)
    entry.timer.unref()
    if (warmPool.size > 3) await release(warmPool.values().next().value)
  }
  async function finishSession(entry, durable, activeProject) {
    if (!entry) return
    let parked = false
    try {
      for (const file of ['edit-grant.json', 'edit-proposal.json', 'references.json']) await rm(join(entry.temp, file), { force: true })
      if (durable && await stillActive(activeProject) && entry.nativeSessionId &&
          entry.session.alive && !quitting && !entry.sender.isDestroyed()) {
        await park(entry)
        parked = true
      }
    } finally { if (!parked) await release(entry) }
  }
  app.on('before-quit', () => {
    quitting = true
    running?.controller.abort()
    for (const entry of warmPool.values()) entry.onDestroyed()
  })

  async function readTarget(input) {
    const active = await getActive()
    if (!active) throw new Error('请打开本地作品')
    if (active.storage === 'data-kernel') {
      if (input.bookId !== active.projectId) throw new Error('作品已切换，请重试。')
      const kernel = kernelReviewProject(kernelHost, active)
      return { active, kernel, chapter: kernel.chapter(input.chapterId) }
    }
    const chapter = await project.manuscript({ action: 'read', bookId: input.bookId, chapterId: input.chapterId })
    if (!chapter || active.projectId !== chapter.projectId) throw new Error('当前章节未绑定原稿')
    return { active, chapter }
  }

  ipcMain.handle('pinax:chapter-review', async (event, action, input = {}) => {
    if (!trusted(event)) throw new Error('Untrusted request')
    if (action === 'discover') {
      runtimes = await discover(await readImports())
      return runtimes.map(visible)
    }
    if (action === 'import') {
      if (importing) throw new Error('文件选择窗口已打开。')
      importing = true
      try {
        const { canceled, filePaths } = await dialog.showOpenDialog({ title: '导入 Codex 或 Antigravity 可执行文件', properties: ['openFile'] })
        if (canceled || !filePaths.length) return null
        const installation = installationFromFile(filePaths[0])
        const found = await probe(installation)
        const others = (await readImports()).filter(item => item.host !== found.host || item.name !== found.name)
        await writeFile(registry + '.tmp', JSON.stringify([...others, installation]))
        await rename(registry + '.tmp', registry)
        runtimes = [...runtimes.filter(item => item.id !== found.id), found]
        return visible(found)
      } finally { importing = false }
    }
    if (action === 'models') {
      return runtimeModels(await resolveRuntime(input.runtime))
    }
    if (action === 'cancel') {
      if (running?.sender === event.sender && input.requestId === running.id) running.controller.abort(new Error('已停止回答'))
      return
    }
    if (action === 'list') {
      const { active, chapter, kernel } = await readTarget(input)
      if (kernel) return kernel.listReviews(chapter)
      return (await loadReviews(active.directory, chapter.relativePath)).map(report => ({
        ...report, stale: report.contentHash !== chapter.contentHash
      }))
    }
    if (action !== 'run' && action !== 'compact') throw new Error('未知操作')
    if (running?.controller.signal.aborted && running.sender === event.sender) await running.finished
    if (running) throw new Error('本地助手正在回答另一个问题')
    const controller = new AbortController()
    const abortOnDestroy = () => controller.abort(new Error('助手窗口已关闭'))
    event.sender.once('destroyed', abortOnDestroy)
    let finish
    const finished = new Promise(resolve => { finish = resolve })
    running = { id: input.requestId, controller, sender: event.sender, finished }
    let warm
    let durable = false
    let grace
    const stop = () => {
      if (!warm?.session) return
      if (quitting || event.sender.isDestroyed()) return warm.session.close(controller.signal.reason)
      grace = setTimeout(() => warm.session.close(controller.signal.reason), 3000)
      Promise.resolve(warm.session.cancelTurn()).catch(() => warm.session.close(controller.signal.reason))
    }
    controller.signal.addEventListener('abort', stop, { once: true })
    const timeout = setTimeout(() => controller.abort(new Error('助手响应超时')), 300000)
    let activeProject
    try {
      if (action === 'compact') {
        const messages = input.messages
        if (!Array.isArray(messages) || messages.length !== 2 || messages[0]?.role !== 'system' ||
            messages[1]?.role !== 'user' || !messages.every(item => typeof item.content === 'string')) {
          throw new Error('无法读取待压缩的对话。')
        }
        const runtime = await resolveRuntime(input.runtime)
        controller.signal.throwIfAborted()
        const temp = await mkdtemp(join(tmpdir(), 'pinax-compact-'))
        warm = { temp }
        const cwd = await runtimePath(runtime, temp)
        controller.signal.throwIfAborted()
        warm.session = openReviewSession(runtime, cwd, null, input.model || '')
        await warm.session.start(undefined, { ephemeral: true })
        controller.signal.throwIfAborted()
        const prompt = messages[0].content + '\n最多输出 1,000 字。以下是只用于总结的对话记录。\n\n' + messages[1].content
        const text = (await warm.session.prompt(prompt, () => {})).trim()
        controller.signal.throwIfAborted()
        if (!text || text.length > 1600) throw new Error('未取得合适长度的上下文摘要，原对话保持不变。')
        return { text }
      }
      const [runtime, { active, chapter, kernel }] = await Promise.all([resolveRuntime(input.runtime), readTarget(input)])
      activeProject = active
      const question = String(input.question || '').trim()
      // Decide once, before combining the user's words with prior turns or selected prose.
      const evidenceOnly = !question || isReferenceOnlyQuestion(String(input.authorQuestion || question))
      if (!question && active.mode !== 'read-write') throw new Error('请以可写方式打开作品以保存报告')
      const settings = !kernel && Array.isArray(input.settings) ? input.settings.filter(e => typeof e?.name === 'string' && typeof e.content === 'string' && !(evidenceOnly && e.kind === 'outline')) : []
      const refs = kernel ? [] : await project.listText({ kind: 'reference' })
      if (!await stillActive(active)) throw new Error('作品已切换，请重试')
      controller.signal.throwIfAborted()
      const editPolicy = question && active.mode === 'read-write' && input.permission?.mode && input.permission.mode !== 'read'
        ? normalizeAssistantPermission(input.permission, { bookId: input.bookId, chapterId: input.chapterId, sessionId: input.sessionId })
        : null
      const chapterEditsAllowed = Boolean(editPolicy)
      const identityParts = [active.directory, active.projectId, input.bookId, input.sessionId,
        runtime.id, runtime.binary]
      if (kernel) identityParts.push('data-kernel')
      const identity = JSON.stringify(identityParts)
      const key = JSON.stringify([event.sender.id, identity, input.contextCompactedAt || 0])
      durable = Boolean(question && input.sessionId && input.requestId)
      const sessionLocation = durable ? sessionPath(identity) : null
      const nativeRecord = sessionLocation ? sessionLocation + '.json' : null
      // Retries of saved questions can predate the explicit attachment flag.
      const hasSelection = Boolean(question && (input.hasSelection || /^[^\n]+·选段\r?\n> /u.test(question)))
      const cached = durable ? warmPool.get(key) : undefined
      const bindingId = kernel && durable ? 'binding-' + createHash('sha256').update(identity).digest('hex') : null
      const binding = bindingId ? kernel.query('runtime.readSession', { id: bindingId, withVersion: true }) : null
      const currentBinding = !kernel || (cached?.messageId === binding?.payload?.messageId &&
        cached?.nativeSessionId === binding?.payload?.nativeSessionId)
      let record = kernel ? binding?.payload : cached || nativeRecord && await readNativeSession(nativeRecord)
      if (!kernel && !record && durable && runtime.name === 'agy') record = await legacyBinding(identityParts, input)
      const delta = nativeDelta(record, input)
      const reuse = Boolean(currentBinding && cached?.session.alive && delta !== null)
      if (reuse) {
        warmPool.delete(key)
        clearTimeout(cached.timer)
        cached.sender.removeListener('destroyed', cached.onDestroyed)
        warm = cached
      } else {
        await release(cached)
        const temp = await mkdtemp(join(tmpdir(), 'pinax-review-'))
        warm = { key, temp, sender: event.sender, sessionId: input.sessionId, checkpoint: input.contextCompactedAt || 0 }
        controller.signal.throwIfAborted()
        await installWorker()
        const directory = await runtimePath(runtime, temp)
        controller.signal.throwIfAborted()
        const worker = await runtimePath(runtime, workerPath)
        // The ACP working directory must outlive a process. Manuscript files
        // stay behind the per-process scoped MCP tools.
        let cwd = directory
        if (sessionLocation) {
          await mkdir(sessionLocation, { recursive: true, mode: 0o700 })
          warm.legacyCwd = !kernel && delta !== null ? record?.legacyCwd : undefined
          cwd = await runtimePath(runtime, warm.legacyCwd || sessionLocation)
        }
        controller.signal.throwIfAborted()
        warm.session = openReviewSession(runtime, cwd, worker, input.model || '', { stateDirectory: directory, kernel: Boolean(kernel) })
        warm.tools = await openKernelToolChannel(runtime, worker, warm.session.close, controller.signal)
      }
      const { temp, session } = warm
      const titles = new Map(Array.isArray(input.chapterTitles) ? input.chapterTitles.filter(row => Array.isArray(row) && typeof row[1] === 'string') : [])
      const chapters = kernel ? kernel.chapters() : (await project.reviewChapters({ bookId: input.bookId, chapterId: input.chapterId,
        projectId: active.projectId, directory: active.directory })).map(row => ({ ...row, title: titles.get(row.id) || row.title }))
      const reader = kernel || boundReviewProject({
        bookId: input.bookId, currentId: input.chapterId, chapter, chapters,
        async readChapter(chapterId) {
          const file = await project.manuscript({ action: 'read', bookId: input.bookId, chapterId })
          if (file?.projectId !== active.projectId || !await stillActive(active)) throw new Error('作品已切换，请重试。')
          return file
        }
      })
      const writingDirection = evidenceOnly ? '' : kernel
        ? kernel.direction({ chapter, chapters, cursor: input.cursor })
        : typeof input.writingDirection === 'string' ? input.writingDirection.slice(0, 2800) : ''
      const turnId = randomUUID()
      const index = { kernel: Boolean(kernel), address: warm.tools.address, turnId, chapters, currentId: input.chapterId }
      await writeFile(join(temp, 'book.next'), JSON.stringify(index), { mode: 0o600 })
      await rename(join(temp, 'book.next'), join(temp, 'book.json'))
      const grantFile = join(temp, 'edit-grant.json')
      const proposalFile = join(temp, 'edit-proposal.json')
      let catalog
      const neighborhoods = hasSelection ? await passageNeighborhoods({
        chapter, chapterId: input.chapterId, question,
        passages: Array.isArray(input.passages) ? input.passages : input.passageText ? [{ chapterId: input.chapterId, text: input.passageText }] : [],
        async lookupTitle(title) {
          catalog ??= kernel ? [{ id: input.bookId, chapters }] : await project.manuscript({ action: 'catalog' })
          const matches = catalog?.find(book => book.id === input.bookId)?.chapters.filter(item => item.title === title)
          if (matches?.length === 1) return matches[0].id
          if (!matches?.length && chapter.text.split('\n', 1)[0].trim() === title) return input.chapterId
        },
        async readChapter(chapterId) {
          const source = await reader.chapter(chapterId)
          return source?.projectId === active.projectId ? source : null
        }
      }) : []
      if (neighborhoods.length && !await stillActive(active)) throw new Error('作品已切换，请重试')
      let resumed = false
      if (!reuse) {
        const previousNativeId = delta === null ? undefined : record?.nativeSessionId
        const connection = await session.start(previousNativeId, { ephemeral: !durable, previousUsage: record?.usage })
        warm.nativeSessionId = connection.nativeSessionId
        resumed = connection.resumed
        warm.messageId = resumed ? record.messageId : input.previousMessageId
      } else if (session.setModel) await session.setModel(input.model)
      controller.signal.throwIfAborted()
      let prompt = question
      if (!reuse && !resumed && question) prompt = passageConversation(question, input.conversation)
      else if (delta) prompt = '中途对话节选，仅供理解意图：\n' + delta + '\n\n本次作者问题：' + question
      const source = kernel && !question ? { ...chapter, text: chapter.sourceText } : chapter
      const attached = question && await stageTurnReferences({
        references: input.references, chapters, settings, kernel, turnId, temp
      })
      const turn = await prepareReviewContext(warm, source, settings, refs, prompt, {
        hasSelection, neighborhoods, chapterEditsAllowed, writingDirection, attached, kernel: Boolean(kernel), evidenceOnly,
        previousEdit: question && input.previousEdit !== warm.previousEdit ? input.previousEdit : ''
      })
      controller.signal.throwIfAborted()
      const onProgress = progress => {
        if (!input.requestId || controller.signal.aborted || event.sender.isDestroyed()) return
        event.sender.send('pinax:chapter-review-progress', { requestId: input.requestId, progress })
      }
      if (chapterEditsAllowed) {
        const chapterIds = chapters.filter(item => item.file && (editPolicy.scope === 'book' || editPolicy.chapterIds.includes(item.id))).map(item => item.id)
        await writeFile(grantFile, JSON.stringify({ ...editPolicy, turnId, chapterIds, bookChapterIds: chapters.filter(row => row.file).map(row => row.id) }), { mode: 0o600 })
      }
      controller.signal.throwIfAborted()
      if (!await stillActive(active)) throw new Error('作品已切换，请重试')
      warm.tools.begin(reader, {
        currentId: input.chapterId, chapters, turnId, review: evidenceOnly, signal: controller.signal
      })
      let text = ''
      let promptError
      try { text = (await session.prompt(turn.prompt, onProgress, { model: input.model, chapterEditsAllowed })).trim() }
      catch (error) {
        // A tool can finish before the assistant transport disconnects. Only
        // a validated proposal for this turn may survive that interruption.
        controller.signal.throwIfAborted()
        if (!chapterEditsAllowed) throw error
        promptError = error
        durable = false
      } finally {
        warm.tools.end()
        if (chapterEditsAllowed) await rm(grantFile, { force: true })
      }
      let edits
      if (chapterEditsAllowed) {
        const pending = await readFile(proposalFile, 'utf8').then(JSON.parse, error => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        if (pending?.turnId === turnId && Array.isArray(pending.changes)) {
          validateAssistantChanges(pending)
          evaluateAssistantProposal(editPolicy, pending.changes, input.bookId)
          const located = pending.changes.filter(row => row.kind === 'chapter' && row.field === 'content' && row.operation !== 'create')
          for (const targetId of new Set(located.map(change => change.targetId))) {
            // An edit must still match the live file, independently of the turn's pinned reads.
            const file = (await readTarget({ ...input, chapterId: targetId })).chapter
            const body = file?.text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
            const hash = typeof body === 'string' ? createHash('sha256').update(body).digest('hex') : null
            for (const change of located.filter(edit => edit.targetId === targetId)) {
              const offset = change.source?.offset
              if (!file || file.projectId !== active.projectId || change.kind !== 'chapter' || change.field !== 'content' ||
                  !['replace', 'delete'].includes(change.operation) || typeof change.before !== 'string' || !change.before ||
                  !Number.isSafeInteger(offset) || offset < 0 ||
                  change.source?.hash !== hash || body.slice(offset, offset + change.before.length) !== change.before) {
                throw new Error('原稿在助手读取后已变化，请重试这次修改。')
              }
            }
          }
          edits = pending.changes
        }
        await rm(proposalFile, { force: true })
      }
      controller.signal.throwIfAborted()
      if (promptError && !edits?.length) throw promptError
      if (!text && !edits?.length) throw new Error('助手未返回回答或可核对的改稿。')
      if (turn.nonce && await readFile(join(temp, 'chapter-read'), 'utf8').catch(() => '') !== turn.nonce) {
        throw new Error('助手未读取当前版本的原稿。请重试。')
      }
      if (!await stillActive(active)) throw new Error('作品已切换，请重试')
      controller.signal.throwIfAborted()
      const passages = question ? reader.passages() : []
      if (promptError) return { text: '', sessionState: 'interrupted', interrupted: true, edits, passages,
        interruption: promptError.message, desktopProjectId: active.projectId }
      if (question) {
        warm.chapterVersion = turn.chapterVersion
        warm.settingsVersion = turn.settingsVersion
        warm.writingDirectionVersion = turn.writingDirectionVersion
        warm.previousEdit = input.previousEdit
        warm.messageId = input.requestId
        warm.usage = session.usage
        if (nativeRecord && warm.nativeSessionId) {
          const nextBinding = {
            sessionId: input.sessionId, nativeSessionId: warm.nativeSessionId, messageId: input.requestId,
            usage: session.usage, legacyCwd: warm.legacyCwd, checkpoint: input.contextCompactedAt || 0
          }
          if (kernel) {
            kernel.command('runtime.saveSession', { id: bindingId, payload: nextBinding, expectedHash: binding.contentHash })
          } else {
            await writeFile(nativeRecord + '.next', JSON.stringify(nextBinding), { mode: 0o600 })
            await rename(nativeRecord + '.next', nativeRecord)
          }
        }
        return { text, passages, sessionState: reuse ? 'warm-reused' : resumed ? 'resumed' : 'created', nativeSessionId: warm.nativeSessionId, sessionReused: reuse || resumed, ...(edits ? { edits, desktopProjectId: active.projectId } : {}) }
      }
      let report
      try {
        report = JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, '$1'))
      } catch {
        throw Object.assign(new Error('助手未返回结构化核对报告，请重试。'), { code: 'ERR_REVIEW_FINDINGS_INVALID' })
      }
      const latest = await readTarget(input)
      if (latest.active.projectId !== active.projectId || latest.chapter.contentHash !== chapter.contentHash || latest.chapter.relativePath !== chapter.relativePath) {
        throw Object.assign(new Error('章节已变化，请重新读取原稿并核对。'), { code: 'ERR_REVIEW_STALE_CHAPTER' })
      }
      controller.signal.throwIfAborted()
      if (kernel) return kernel.saveReview(chapter, { runtime: runtime.name, findings: report?.findings })
      const payload = { file: chapter.relativePath, runtime: runtime.name, ...buildVerifiedReview(source.text, report?.findings) }
      return await saveReview(active.directory, { ...payload, contentHash: chapter.contentHash })
    } catch (error) {
      if (warm) {
        warm.chapterVersion = undefined
        warm.settingsVersion = undefined
        warm.writingDirectionVersion = undefined
      }
      throw controller.signal.reason || error
    } finally {
      clearTimeout(grace)
      event.sender.removeListener('destroyed', abortOnDestroy)
      clearTimeout(timeout)
      controller.signal.removeEventListener('abort', stop)
      try {
        await finishSession(warm, durable, activeProject)
      } finally { running = null; finish() }
    }
  })
}
