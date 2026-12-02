import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { codexSession } from './codexSession.mjs'
import { acpToolProgress } from './turnProgress.mjs'

const pinaxReadTools = ['read_chapter', 'search_chapters', 'find_settings']

export function acpReadPermission(params, sessionId, chapterEditsAllowed = false) {
  if (sessionId && params.sessionId === sessionId &&
      (pinaxReadTools.some(name => params.toolCall?.name === 'mcp_pinax_' + name) ||
       (chapterEditsAllowed && params.toolCall?.name === 'mcp_pinax_submit_chapter_edits'))) {
    const option = params.options?.find(item => item.kind === 'allow_once')
    if (option) return { outcome: { outcome: 'selected', optionId: option.optionId } }
  }
  return { outcome: { outcome: 'cancelled' } }
}

function antigravitySession(child, directory, mcp, model, chapterEditsAllowed) {
  let sessionId
  let turn
  const connection = client({ name: 'Pinax' })
    .onRequest('session/request_permission', ({ params }) => acpReadPermission(params, turn && sessionId, chapterEditsAllowed))
    .onNotification('session/update', ({ params }) => {
      if (!turn || params.sessionId !== sessionId) return
      const { update } = params
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        turn.text += update.content.text
        turn.progress({ delta: update.content.text })
      } else {
        const previous = turn.tools.get(update.toolCallId)
        const toolUpdate = previous ? { ...previous, ...update } : update
        if (update.toolCallId && ['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) {
          if (['completed', 'failed'].includes(toolUpdate.status)) turn.tools.delete(update.toolCallId)
          else turn.tools.set(update.toolCallId, { title: toolUpdate.title, name: toolUpdate.name, rawInput: toolUpdate.rawInput })
        }
        const progress = acpToolProgress(toolUpdate)
        if (progress?.tool.status === 'failed') turn.failedTool = update.name || update.title || '工具'
        if (progress) turn.progress(progress)
      }
    }).connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))
  const agent = connection.agent
  return {
    close: error => connection.close(error),
    async start(previousSessionId) {
      const { agentCapabilities } = await agent.request('initialize', {
        protocolVersion: PROTOCOL_VERSION, clientCapabilities: {}, clientInfo: { name: 'Pinax', version: '0.0.1' }
      })
      const params = { cwd: directory, mcpServers: mcp ? [mcp] : [] }
      const method = agentCapabilities?.sessionCapabilities?.resume ? 'session/resume'
        : agentCapabilities?.loadSession ? 'session/load' : null
      let session
      let resumed = false
      if (previousSessionId && method) {
        try {
          session = await agent.request(method, { ...params, sessionId: previousSessionId })
          resumed = true
        } catch (error) {
          // A missing session can be reconstructed from Pinax's bounded history.
          // Other failures (authentication, connection, etc.) should be retried.
          if (error.code !== -32601 && !/(?:session|conversation|trajectory).*(?:not found|unknown|does not exist|no longer exists)|unknown (?:session|conversation)/iu.test(error.message)) throw error
        }
      }
      if (!resumed) session = await agent.request('session/new', params)
      sessionId = resumed ? previousSessionId : session.sessionId
      if (model && session?.models?.currentModelId !== model) {
        if (session?.models?.availableModels && !session.models.availableModels.some(item => item.modelId === model)) throw new Error('当前会话无法使用所选模型，请重新选择。')
        await agent.request('session/set_model', { sessionId, modelId: model })
      }
      return { resumed, nativeSessionId: sessionId }
    },
    async prompt(text, progress) {
      turn = { text: '', progress, tools: new Map() }
      try {
        const { stopReason, usage } = await agent.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
        if (/^\s*⚠\s*Individual quota reached\b/i.test(turn.text)) throw new Error('Antigravity 账号额度已用尽。')
        if (stopReason !== 'end_turn') throw new Error('Antigravity 未完成回答')
        if (Number.isFinite(usage?.totalTokens)) progress({ usage })
        if (!turn.text.trim() && !chapterEditsAllowed) {
          if (turn.failedTool) throw new Error('Antigravity 调用 ' + turn.failedTool + ' 失败，本轮没有返回正文。')
          throw new Error('Antigravity 已结束本轮，但没有返回正文。')
        }
        return turn.text
      } finally { turn = null }
    }
  }
}

export function openReviewSession(runtime, directory, worker, model, { chapterEditsAllowed = false } = {}) {
  const codex = runtime.name === 'codex'
  const args = codex ? ['app-server'] : ['acp']
  if (codex && worker) args.push(
    ...pinaxReadTools.flatMap(name => ['-c', 'mcp_servers.pinax.tools.' + name + '.approval_mode="approve"']),
    '-c', 'mcp_servers.pinax.command=' + JSON.stringify(runtime.node),
    '-c', 'mcp_servers.pinax.args=' + JSON.stringify([worker])
  )
  const child = spawn(runtime.program, [...runtime.args, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const protocol = codex ? codexSession(child, directory, model)
    : antigravitySession(child, directory, worker && { name: 'pinax', command: runtime.node, args: [worker], env: [] }, model, chapterEditsAllowed)
  let alive = true
  let diagnostics = ''
  function close(error = new Error('助手会话已结束')) {
    if (!alive) return
    alive = false
    protocol.close(error)
    child.stdin.end()
    child.kill()
  }
  child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-1200) })
  child.once('error', close)
  child.stdin.on('error', close)
  child.once('close', () => close(new Error(diagnostics.trim() || '助手连接已关闭')))
  return { get alive() { return alive }, start: protocol.start, prompt: protocol.prompt, close }
}
