/* eslint-disable no-console */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ToolSchema } from '@modelcontextprotocol/sdk/types.js'
import { createHash } from 'node:crypto'
import { serializeWorldObject } from '@pinax/core/domain/worldObjectContract'
import { openDataKernel } from '../server/services/dataKernel/dataKernel.mjs'

// MCP 协议与工具 schema 合规检查：官方 SDK Client + 原始 HTTP 探针。
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinax-mcp-conformance-'))
const projectRoot = path.join(temp, '项目')
const kernelRoot = path.join(temp, '内核项目')
const appData = path.join(temp, 'appdata')
const results = []
const EXPECTED_TOOL_COUNT = 21
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 600) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`)
}
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf-8')
}

write(path.join(projectRoot, '.pinax', 'project.json'), JSON.stringify({
  schemaVersion: 1, projectId: 'proj_conf', name: '合规项目',
  createdAt: '2026-10-26T00:00:00.000Z', updatedAt: '2026-10-26T00:00:00.000Z'
}, null, 2))
const chapterFile = path.join(projectRoot, 'manuscript', '001-开篇.md')
const uniqueQuote = '本章唯一的原句。'
const repeatedQuote = '重复句。'
const chapterText = `  ${repeatedQuote}\r\n${'甲'.repeat(20100)}\r\n${repeatedQuote}😀${uniqueQuote}\r\n  `
write(chapterFile, chapterText)
write(path.join(projectRoot, 'manuscript', 'order.json'), JSON.stringify({
  volumes: [], chapters: [{ chapterId: 'opening', title: '开篇', relativePath: 'manuscript/001-开篇.md' }]
}))
const kernelChapterFile = path.join(kernelRoot, 'manuscript', 'source.txt')
const kernelText = '  开门。\r\n重复句。\r\n😀重复句。\r\n'
const kernelProjectId = 'proj_kernel'
write(path.join(kernelRoot, '.pinax', 'project.json'), JSON.stringify({ schemaVersion: 1, projectId: kernelProjectId, name: '内核项目' }))
write(path.join(kernelRoot, 'manuscript', 'order.json'), JSON.stringify({ volumes: [], chapters: [
  { chapterId: 'kernel-chapter', title: '入口', relativePath: 'manuscript/source.txt' },
  { chapterId: 'earlier-name', title: '入口外', relativePath: 'manuscript/a.txt' }
] }))
write(kernelChapterFile, kernelText)
write(path.join(kernelRoot, 'manuscript', 'a.txt'), '另一章。')
write(path.join(kernelRoot, 'narrative', 'outline.json'), JSON.stringify({ nodes: [{ id: 'outline', title: '目标' }] }))
const object = {
  id: 'machine', title: '以太机', type: 'entity', status: 'canon', domains: ['technology'], aliases: ['Ether Engine'],
  canonical_facts: '需要冷却。', in_universe_notes: '传闻', open_questions: '未决', author_notes: '末卷伏笔',
  relations: [{ type: 'requires', target: 'water' }, { type: 'hides', target: 'old' },
    { type: 'secret_link', target: 'water', covert: true }, { type: 'unverified', target: 'water', confidence: 'disputed' }],
  updatedAt: '2026-12-11T00:00:00.000Z'
}
for (const entry of [object,
  { ...object, id: 'water', type: 'concept', title: '冷却剂', canonical_facts: '储存在水箱中。', aliases: [], relations: [] },
  { ...object, id: 'old', title: '旧机器', status: 'deprecated', aliases: [] }]) {
  write(path.join(kernelRoot, 'objects', entry.id + '.md'), serializeWorldObject(entry))
}

function stdioTransport(advisorPort) {
  return new StdioClientTransport({
    command: process.execPath,
    args: [path.join(repoRoot, 'server/mcp/index.js')],
    cwd: repoRoot,
    env: { ...process.env, PINAX_APP_DATA: appData, PINAX_PUBLIC_ORIGINS: '',
      PINAX_KERNEL_PROJECT_ROOT: kernelRoot, PINAX_SERVER_URL: 'http://127.0.0.1:' + advisorPort },
    stderr: 'pipe'
  })
}

function rawRequest(port, { method = 'POST', headers = {}, body = null, urlPath = '/mcp' } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === null ? null : JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: {
        ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        ...headers
      }
    }, (res) => {
      let raw = ''
      res.setEncoding('utf-8')
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: raw }))
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

async function startServer() {
  const port = 39200 + Math.floor(Math.random() * 80)
  const child = spawn(process.execPath, [path.join(repoRoot, 'server/index.js')], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
      PINAX_APP_DATA: path.join(temp, 'server-appdata'),
      PINAX_PUBLIC_ORIGINS: '',
      PINAX_KERNEL_PROJECT_ROOT: kernelRoot
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  child.stdout.on('data', (chunk) => { log += chunk.toString() })
  child.stderr.on('data', (chunk) => { log += chunk.toString() })
  const deadline = Date.now() + 45000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`)
      if (response.status === 405) return { port, child }
    } catch { /* 等待 */ }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  child.kill()
  throw new Error(`临时服务未就绪\n${log.slice(-1200)}`)
}

async function checkReviewEvidence(client) {
  const read = await client.callTool({ name: 'pinax_chapter_read', arguments: { projectPath: projectRoot, index: 0 } })
  const { contentHash, nextOffset } = read.structuredContent
  const paged = await client.callTool({
    name: 'pinax_chapter_read', arguments: { projectPath: projectRoot, index: 0, offset: nextOffset }
  })
  const offset = nextOffset + paged.structuredContent.content.indexOf(repeatedQuote)
  const submit = args => client.callTool({
    name: 'pinax_chapter_review_submit', arguments: { projectPath: projectRoot, index: 0, contentHash, ...args }
  })
  const finding = { category: '叙事连贯性', judgement: 'uncertain', message: '请核对前后语义。' }
  const submission = await submit({ findings: [
    { ...finding, sourceRefs: [{ quote: repeatedQuote, offset }, { quote: uniqueQuote }] },
    { ...finding, sourceRefs: [{ quote: repeatedQuote }] },
    { ...finding, sourceRefs: [{ quote: '虚构的原句。' }] },
    { ...finding, sourceRefs: [{ quote: repeatedQuote, offset: offset + 1 }] },
    { ...finding, sourceRefs: [{ quote: '\ud83d', offset: offset + repeatedQuote.length }] },
    { ...finding, sourceRefs: [{ quote: uniqueQuote, offset: 0 }] }
  ] })
  const reports = () => {
    const kernel = openDataKernel(projectRoot)
    try { return kernel.query('runtime.listReviews', { chapterId: 'opening' }).value }
    finally { kernel.close() }
  }
  const saved = id => reports().find(row => row.id === id)?.payload
  const receipt = submission.structuredContent
  check('结构化核对只接收有可核对原句的意见', submission.isError !== true &&
    receipt?.acceptedFindings === 1 && receipt?.discardedFindings === 5)
  const report = saved(receipt?.id)
  const refs = report.findings?.[0]?.sourceRefs
  check('跨分页的重复原句按绝对偏移定位，唯一原句自动定位', Boolean(refs) &&
    refs[0].offset === offset && refs[0].line === 3 && refs[1].quote === uniqueQuote && refs[1].line === 3 &&
    refs[1].offset === offset + repeatedQuote.length + '😀'.length && report.findings[0].judgement === 'uncertain')
  check('保存的报告正文来自通过校验的意见', report.text?.includes(uniqueQuote) &&
    !report.text.includes('虚构的原句。'))

  const before = reports().length
  const invalid = await submit({ findings: [{ ...finding, sourceRefs: [{ quote: '原文里不存在。' }] }] })
  check('全部意见无效时拒绝保存', invalid.isError === true &&
    invalid.structuredContent?.code === 'ERR_REVIEW_EVIDENCE_REQUIRED' && reports().length === before)
  const empty = await submit({ findings: [] })
  check('显式提交零条意见仍保存本次核对', empty.isError !== true &&
    empty.structuredContent?.acceptedFindings === 0 && saved(empty.structuredContent?.id).findings?.length === 0)
  write(chapterFile, chapterText + '\n本章已更新。')
  const stale = await submit({ findings: [] })
  check('章节改动后拒绝用旧哈希提交', stale.isError === true &&
    stale.structuredContent?.code === 'ERR_REVIEW_STALE_CHAPTER')
}

async function checkKernelTools(client, advisorRequests) {
  const call = (name, args) => client.callTool({ name, arguments: args }).then(result => result.structuredContent)
  const ref = { projectId: kernelProjectId }
  const projects = await call('pinax_project_list', {})
  check('MCP 列出已配置的 Data Kernel 作品', projects.projects?.some(row => row.projectId === kernelProjectId && row.storage === 'data-kernel'))
  const opened = await call('pinax_project_open', ref)
  check('MCP 打开 Data Kernel 作品并统计章目、大纲和有效条目', opened.counts?.chapters === 2 &&
    opened.counts.outlineNodes === 1 && opened.counts.worldbookEntries === 2, JSON.stringify(opened))
  const chapters = await call('pinax_chapter_list', { ...ref, limit: 1 })
  check('Data Kernel 章节使用稳定 ID 和章序，保持准确的总数', chapters.chapters?.[0]?.chapterId === 'kernel-chapter' &&
    chapters.total === 2 && chapters.truncated === true)
  const read = await call('pinax_chapter_read', { ...ref, chapterId: 'kernel-chapter' })
  check('Data Kernel MCP 读回真实原稿偏移与字节哈希', read.content === kernelText &&
    read.contentHash === createHash('sha256').update(kernelText).digest('hex'))
  const context = await call('pinax_project_context', ref)
  check('Data Kernel 上下文使用统一索引与叙事大纲', context.catalog?.storage === 'data-kernel' && context.outline?.nodes?.[0]?.id === 'outline')
  const objects = await call('pinax_worldbook_list', { ...ref, type: 'entity', domain: 'technology' })
  const lookup = await call('pinax_worldbook_read', { ...ref, name: 'Ether Engine' })
  check('Data Kernel 设定可按领域与别名查阅，并隔离非正式正文', objects.total === 1 &&
    objects.entries?.[0]?.id === 'machine' && lookup.entry?.content === '需要冷却。' &&
    lookup.entry.relations.length === 1 && lookup.entry.relations[0].targetId === 'water' &&
    !/传闻|未决|末卷伏笔|secret_link|unverified/.test(JSON.stringify(lookup)), JSON.stringify(lookup))
  const find = query => call('pinax_project_catalog', { ...ref, action: 'search', query })
  const found = await find('需要冷却')
  const hidden = await find('末卷伏笔')
  const catalogChapter = await call('pinax_project_catalog', { ...ref, action: 'read', kind: 'chapter', id: 'kernel-chapter' })
  check('Data Kernel 目录走全文索引，私有正文无法通过关键词推断', found.items?.[0]?.id === 'machine' && hidden.total === 0)
  check('Data Kernel 目录使用稳定 ID 读取章节，始终返回原稿哈希', catalogChapter.item?.contentHash === read.contentHash)
  const ask = await call('pinax_agent_ask', { ...ref, taskType: 'authoring.review.chapter', chapterId: 'kernel-chapter',
    question: '请核对本章 Ether Engine 的描述。' })
  const forwarded = advisorRequests.at(-1)?.envelope
  const worldbook = forwarded?.blocks?.find(block => block.kind === 'worldbook')?.content
  check('MCP 问答使用稳定章节 ID 与文件哈希，只发送命中的正式事实', ask.advice === '已收到模拟请求' &&
    forwarded?.target?.id === 'kernel-chapter' && forwarded.target.revision === read.contentHash &&
    worldbook?.includes('需要冷却') && !/传闻|未决|末卷伏笔/.test(worldbook))
  check('本机审稿按公开关系展开一跳，不引入大纲、待定或隐秘边', forwarded?.blocks?.some(block =>
    block.kind === 'worldbook' && block.content.includes('储存在水箱中')) &&
    !forwarded.blocks.some(block => block.kind === 'outline') && !/传闻|未决|末卷伏笔|secret_link|unverified/.test(JSON.stringify(forwarded)))
  const submit = args => call('pinax_chapter_review_submit', { projectPath: kernelRoot, chapterId: 'kernel-chapter',
    contentHash: read.contentHash, ...args })
  const report = await submit({ findings: [{
    category: '连贯性', judgement: 'uncertain', message: '确认用词。', sourceRefs: [{ quote: '重复句。', offset: kernelText.lastIndexOf('重复句。') }]
  }] })
  const kernel = openDataKernel(kernelRoot)
  try {
    const saved = kernel.query('runtime.listReviews', { chapterId: 'kernel-chapter' }).value?.find(row => row.id === report.id)
    check('Data Kernel 核对报告验证原句后保存到运行库', report.acceptedFindings === 1 && saved?.payload.findings?.length === 1 &&
      saved?.contentHash === read.contentHash && fs.readFileSync(kernelChapterFile, 'utf8') === kernelText &&
      !fs.existsSync(path.join(kernelRoot, '.pinax', 'reviews')))
  } finally { kernel.close() }
  const proposal = await call('pinax_chapter_write', { ...ref, chapterId: 'kernel-chapter', contentHash: read.contentHash, content: '新的开头。' })
  const preview = await call('pinax_chapter_read', { ...ref, chapterId: 'kernel-chapter', proposalId: proposal.proposal?.id })
  check('改稿按稳定 ID 绑定到原稿版本，提案可读且原稿未改变', preview.content === '新的开头。' &&
    preview.contentHash === read.contentHash && fs.readFileSync(kernelChapterFile, 'utf8') === kernelText)
  write(kernelChapterFile, kernelText + '改动')
  const stale = await submit({ findings: [] })
  check('Data Kernel 审阅拒绝过期原稿哈希', stale.code === 'ERR_REVIEW_STALE_CHAPTER')
  const blocked = await call('pinax_chapter_write', { ...ref, chapterIndex: 0, contentHash: read.contentHash, content: '另一份提案。' })
  check('章节改变后阻止过期改稿提交', blocked.code === 'CONFLICT')
  write(kernelChapterFile, kernelText)
}

async function checkStdio() {
  const advisorRequests = []
  const advisor = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    advisorRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ advice: '已收到模拟请求' }))
  })
  await new Promise(resolve => advisor.listen(0, '127.0.0.1', resolve))
  const client = new Client({ name: 'pinax-conformance', version: '1.0.0' }, { capabilities: {} })
  try {
    await client.connect(stdioTransport(advisor.address().port))
    const info = client.getServerVersion()
    check('stdio serverInfo 合规', info?.name === 'pinax-local' && /^\d+\.\d+\.\d+$/u.test(String(info?.version)), JSON.stringify(info))
    const capabilities = client.getServerCapabilities() || {}
    check('stdio 只声明 tools 能力', Object.keys(capabilities).length === 1 && Boolean(capabilities.tools), JSON.stringify(capabilities))
    check('stdio 返回 instructions', typeof client.getInstructions() === 'string' && client.getInstructions().length > 40, String(client.getInstructions() || '').slice(0, 80))

    const listed = await client.listTools()
    const tools = listed.tools || []
    check(`tools/list ${EXPECTED_TOOL_COUNT} 个且无 nextCursor`, tools.length === EXPECTED_TOOL_COUNT && !listed.nextCursor, String(tools.length))
    const names = tools.map((tool) => tool.name)
    check('批次8 工具已上架', ['pinax_project_import', 'pinax_project_index', 'pinax_knowledge_search', 'pinax_project_catalog'].every((name) => names.includes(name)), names.join(','))
    check('工具名唯一', new Set(names).size === names.length)
    check('工具名符合 MCP 命名', names.every((name) => /^[a-zA-Z0-9_-]{1,64}$/u.test(name)), names.join(','))
    const parseFails = []
    for (const tool of tools) {
      const parsed = ToolSchema.safeParse(tool)
      if (!parsed.success) parseFails.push(`${tool.name}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
    }
    check('全部工具通过官方 ToolSchema', parseFails.length === 0, parseFails.join(' | '))
    check('全部工具声明 inputSchema 对象', tools.every((tool) => tool.inputSchema?.type === 'object'), tools.filter((tool) => tool.inputSchema?.type !== 'object').map((tool) => tool.name).join(','))
    check('全部工具禁止额外字段', tools.every((tool) => tool.inputSchema?.additionalProperties === false), tools.filter((tool) => tool.inputSchema?.additionalProperties !== false).map((tool) => tool.name).join(','))
    check('全部工具有说明且不空', tools.every((tool) => typeof tool.description === 'string' && tool.description.trim().length >= 20))
    check('全部工具 annotations 为布尔', tools.every((tool) => {
      const annotations = tool.annotations || {}
      return ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'].every((key) => annotations[key] === undefined || typeof annotations[key] === 'boolean')
    }))
    const writeTools = ['pinax_chapter_review_submit', 'pinax_chapter_write', 'pinax_project_init', 'pinax_rule_write', 'pinax_worldbook_write', 'pinax_chapter_import', 'pinax_project_import', 'pinax_project_index']
    check('写类工具 readOnlyHint=false', tools.filter((tool) => writeTools.includes(tool.name)).every((tool) => tool.annotations?.readOnlyHint === false), tools.filter((tool) => writeTools.includes(tool.name)).map((tool) => `${tool.name}:${tool.annotations?.readOnlyHint}`).join(','))
    check('只读工具 readOnlyHint=true', tools.filter((tool) => !writeTools.includes(tool.name)).every((tool) => tool.annotations?.readOnlyHint === true), tools.filter((tool) => !writeTools.includes(tool.name) && tool.annotations?.readOnlyHint !== true).map((tool) => tool.name).join(','))

    const call = await client.callTool({ name: 'pinax_project_open', arguments: { projectPath: projectRoot } })
    check('成功结果含 text content', Array.isArray(call.content) && call.content[0]?.type === 'text' && call.content[0].text.length > 0)
    check('成功结果含 structuredContent 且为对象', Boolean(call.structuredContent) && typeof call.structuredContent === 'object' && !Array.isArray(call.structuredContent))
    check('成功结果不置 isError', call.isError !== true)

    let unknown = null
    try { await client.callTool({ name: 'pinax_missing_tool', arguments: {} }) } catch (error) { unknown = error }
    check('未知工具返回 -32602', unknown?.code === -32602, `${unknown?.code} ${unknown?.message}`)

    let badType = null
    try { await client.callTool({ name: 'pinax_chapter_read', arguments: { projectPath: projectRoot, index: '1' } }) } catch (error) { badType = error }
    check('参数类型错误返回 -32602', badType?.code === -32602, `${badType?.code} ${badType?.message}`)

    let badRange = null
    try { await client.callTool({ name: 'pinax_chapter_read', arguments: { projectPath: projectRoot, maxChars: 10 } }) } catch (error) { badRange = error }
    check('参数越界返回 -32602', badRange?.code === -32602, `${badRange?.code} ${badRange?.message}`)

    let extra = null
    try { await client.callTool({ name: 'pinax_project_open', arguments: { projectPath: projectRoot, extra: true } }) } catch (error) { extra = error }
    check('多余参数返回 -32602', extra?.code === -32602, `${extra?.code} ${extra?.message}`)

    const business = await client.callTool({ name: 'pinax_project_open', arguments: { projectPath: temp } })
    let businessPayload = {}
    try { businessPayload = JSON.parse(business.content?.[0]?.text || '{}') } catch { businessPayload = {} }
    check('业务错误用 isError=true 返回', business.isError === true && businessPayload.code === 'NOT_FOUND', `${business.isError} ${businessPayload.code}`)
    check('业务错误带 structuredContent', business.structuredContent?.code === 'NOT_FOUND', JSON.stringify(business.structuredContent || null).slice(0, 200))

    await checkReviewEvidence(client)
    await checkKernelTools(client, advisorRequests)
    await client.ping()
    check('ping 返回正常', true)
  } finally {
    await client.close().catch(() => {})
    advisor.closeAllConnections()
    await new Promise(resolve => advisor.close(resolve))
  }
}

async function checkHttp(port) {
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`))
  const client = new Client({ name: 'pinax-conformance-http', version: '1.0.0' }, { capabilities: {} })
  await client.connect(transport)
  try {
    const info = client.getServerVersion()
    check('HTTP initialize 成功且无会话依赖', info?.name === 'pinax-local', JSON.stringify(info))
    check('HTTP 客户端无 sessionId（无状态）', !transport.sessionId, String(transport.sessionId))
    const listed = await client.listTools()
    check(`HTTP tools/list ${EXPECTED_TOOL_COUNT} 个`, (listed.tools || []).length === EXPECTED_TOOL_COUNT, String((listed.tools || []).length))
    const opened = await client.callTool({ name: 'pinax_project_open', arguments: { projectPath: projectRoot } })
    check('HTTP 读取工具可用', opened.isError !== true && opened.structuredContent?.ok === true, JSON.stringify(opened.structuredContent || null).slice(0, 160))
    const kernelChapter = await client.callTool({ name: 'pinax_chapter_read',
      arguments: { projectId: kernelProjectId, chapterId: 'kernel-chapter' } })
    check('HTTP MCP 复用 Data Kernel 读取原稿', kernelChapter.structuredContent?.content === kernelText)
  } finally {
    await client.close().catch(() => {})
  }

  const initialize = {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } }
  }
  const accept = { accept: 'application/json, text/event-stream' }
  const init = await rawRequest(port, { body: initialize, headers: accept })
  check('HTTP initialize 200 且 JSON', init.status === 200 && String(init.headers['content-type'] || '').includes('application/json'), `${init.status} ${init.headers['content-type']}`)
  check('HTTP 不返回 mcp-session-id', !init.headers['mcp-session-id'])
  check('HTTP 不回 CORS 头', !init.headers['access-control-allow-origin'])
  let initBody = {}
  try { initBody = JSON.parse(init.body) } catch { initBody = {} }
  check('HTTP 协商协议版本', initBody.result?.protocolVersion === '2025-06-18', String(initBody.result?.protocolVersion))

  const get = await rawRequest(port, { method: 'GET', headers: { accept: 'text/event-stream' } })
  check('无状态 GET /mcp 返回 405', get.status === 405, String(get.status))
  const del = await rawRequest(port, { method: 'DELETE', headers: accept })
  check('无状态 DELETE /mcp 返回 405', del.status === 405, String(del.status))

  const origin = await rawRequest(port, { body: initialize, headers: { ...accept, origin: 'https://evil.example' } })
  check('浏览器 Origin 被拒 403', origin.status === 403, String(origin.status))

  const evilHost = await rawRequest(port, { body: initialize, headers: { ...accept, host: 'evil.example:3001' } })
  check('非本机 Host 被拒 403', evilHost.status === 403, String(evilHost.status))

  const badVersion = await rawRequest(port, { body: initialize, headers: { ...accept, 'mcp-protocol-version': '1999-01-01' } })
  check('不支持的 MCP-Protocol-Version 返回 400', badVersion.status === 400, `${badVersion.status}（规范要求 400；若 200 记为已知差距）`)

  const notify = await rawRequest(port, { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: accept })
  check('notifications/initialized 返回 202', notify.status === 202, String(notify.status))

  const unsupported = await rawRequest(port, { body: { jsonrpc: '2.0', id: 2, method: 'resources/list' }, headers: accept })
  let unsupportedBody = {}
  try { unsupportedBody = JSON.parse(unsupported.body) } catch { unsupportedBody = {} }
  check('未声明能力的方法返回 -32601', unsupportedBody.error?.code === -32601, `${unsupported.status} ${unsupportedBody.error?.code}`)

  const onlyJson = await rawRequest(port, { body: initialize, headers: { accept: 'application/json' } })
  check('仅 Accept application/json 不应 5xx', onlyJson.status < 500, String(onlyJson.status))
}

let server = null
try {
  await checkStdio()
  server = await startServer()
  await checkHttp(server.port)
} finally {
  if (server?.child) server.child.kill()
}

const failed = results.filter((item) => !item.ok)
const reportPath = path.join(temp, 'conformance.json')
fs.writeFileSync(reportPath, JSON.stringify({ checks: results.length, failed: failed.length, results }, null, 2) + '\n')
console.log(`\n${results.length} checks, ${failed.length} failed`)
console.log(`report: ${reportPath}`)
if (failed.length) process.exitCode = 1
