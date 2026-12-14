import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { codexSession } from './codexSession.mjs'
import { acpToolProgress } from './turnProgress.mjs'

import { missingNativeSession } from './sessionHistory.mjs'

import { readTools, writeTools } from './reviewToolCatalog.mjs'

const pinaxReadTools = readTools(true).map(tool => tool.name)
const proposalTools = writeTools.map(tool => tool.name)

export function acpReadPermission(params, sessionId, chapterEditsAllowed = false) {
  if (sessionId && params.sessionId === sessionId &&
      (pinaxReadTools.some(name => params.toolCall?.name === 'mcp_pinax_' + name) ||
       (chapterEditsAllowed && proposalTools.some(name => params.toolCall?.name === 'mcp_pinax_' + name)))) {
    const option = params.options?.find(item => item.kind === 'allow_once')
    if (option) return { outcome: { outcome: 'selected', optionId: option.optionId } }
  }
  return { outcome: { outcome: 'cancelled' } }
}

function antigravitySession(child, directory, mcp, model) {
  let sessionId
  let turn
  const connection = client({ name: 'Pinax' })
    .onRequest('session/request_permission', ({ params }) => acpReadPermission(params, turn && sessionId, turn?.chapterEditsAllowed))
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
  let models
  let defaultModel
  let currentModel
  async function setModel(selected) {
    const next = selected || defaultModel
    if (!next || currentModel === next) return
    if (models && !models.some(item => item.modelId === next)) throw new Error('当前会话无法使用所选模型，请重新选择。')
    await agent.request('session/set_model', { sessionId, modelId: next })
    currentModel = next
  }
  return {
    setModel,
    cancelTurn: () => turn && agent.notify('session/cancel', { sessionId }),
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
      if (previousSessionId && !method) throw new Error('当前运行器不支持恢复已保存的会话。')
      if (previousSessionId && method) {
        try {
          session = await agent.request(method, { ...params, sessionId: previousSessionId })
          resumed = true
        } catch (error) {
          // A missing session can be reconstructed from Pinax's bounded history.
          // Other failures (authentication, connection, etc.) should be retried.
          if (!missingNativeSession(error)) throw error
        }
      }
      if (!resumed) session = await agent.request('session/new', params)
      sessionId = resumed ? previousSessionId : session.sessionId
      models = session?.models?.availableModels
      defaultModel = currentModel = session?.models?.currentModelId
      await setModel(model)
      return { resumed, nativeSessionId: sessionId }
    },
    async prompt(text, progress, { chapterEditsAllowed = false } = {}) {
      turn = { chapterEditsAllowed, text: '', progress, tools: new Map() }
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

export function openReviewSession(runtime, directory, worker, model, { stateDirectory = directory, kernel = false } = {}) {
  const codex = runtime.name === 'codex'
  const args = codex ? ['app-server'] : ['acp']
  const environment = { PINAX_REVIEW_STATE_DIR: stateDirectory, PINAX_REVIEW_EDIT_TOOL: '1', PINAX_REVIEW_KERNEL: kernel ? '1' : '0' }
  if (codex && worker) args.push(
    ...[...pinaxReadTools, ...proposalTools].flatMap(name => ['-c', 'mcp_servers.pinax.tools.' + name + '.approval_mode="approve"']),
    ...Object.entries(environment).flatMap(([key, value]) => ['-c', 'mcp_servers.pinax.env.' + key + '=' + JSON.stringify(value)]),
    '-c', 'mcp_servers.pinax.command=' + JSON.stringify(runtime.node),
    '-c', 'mcp_servers.pinax.args=' + JSON.stringify([worker])
  )
  const child = spawn(runtime.program, [...runtime.args, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const protocol = codex ? codexSession(child, directory, model)
    : antigravitySession(child, directory, worker && { name: 'pinax', command: runtime.node, args: [worker], env: Object.entries(environment).map(([name, value]) => ({ name, value })) }, model)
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
  return { get alive() { return alive }, get usage() { return protocol.usage }, start: protocol.start, prompt: protocol.prompt, cancelTurn: protocol.cancelTurn, setModel: protocol.setModel, close }
}
