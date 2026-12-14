#!/usr/bin/env node
/* global require, process */
// A deterministic CLI peer for the desktop IPC smoke. Never contacts a model.
const { createInterface } = require('node:readline')
const { randomUUID } = require('node:crypto')
const { existsSync, readFileSync, appendFileSync } = require('node:fs')
const { join, dirname } = require('node:path')
if (process.argv.includes('--version')) { process.stdout.write('fixture 1\n'); process.exit(0) }
appendFileSync(join(dirname(process.argv[1]), 'children'), process.pid + '\n')
let sessionId
let promptRequest
let stateDir
let model
let turnId
let prompt
const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
const reply = (id, result) => send({ id, result })
const notify = (method, params) => send({ method, params })
createInterface({ input: process.stdin }).on('line', line => {
  const { method, params, id, result } = JSON.parse(line)
  if (method === 'initialize') return reply(id, { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } })
  if (['thread/resume', 'session/resume'].includes(method)) {
    const file = join(dirname(process.argv[1]), 'resume-error')
    if (existsSync(file)) return send({ id, error: { code: -32000, message: readFileSync(file, 'utf8') } })
  }
  if (['thread/start', 'thread/resume'].includes(method)) {
    sessionId = params.threadId || randomUUID()
    return reply(id, { thread: { id: sessionId } })
  }
  if (['session/new', 'session/resume'].includes(method)) {
    sessionId = params.sessionId || randomUUID()
    stateDir = params.mcpServers[0]?.env.find(row => row.name === 'PINAX_REVIEW_STATE_DIR').value
    return reply(id, { sessionId, models: { currentModelId: 'first', availableModels: ['first', 'second'].map(modelId => ({ modelId, name: modelId })) } })
  }
  if (method === 'session/set_model') { model = params.modelId; return reply(id, {}) }
  if (method === 'session/prompt') {
    promptRequest = id
    prompt = params.prompt[0].text
    if (prompt.endsWith('PAUSE')) return notify('session/update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'waiting' } } })
    return send({ method: 'session/request_permission', id: 'permission', params: { sessionId,
      toolCall: { toolCallId: 'edit', title: 'Edit', name: 'mcp_pinax_submit_chapter_edits' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }] } })
  }
  if (id === 'permission') {
    const text = JSON.stringify({ model, permission: result.outcome.outcome, grant: Boolean(stateDir && existsSync(join(stateDir, 'edit-grant.json'))), prompt: prompt.slice(-160) })
    notify('session/update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } })
    return reply(promptRequest, { stopReason: 'end_turn' })
  }
  if (method === 'session/cancel') return reply(promptRequest, { stopReason: 'cancelled' })
  if (method === 'turn/start') {
    turnId = randomUUID()
    reply(id, { turn: { id: turnId } })
    const text = params.input[0].text.endsWith('PAUSE') ? 'waiting' : params.model || 'default'
    notify('item/agentMessage/delta', { threadId: sessionId, turnId, itemId: 'msg', delta: text })
    if (text === 'waiting') return
    return notify('turn/completed', { threadId: sessionId, turn: { id: turnId, status: 'completed' } })
  }
  if (method === 'turn/interrupt' && params.turnId === turnId) {
    reply(id, {})
    notify('turn/completed', { threadId: sessionId, turn: { id: turnId, status: 'interrupted' } })
  }
})
