// Run in Linux/WSL. The temporary CLI peers exercise both real protocol adapters.
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, copyFile, chmod, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'vite'

const root = await mkdtemp(join(tmpdir(), 'pinax-harness-test-'))
const vite = await createServer({ configFile: false, cacheDir: join(root, 'vite'), optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null } })
const app = Object.assign(new EventEmitter(), { getPath: () => root })
const sender = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false, send: (...args) => sender.emit(...args) })
try {
  const { registerHarness } = await vite.ssrLoadModule('/electron/harness/register.mjs')
  const installations = []
  for (const name of ['agy', 'codex']) {
    const binary = join(root, name)
    await copyFile(new URL('../electron/__tests__/fixtures/sessionHarness.cjs', import.meta.url), binary)
    await chmod(binary, 0o700)
    installations.push({ host: '', name, binary })
  }
  await writeFile(join(root, 'assistant-installations.json'), JSON.stringify(installations))
  const { desktopConversationDelta } = await vite.ssrLoadModule('/src/composables/useDesktopAssistantRuntime.js')
  let handler
  registerHarness({ ipcMain: { handle: (_, callback) => { handler = callback } }, trusted: () => true, app,
    project: { getActive: () => ({ directory: root, projectId: 'p', mode: 'read-write' }),
      manuscript: () => ({ projectId: 'p', text: '原稿', relativePath: '章.txt' }), listText: () => [], reviewChapters: () => [] } })
  const invoke = (action, input) => handler({ sender }, action, input)
  let sequence = 0
  const defaults = { bookId: 'book', chapterId: 'chapter', sessionId: 'A', question: 'test', runtime: '["","agy"]' }
  function run(options = {}) {
    const requestId = String(++sequence)
    return invoke('run', { ...defaults, requestId, ...options }).then(result => ({ ...result, requestId }))
  }
  const a = await run()
  assert.equal(a.sessionState, 'created')
  assert.equal(JSON.parse(a.text).permission, 'cancelled')
  const edit = await run({ previousMessageId: a.requestId, permission: { mode: 'review' }, model: 'second' })
  assert.equal(edit.nativeSessionId, a.nativeSessionId)
  assert.equal(edit.sessionState, 'warm-reused')
  assert.deepEqual([JSON.parse(edit.text).permission, JSON.parse(edit.text).grant, JSON.parse(edit.text).model], ['selected', true, 'second'])
  const b = await run({ sessionId: 'B' })
  await invoke('compact', { ...defaults, messages: [{ role: 'system', content: 'compact' }, { role: 'user', content: 'input' }] })
  assert.equal((await run({ sessionId: 'B', previousMessageId: b.requestId })).sessionState, 'warm-reused')
  await assert.rejects(run({ sessionId: 'report', question: '' }), /未读取当前版本/)
  const deltaConversation = desktopConversationDelta([
    { role: 'assistant', id: edit.requestId, status: 'completed', desktopRuntimeId: defaults.runtime, text: 'OLD HISTORY' },
    { role: 'user', question: 'intervening question' },
    { role: 'assistant', id: 'api', status: 'completed', answer: { answer: 'INTERVENING' } }
  ], defaults.runtime)
  const delta = await run({ previousMessageId: 'api', deltaConversation, conversation: 'OLD HISTORY test' })
  assert.equal(delta.nativeSessionId, a.nativeSessionId)
  assert.match(JSON.parse(delta.text).prompt, /INTERVENING/)
  assert.doesNotMatch(JSON.parse(delta.text).prompt, /OLD HISTORY/)
  assert.equal(JSON.parse(delta.text).grant, false)
  assert.equal(JSON.parse(delta.text).permission, 'cancelled')
  assert.equal(JSON.parse(delta.text).model, 'first')
  const codex = { runtime: '["","codex"]' }
  const c = await run(codex)
  for (const [options, anchor] of [[{}, delta], [codex, c]]) {
    const progress = once(sender, 'pinax:chapter-review-progress')
    const stopping = run({ ...options, question: 'PAUSE', previousMessageId: anchor.requestId })
    await progress
    await invoke('cancel', { requestId: String(sequence) })
    await assert.rejects(stopping, /已停止/)
    const next = await run({ ...options, previousMessageId: anchor.requestId, model: 'second' })
    assert.equal(next.sessionState, 'warm-reused')
    assert.equal(next.nativeSessionId, anchor.nativeSessionId)
    if (options.runtime) assert.equal(next.text, 'second')
    anchor.last = next.requestId
  }
  for (const sessionId of ['D', 'E', 'F']) await run({ sessionId })
  const resumed = await run({ ...codex, previousMessageId: c.last })
  assert.equal(resumed.sessionState, 'resumed')
  assert.equal(resumed.nativeSessionId, c.nativeSessionId)
  const errorFile = join(root, 'resume-error')
  await writeFile(errorFile, 'Active writer lock conflict')
  await assert.rejects(run({ previousMessageId: delta.last }), /writer lock/)
  await writeFile(errorFile, 'session not found')
  const recreated = await run({ previousMessageId: delta.last })
  assert.equal(recreated.sessionState, 'created')
  assert.notEqual(recreated.nativeSessionId, a.nativeSessionId)
  await rm(errorFile)
  const branched = await run({ previousMessageId: recreated.requestId, historyBranch: true })
  assert.equal(branched.sessionState, 'created')
  assert.equal((await run({ previousMessageId: branched.requestId, contextCompactedAt: 1 })).sessionState, 'created')
  // Advance just the ten-minute idle timer; leave request and grace timers on real time.
  const realTimeout = globalThis.setTimeout
  let idle
  try {
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay === 600000) idle = callback
      return realTimeout(callback, delay, ...args)
    }
    const idleEntry = await run({ ...codex, sessionId: 'idle' })
    assert.equal(typeof idle, 'function')
    idle()
    const restored = await run({ ...codex, sessionId: 'idle', previousMessageId: idleEntry.requestId })
    assert.equal(restored.nativeSessionId, idleEntry.nativeSessionId)
    assert.equal(restored.sessionState, 'resumed')
  } finally { globalThis.setTimeout = realTimeout }
  sender.emit('destroyed')
  assert.equal(sender.listenerCount('destroyed'), 0)
  const children = (await readFile(join(root, 'children'), 'utf8')).trim().split('\n').map(Number)
  const exited = pid => {
    try { process.kill(pid, 0); return false }
    catch (error) { if (error.code === 'ESRCH') return true; throw error }
  }
  for (let i = 0; i < 100 && !children.every(exited); i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(children.every(exited), 'window closed with live harness processes')
  console.log('Desktop harness session lifecycle passed (ACP and Codex).')
} finally {
  app.emit('before-quit')
  await vite.close()
  await rm(root, { recursive: true, force: true })
}
