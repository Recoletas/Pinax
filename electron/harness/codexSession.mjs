import { createInterface } from 'node:readline'
import { codexToolProgress, codexTurnUsage } from './turnProgress.mjs'

import { missingNativeSession } from './sessionHistory.mjs'

export function codexSession(child, directory, model) {
  const pending = new Map()
  let sequence = 0
  let previousTurnId
  let threadId
  let turn
  let totals = {}
  let defaultModel
  let closed
  const lines = createInterface({ input: child.stdout })
  function send(message) {
    child.stdin.write(JSON.stringify(message) + '\n')
  }
  function request(method, params) {
    if (closed) return Promise.reject(closed)
    const id = ++sequence
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })
  }
  function close(error = new Error('Codex 连接已关闭')) {
    closed = error
    lines.close()
    for (const reply of pending.values()) reply.reject(error)
    pending.clear()
    turn?.reject(error)
  }
  function notify(method, params) {
    if (!turn || params.threadId !== threadId) return
    const id = params.turnId || params.turn?.id
    if (!id || id === previousTurnId || (turn.id && turn.id !== id)) return
    turn.id = id
    const item = params.item
    if (method === 'turn/completed') {
      if (params.turn.status === 'completed') turn.resolve(turn.text)
      else turn.reject(new Error(params.turn.error?.message || 'Codex 未完成回答'))
    } else if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.total) {
      totals = params.tokenUsage.total
      turn.progress({ usage: codexTurnUsage(totals, turn.baseline) })
    } else if (method === 'item/agentMessage/delta') {
      if (turn.messageId !== params.itemId) {
        turn.text = ''
        turn.progress({ text: '' })
        turn.messageId = params.itemId
      }
      turn.text += params.delta
      turn.progress({ delta: params.delta })
    } else if (item && ['item/started', 'item/completed'].includes(method)) {
      if (item.type === 'agentMessage') {
        if (method === 'item/completed') {
          turn.text = item.text
          turn.progress({ text: item.text })
        }
      } else {
        const progress = codexToolProgress(method, item)
        if (progress) turn.progress(progress)
      }
    }
  }
  lines.on('line', line => {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.method && msg.id != null) {
      send({ id: msg.id, error: { code: -32601, message: 'Unsupported request' } })
    } else if (msg.method) {
      notify(msg.method, msg.params || {})
    } else {
      const reply = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reply?.reject(new Error(msg.error.message))
      else reply?.resolve(msg.result)
    }
  })
  return {
    close,
    get usage() { return totals },
    async start(previousThreadId, { ephemeral = false, previousUsage } = {}) {
      await request('initialize', { clientInfo: { name: 'pinax', title: 'Pinax', version: '0.0.1' } })
      send({ method: 'initialized', params: {} })
      const params = { cwd: directory, sandbox: 'read-only',
        approvalPolicy: 'never',
        baseInstructions: '你是 Pinax 的小说写作助手。按作者的要求使用其语言回答，尊重原文和设定。需要作品依据时查阅 Pinax 提供的资料；按本轮授权使用 Pinax 专用工具提交修改。',
        config: { web_search: 'disabled', features: { apps: false, plugins: false, shell_tool: false, image_generation: false, multi_agent: false, goals: false } },
        ...(model ? { model } : {}) }
      if (previousThreadId) {
        try {
          const { thread, model: resolvedModel } = await request('thread/resume', { ...params, threadId: previousThreadId })
          totals = previousUsage || {}
          defaultModel = resolvedModel
          threadId = thread.id
          return { resumed: true, nativeSessionId: threadId }
        } catch (error) { if (!missingNativeSession(error)) throw error }
      }
      const { thread, model: resolvedModel } = await request('thread/start', { ...params, ephemeral })
      defaultModel = resolvedModel
      threadId = thread.id
      return { resumed: false, nativeSessionId: threadId }
    },
    async cancelTurn() {
      if (!turn) return
      turn.cancelled = true
      if (turn.id && !turn.interruptSent) {
        turn.interruptSent = true
        await request('turn/interrupt', { threadId, turnId: turn.id })
      }
    },
    async prompt(text, progress, { model: turnModel } = {}) {
      const completed = new Promise((resolve, reject) => {
        turn = { text: '', baseline: totals, progress, resolve, reject }
      })
      try {
        const [, answer] = await Promise.all([request('turn/start', { threadId, model: turnModel || defaultModel || model || null, input: [{ type: 'text', text }] }).then(async result => {
          if (!result?.turn?.id) return
          turn.id = result.turn.id
          if (turn.cancelled && !turn.interruptSent) await request('turn/interrupt', { threadId, turnId: turn.id })
        }), completed])
        return answer
      } finally { previousTurnId = turn.id; turn = null }
    }
  }
}
