#!/usr/bin/env node
/* global require, process */
// Deterministic ACP peer. Only the inference response is scripted. Run the
// installed desktop MCP worker and its actual stdio protocol for every tool.
const { createInterface } = require('node:readline')
const { randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
if (process.argv.includes('--version')) { process.stdout.write('kernel fixture 1\n'); process.exit(0) }
let sessionId, mcp, directory
const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
const reply = (id, result) => send({ id, result })
const read = file => JSON.parse(readFileSync(join(directory, file), 'utf8'))
function tools(calls) {
  const env = { ...process.env, ...Object.fromEntries(mcp.env.map(row => [row.name, row.value])) }
  const input = calls.map(([name, args], id) =>
    JSON.stringify({ jsonrpc: '2.0', id, method: name ? 'tools/call' : 'tools/list', params: { name, arguments: args } })).join('\n') + '\n'
  const stdout = execFileSync(mcp.command, mcp.args, { env, input, encoding: 'utf8', timeout: 20000 })
  return stdout.trim().split('\n').map(line => {
    const row = JSON.parse(line)
    if (row.error) return { error: row.error.message }
    if (row.result.tools) return row.result.tools.map(tool => tool.name)
    const text = row.result.content[0].text
    try { return JSON.parse(text) } catch { return text }
  })
}
function run(prompt) {
  if (prompt.includes('核对林舟见闻')) {
    return tools([2, 4, 7, 10].map(storyAt => ['check_continuity', { mode: 'knowledge', actorId: 'lin', storyAt }]))
  }
  if (prompt.includes('核算渡船')) {
    const query = { departure: { chapterId: 'one', quote: '七点四十分，林舟动身离开书屋。' },
      deadline: { quote: '八点整，渡船开走。' } }
    const check = args => ['check_story_time', { ...query, ...args }]
    const trip = check({ duration: { quote: '从书屋到渡口步行至少要三十五分钟。' } })
    if (prompt.endsWith('核算渡船行程')) return { actual: tools([trip])[0] }
    const [actual, missing, truncated, invented, guessed] = tools([trip,
      check({}), check({ duration: { quote: '五分钟' } }), check({ duration: { quote: '十分钟。' } }), check({ durationMinutes: 10 })
    ])
    return { actual, missing, truncated, invented, guessed }
  }
  if (prompt.includes('查看结算事实')) {
    const [available, now, then, impact, matches] = tools([[], ['check_continuity', { query: '林舟' }],
      ['check_continuity', { chapterId: 'one' }], ['check_continuity', { mode: 'impact', chapterId: 'one' }],
      ['find_settings', { query: '晨雾' }]])
    return { available, now, then, impact, matches }
  }
  if (prompt.includes('检验本轮资料')) {
    const [refs] = tools([['read_reference', {}]])
    if (!Array.isArray(refs)) throw new Error('附件读取失败 ' + JSON.stringify(refs))
    const pages = tools([...refs.map(ref => ['read_reference', { referenceId: ref.referenceId }]),
      ['read_reference', { referenceId: 'not-granted' }]])
    const invalid = pages.pop()
    const extra = pages.find(row => row.nextOffset)
    const [tail, excerpt] = extra ? tools([
      ['read_reference', { referenceId: extra.referenceId, offset: extra.nextOffset }],
      ['read_reference', { referenceId: extra.referenceId, around: '卷尾小字' }]
    ]) : []
    return { prompt, refs, pages: pages.map(row => ({ text: row.text?.slice(0, 12), length: row.text?.length })),
      tail: tail?.text?.slice(-8), match: excerpt?.matches?.length, invalid }
  }
  if (prompt.includes('仅口头报喜')) return { answer: '已把推开门改成敲门。' }
  if (read('chapter.json').nonce) {
    tools([['read_chapter', {}]])
    return { findings: [{ category: '场景', judgement: 'uncertain', message: '核对开门动作',
      sourceRefs: [{ quote: '林舟推开门。' }] }] }
  }
  const search = ['search_chapters', { terms: ['城门'], scope: 'previous' }]
  const previousChapter = ['read_chapter', { chapterId: 'one' }]
  const propose = ['submit_chapter_edits', { changes: [{ chapterId: 'two', before: '推开门', after: '轻轻敲门' }] }]
  if (prompt.endsWith('前文用的是什么词')) {
    const [current, previous, prior, settings, invalid, edit] = tools([
      ['read_chapter', {}], search, previousChapter, ['find_settings', { query: '小舟' }],
      ['read_chapter', { chapterId: 'unlisted' }], propose
    ])
    return { current, previous, prior, settings, invalid, edit, root: read('book.json').root }
  }
  if (prompt.endsWith('查前文城门')) return { prior: tools([search, previousChapter])[1] }
  if (/调整动作|桌面改稿|提交后断开/u.test(prompt)) {
    const [, edit] = tools([search, propose])
    if (!edit.submitted) throw new Error('改稿未提交')
    if (prompt.includes('提交后断开')) throw new Error('测试连接在工具提交后断开')
    return { answer: '把推门改成轻轻敲门，保留门外的停顿。' }
  }
  return { prompt }
}
createInterface({ input: process.stdin }).on('line', line => {
  const { method, params, id } = JSON.parse(line)
  if (method === 'initialize') return reply(id, { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } })
  if (['session/new', 'session/resume'].includes(method)) {
    sessionId = params.sessionId || randomUUID()
    mcp = params.mcpServers[0]
    directory = mcp.env.find(row => row.name === 'PINAX_REVIEW_STATE_DIR').value
    return reply(id, { sessionId, models: { currentModelId: 'fixture', availableModels: [{ modelId: 'fixture', name: '本地联测' }] } })
  }
  if (method === 'session/set_model') return reply(id, {})
  if (method === 'session/prompt') {
    try {
      const result = run(params.prompt[0].text)
      const text = result.answer || JSON.stringify(result)
      send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
      return reply(id, { stopReason: 'end_turn' })
    } catch (error) { return send({ id, error: { code: -32603, message: error.message } }) }
  }
})
