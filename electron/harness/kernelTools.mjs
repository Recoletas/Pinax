import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join, posix } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { listenForTools } from './toolSocket.mjs'
import { assistantText, assistantDirection } from '../../server/services/dataKernel/assistant.mjs'
import { checkStoryTime } from '../../server/services/dataKernel/storyTime.mjs'
import { chapterTitle, planChapterSearch } from '../../shared/manuscriptSearch.mjs'
import { turnPassages } from './turnReferences.mjs'

const MAX_BYTES = 2 * 1024 * 1024

export function kernelReviewProject(host, active) {
  const { projectId, directory } = active
  // This object lives for one request, even when the model session is reused.
  const manuscript = { files: new Map() }
  const dispatch = kind => (operation, input, view) => {
    if (host.getActive()?.directory !== directory) throw new Error('作品已切换，请重试。')
    const result = host.dispatch(kind, { operation, input, projectId }, view)
    if (!result.ok) throw Object.assign(new Error(result.error.message), result.error)
    return result.value
  }
  const query = dispatch('query')
  const command = dispatch('command')
  const read = chapterId => query('manuscript.read', { chapterId, maxBytes: MAX_BYTES }, manuscript)
  return {
    ...reviewTools(projectId, read, {
      chapter: read,
      search: input => query('manuscript.search', input, manuscript),
      time: input => query('assistant.checkTime', input, manuscript),
      continuity: input => query('assistant.continuity', input, manuscript),
      settings: input => query('assistant.findSettings', input)
    }),
    query, command,
    direction: context => assistantDirection(query, read, { ...context, projectId }),
    chapter(chapterId) {
      const row = read(chapterId)
      return { ...row, projectId, itemId: row.chapterId, sourceText: row.text, text: row.text.replace(/\r\n?/gu, '\n') }
    },
    chapters: () => query('manuscript.list', { metadata: true, force: true }, manuscript).data.chapters.map(row => ({
      id: row.chapterId, title: row.title, contentHash: row.contentHash, file: row.contentHash ? row.relativePath : null
    })),
    listReviews(chapter) {
      return query('runtime.listReviews', { chapterId: chapter.chapterId }).map(({ payload, ...meta }) => {
        const report = { ...payload, ...meta, stale: chapter.contentHash !== meta.contentHash }
        // MCP evidence uses raw offsets. The desktop prose editor uses LF.
        if (!report.stale && chapter.sourceText !== chapter.text && Array.isArray(report.findings)) {
          for (const finding of report.findings) for (const ref of finding.sourceRefs || []) {
            ref.offset = chapter.sourceText.slice(0, ref.offset).replace(/\r\n?/gu, '\n').length
            ref.quote = ref.quote.replace(/\r\n?/gu, '\n')
          }
        }
        return report
      })
    },
    saveReview(chapter, payload) {
      const { chapterId, contentHash } = chapter
      const receipt = command('runtime.appendReview', { chapterId, contentHash, payload })
      return { ...payload, ...receipt, chapterId, contentHash }
    }
  }
}

// The desktop project service owns file bindings and file validation. Keep one
// read promise per bound chapter for the lifetime of a turn, including parallel
// searches, quote lookups and worker restarts.
export function boundReviewProject({ bookId, currentId, chapter, chapters, readChapter }) {
  const directory = new Map(chapters.map(row => [row.id, row]))
  const reads = new Map()
  const sources = new Map()
  function load(id) {
    if (!reads.has(id)) {
      reads.set(id, (async () => {
        const row = directory.get(id)
        if (!row?.file) throw new Error('章节没有绑定原稿文件。')
        const file = id === currentId ? chapter : await readChapter(id)
        if (!file || file.relativePath !== row.file) throw new Error('章节绑定已变化，请重新打开作品。')
        const text = assistantText(file.text)
        const source = { ...file, text, title: chapterTitle(row, text) }
        sources.set(id, source)
        return source
      })())
    }
    return reads.get(id)
  }
  const read = id => sources.get(id)
  return {
    chapter: load,
    ...reviewTools(bookId, read, {
      chapter: load,
      async search(input) {
        const plan = planChapterSearch(input, { currentId, chapters })
        // An unavailable file is reported with its ID by the shared search.
        const results = await Promise.allSettled(plan.targets.map(row => load(row.id)))
        const failed = new Map()
        results.forEach((result, i) => {
          if (result.status === 'rejected') failed.set(plan.targets[i].id, result.reason)
        })
        return plan.execute(row => {
          if (failed.has(row.id)) throw failed.get(row.id)
          return read(row.id).text
        }, row => read(row.id).title)
      },
      async time(refs) {
        await Promise.all(Object.values(refs).map(ref => load(ref.chapterId)))
        return checkStoryTime(refs, read)
      }
    })
  }
}

function reviewTools(bookId, read, api) {
  const passages = turnPassages(bookId, read)
  return {
    passages: passages.list,
    async tool({ action, input }, { currentId, review, ids }) {
      switch (action) {
        case 'checkTime': {
          const refs = {}
          for (const [role, ref] of Object.entries(input)) {
            const chapterId = ref?.chapterId ?? currentId
            if (!ids.has(chapterId)) throw new Error('本轮没有这章的读取权限。')
            refs[role] = { ...ref, chapterId }
          }
          return passages.collect(await api.time(refs))
        }
        case 'continuity': {
          if (!api.continuity) throw new Error('当前作品没有章节事实台账。')
          const chapterId = input.chapterId ?? currentId
          if (!ids.has(chapterId)) throw new Error('未找到本书中的章节。')
          return passages.collect(await api.continuity({ mode: input.mode, query: input.query, offset: input.offset, chapterId, review,
            actorId: input.actorId, storyAt: input.storyAt, storyClock: input.storyClock }))
        }
        case 'settings':
          if (!api.settings) throw new Error('此项目未提供设定检索。')
          return api.settings({ query: input.query, review, force: true })
        case 'search': return passages.collect(await api.search({ terms: input.terms, scope: input.scope,
          anchorChapterId: input.anchorChapterId, previousCount: input.previousCount, offset: input.offset, chapterId: currentId }))
        case 'chapter': {
          if (!ids.has(input.chapterId)) throw new Error('本轮没有这章的读取权限。')
          const file = await api.chapter(input.chapterId)
          const text = assistantText(file.text)
          passages.locate(input.chapterId, text, input.around)
          return text
        }
        default: throw new Error('此工具只允许查阅本书。')
      }
    }
  }
}

async function listenInWsl(runtime, worker, address, answer, onFailure, signal) {
  const relay = posix.join(posix.dirname(worker), 'wslToolRelay.mjs')
  const child = spawn('wsl.exe', ['-d', runtime.host, '--exec', runtime.node, relay, address], { windowsHide: true })
  let diagnostics = ''
  let closing = false
  const closed = new Promise(resolve => child.once('close', resolve))
  child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-1200) })
  const abortStartup = () => child.kill()
  signal?.addEventListener('abort', abortStartup, { once: true })
  await new Promise((resolve, reject) => {
    function fail(error) {
      if (closing) return
      closing = true
      child.stdin.end()
      reject(signal?.reason ?? error)
      onFailure(error)
    }
    child.once('error', fail)
    child.stdin.on('error', fail)
    child.once('close', () => fail(new Error(diagnostics.trim() || 'WSL 查阅通道已关闭。')))
    createInterface({ input: child.stdout }).on('line', async line => {
      try {
        const { ready, id, request } = JSON.parse(line)
        if (ready) return resolve()
        const response = await answer(request)
        if (!closing) child.stdin.write(JSON.stringify({ id, response }) + '\n')
      } catch (error) { fail(error) }
    })
  }).finally(() => signal?.removeEventListener('abort', abortStartup))
  return async () => {
    closing = true
    child.stdin.end()
    await closed
  }
}

export async function openKernelToolChannel(runtime, worker, onFailure, signal) {
  signal?.throwIfAborted()
  const name = 'pinax-review-' + randomUUID()
  const address = runtime.host ? '/tmp/' + name + '.sock'
    : process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name + '.sock')
  let scope
  async function answer(request) {
    if (!scope || scope.signal.aborted || request?.turnId !== scope.turnId) {
      return { ok: false, code: 'TURN_ENDED', error: '本轮查阅已结束。' }
    }
    const turn = scope
    try {
      const value = await turn.project.tool(request, turn)
      if (turn !== scope || turn.signal.aborted) return { ok: false, code: 'TURN_ENDED', error: '本轮查阅已结束。' }
      return { ok: true, value }
    } catch (error) { return { ok: false, code: error.code, error: error.message } }
  }
  const close = runtime.host
    ? await listenInWsl(runtime, worker, address, answer, onFailure, signal)
    : await listenForTools(address, answer)
  return {
    address,
    begin(project, { turnId, currentId, chapters, review, signal }) {
      scope = { project, turnId, currentId, review, signal, ids: new Set(chapters.map(row => row.id)) }
    },
    end() { scope = undefined },
    close() { scope = undefined; return close() }
  }
}
