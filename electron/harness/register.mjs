import { createHash, randomUUID } from 'node:crypto'
import { normalizeAssistantPermission, assertAssistantPermission } from '../../shared/assistantPermission.js'
import { passageNeighborhoods, passageConversation, prepareReviewContext } from './reviewContext.mjs'
import { mkdir, mkdtemp, readFile, rename, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import workerSource from './reviewMcp.cjs?raw'
import { discover, installationFromFile, probe, runtimeModels, runtimePath } from './launch.mjs'
import { openReviewSession } from './runReview.mjs'
import { saveReview, loadReviews } from '../../shared/chapterReviewFiles.mjs'

export function registerHarness({ ipcMain, trusted, project, app, dialog }) {
  let runtimes = []
  const registry = join(app.getPath('userData'), 'assistant-installations.json')
  const sessionRoot = join(app.getPath('userData'), 'assistant-sessions')

  async function readNativeSession(path, input) {
    try {
      const saved = JSON.parse(await readFile(path, 'utf8'))
      if (saved.messageId === input.previousMessageId && saved.checkpoint === (input.contextCompactedAt || 0) &&
          typeof saved.nativeSessionId === 'string') return saved.nativeSessionId
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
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
  let warm
  async function release() {
    const old = warm
    warm = null
    if (!old) return
    old.sender?.removeListener('destroyed', old.onDestroyed)
    old.session?.close()
    await rm(old.temp, { recursive: true, force: true, maxRetries: 3 })
  }
  app.on('before-quit', () => {
    running?.controller.abort()
    void release().catch(error => console.error('Pinax session cleanup', error))
  })

  async function readTarget(input) {
    const active = await project.getActive()
    if (!active) throw new Error('请打开本地作品')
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
      const { active, chapter } = await readTarget(input)
      return (await loadReviews(active.directory, chapter.relativePath)).map(report => ({
        ...report, stale: report.contentHash !== chapter.contentHash
      }))
    }
    if (action !== 'run' && action !== 'compact') throw new Error('未知操作')
    if (running) throw new Error('本地助手正在回答另一个问题')
    const controller = new AbortController()
    const abortOnDestroy = () => controller.abort(new Error('助手窗口已关闭'))
    event.sender.once('destroyed', abortOnDestroy)
    running = { id: input.requestId, controller, sender: event.sender }
    const stop = () => warm?.session?.close(controller.signal.reason)
    controller.signal.addEventListener('abort', stop, { once: true })
    const timeout = setTimeout(() => controller.abort(new Error('助手响应超时')), 300000)
    let keep = false
    try {
      if (action === 'compact') {
        const messages = input.messages
        if (!Array.isArray(messages) || messages.length !== 2 || messages[0]?.role !== 'system' ||
            messages[1]?.role !== 'user' || !messages.every(item => typeof item.content === 'string')) {
          throw new Error('无法读取待压缩的对话。')
        }
        const runtime = await resolveRuntime(input.runtime)
        controller.signal.throwIfAborted()
        await release()
        const temp = await mkdtemp(join(tmpdir(), 'pinax-compact-'))
        warm = { temp }
        const cwd = await runtimePath(runtime, temp)
        controller.signal.throwIfAborted()
        warm.session = openReviewSession(runtime, cwd, null, input.model || '')
        await warm.session.start()
        controller.signal.throwIfAborted()
        const prompt = messages[0].content + '\n最多输出 1,000 字。以下是只用于总结的对话记录。\n\n' + messages[1].content
        const text = (await warm.session.prompt(prompt, () => {})).trim()
        controller.signal.throwIfAborted()
        if (!text || text.length > 1600) throw new Error('未取得合适长度的上下文摘要，原对话保持不变。')
        return { text }
      }
      const [runtime, { active, chapter }] = await Promise.all([resolveRuntime(input.runtime), readTarget(input)])
      const question = String(input.question || '').trim()
      if (!question && active.mode !== 'read-write') throw new Error('请以可写方式打开作品以保存报告')
      const writingDirection = typeof input.writingDirection === 'string' ? input.writingDirection.slice(0, 2800) : ''
      const settings = Array.isArray(input.settings) ? input.settings.filter(e => typeof e?.name === 'string' && typeof e.content === 'string') : []
      const refs = await project.listText({ kind: 'reference' })
      if ((await project.getActive())?.projectId !== active.projectId) throw new Error('作品已切换，请重试')
      controller.signal.throwIfAborted()
      const editPolicy = runtime.name === 'agy' && question && active.mode === 'read-write' && input.permission?.mode && input.permission.mode !== 'read'
        ? normalizeAssistantPermission(input.permission, { bookId: input.bookId, chapterId: input.chapterId, sessionId: input.sessionId })
        : null
      const chapterEditsAllowed = Boolean(editPolicy)
      const identity = JSON.stringify([active.directory, active.projectId, input.bookId, input.sessionId,
        runtime.id, runtime.binary, input.model || '', chapterEditsAllowed])
      const key = JSON.stringify([event.sender.id, identity, input.contextCompactedAt || 0])
      const durable = runtime.name === 'agy' && question && input.sessionId && input.requestId
      const sessionLocation = durable ? join(sessionRoot, createHash('sha256').update(identity).digest('hex')) : null
      const nativeRecord = sessionLocation ? sessionLocation + '.json' : null
      // Retries of saved questions can predate the explicit attachment flag.
      const hasSelection = Boolean(question && (input.hasSelection || /^[^\n]+·选段\r?\n> /u.test(question)))
      const reuse = Boolean(question && input.sessionId && input.previousMessageId && warm?.key === key &&
        warm.lastMessageId === input.previousMessageId && warm.session.alive &&
        (durable || !hasSelection || (warm.passageSession && warm.contextChars < 8000)))
      if (!reuse) {
        await release()
        const temp = await mkdtemp(join(tmpdir(), 'pinax-review-'))
        const onDestroyed = () => {
          void release().catch(error => console.error('Pinax session cleanup', error))
        }
        warm = { key, temp, sender: event.sender, onDestroyed, passageSession: hasSelection, contextChars: 0 }
        controller.signal.throwIfAborted()
        event.sender.once('destroyed', onDestroyed)
        await writeFile(join(temp, 'tools.cjs'), workerSource)
        const [directory, bookRoot] = await Promise.all([runtimePath(runtime, temp), runtimePath(runtime, active.directory)])
        warm.bookRoot = bookRoot
        controller.signal.throwIfAborted()
        const worker = (runtime.host ? posix.join : join)(directory, 'tools.cjs')
        // The ACP working directory must outlive a process. Manuscript files
        // stay behind the per-process scoped MCP tools.
        let cwd = directory
        if (sessionLocation) {
          await mkdir(sessionLocation, { recursive: true, mode: 0o700 })
          cwd = await runtimePath(runtime, sessionLocation)
        }
        controller.signal.throwIfAborted()
        warm.session = openReviewSession(runtime, cwd, worker, input.model || '', { chapterEditsAllowed })
      }
      const { temp, session } = warm
      const chapters = await project.reviewChapters({ bookId: input.bookId, chapterId: input.chapterId,
        projectId: active.projectId, directory: active.directory })
      const index = JSON.stringify({ root: warm.bookRoot, chapters, currentId: input.chapterId })
      if (warm.bookIndex !== index) {
        await writeFile(join(temp, 'book.next'), index, { mode: 0o600 })
        await rename(join(temp, 'book.next'), join(temp, 'book.json'))
        warm.bookIndex = index
      }
      const grantFile = join(temp, 'edit-grant.json')
      const proposalFile = join(temp, 'edit-proposal.json')
      const turnId = randomUUID()
      if (chapterEditsAllowed) {
        const chapterIds = chapters.filter(item => item.file && (editPolicy.scope === 'book' || editPolicy.chapterIds.includes(item.id))).map(item => item.id)
        await rm(proposalFile, { force: true })
        await writeFile(grantFile, JSON.stringify({ turnId, chapterIds }), { mode: 0o600 })
      }
      let catalog
      const neighborhoods = hasSelection ? await passageNeighborhoods({
        chapter, chapterId: input.chapterId, question,
        passages: Array.isArray(input.passages) ? input.passages : input.passageText ? [{ chapterId: input.chapterId, text: input.passageText }] : [],
        async lookupTitle(title) {
          catalog ??= await project.manuscript({ action: 'catalog' })
          const matches = catalog?.find(book => book.id === input.bookId)?.chapters.filter(item => item.title === title)
          if (matches?.length === 1) return matches[0].id
          if (!matches?.length && chapter.text.split('\n', 1)[0].trim() === title) return input.chapterId
        },
        async readChapter(chapterId) {
          const source = await project.manuscript({ action: 'read', bookId: input.bookId, chapterId })
          return source?.projectId === active.projectId ? source : null
        }
      }) : []
      if (neighborhoods.length && (await project.getActive())?.projectId !== active.projectId) throw new Error('作品已切换，请重试')
      let resumed = false
      if (!reuse) {
        const previousNativeId = nativeRecord && input.previousMessageId ? await readNativeSession(nativeRecord, input) : undefined
        const connection = await session.start(previousNativeId)
        warm.nativeSessionId = connection?.nativeSessionId
        resumed = connection?.resumed === true
      }
      controller.signal.throwIfAborted()
      const prompt = !reuse && !resumed && question && typeof input.conversation === 'string'
        ? passageConversation(question, input.conversation) : question
      const turn = await prepareReviewContext(warm, chapter, settings, refs, prompt, { hasSelection, neighborhoods, chapterEditsAllowed, writingDirection })
      controller.signal.throwIfAborted()
      const onProgress = progress => {
        if (progress.tool?.name === 'read_chapter' && !progress.tool.input?.around) warm.passageSession = false
        if (typeof progress.result === 'string') warm.contextChars += progress.result.length
        if (!input.requestId || controller.signal.aborted || event.sender.isDestroyed()) return
        event.sender.send('pinax:chapter-review-progress', { requestId: input.requestId, progress })
      }
      let text
      try { text = (await session.prompt(turn.prompt, onProgress)).trim() }
      finally { if (chapterEditsAllowed) await rm(grantFile, { force: true }) }
      let edits
      if (chapterEditsAllowed) {
        const pending = await readFile(proposalFile, 'utf8').then(JSON.parse, error => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        if (pending?.turnId === turnId && Array.isArray(pending.changes)) {
          assertAssistantPermission(editPolicy, pending.changes, input.bookId)
          for (const targetId of new Set(pending.changes.map(change => change.targetId))) {
            const file = await project.manuscript({ action: 'read', bookId: input.bookId, chapterId: targetId })
            const body = file?.text.replace(/^\uFEFF/u, '')
            const hash = typeof body === 'string' ? createHash('sha256').update(body).digest('hex') : null
            for (const change of pending.changes.filter(edit => edit.targetId === targetId)) {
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
      if (!text && !edits?.length) throw new Error('助手未返回回答或可核对的改稿。')
      if (turn.nonce && await readFile(join(temp, 'chapter-read'), 'utf8').catch(() => '') !== turn.nonce) {
        throw new Error('助手未读取当前版本的原稿。请重试。')
      }
      if ((await project.getActive())?.projectId !== active.projectId) throw new Error('作品已切换，请重试')
      controller.signal.throwIfAborted()
      if (question) {
        if (!hasSelection && warm.chapterVersion !== turn.chapterVersion) warm.passageSession = false
        warm.contextChars += turn.prompt.length + text.length
        warm.chapterVersion = turn.chapterVersion
        warm.settingsVersion = turn.settingsVersion
        warm.lastMessageId = input.requestId
        keep = Boolean(input.sessionId && input.requestId)
        if (nativeRecord && warm.nativeSessionId) {
          try {
            await writeFile(nativeRecord + '.next', JSON.stringify({
              nativeSessionId: warm.nativeSessionId, messageId: input.requestId, checkpoint: input.contextCompactedAt || 0
            }), { mode: 0o600 })
            await rename(nativeRecord + '.next', nativeRecord)
          } catch (error) {
            console.error('Pinax session checkpoint:', error.code || error.name)
          }
        }
        return { text, sessionReused: reuse || resumed, ...(edits ? { edits } : {}) }
      }
      return await saveReview(active.directory, { file: chapter.relativePath, contentHash: chapter.contentHash, runtime: runtime.name, text })
    } finally {
      event.sender.removeListener('destroyed', abortOnDestroy)
      clearTimeout(timeout)
      controller.signal.removeEventListener('abort', stop)
      try {
        if (!keep) await release()
      } finally { running = null }
    }
  })
}
