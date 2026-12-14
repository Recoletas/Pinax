/* eslint-disable no-console */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { serializeWorldObject } from '@pinax/core/domain/worldObjectContract'
import { initProject } from '../server/mcp/imports.js'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinax-mcp-smoke-'))
const projectRoot = path.join(temp, '项目')
const appData = path.join(temp, 'appdata')
let failed = 0
let passed = 0
process.env.PINAX_APP_DATA = appData
delete process.env.PINAX_PUBLIC_ORIGINS
delete process.env.PINAX_PROXY_SECRET
delete process.env.PINAX_KERNEL_PROJECT_ROOT
delete process.env.PINAX_KIT_PROTOCOL_PORT

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    console.log(`ok   ${name}`)
  } else {
    failed += 1
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf-8')
}

function buildFixture() {
  initProject({ projectPath: projectRoot, projectId: 'smoke-project', name: '烟雾项目' })
  write(path.join(projectRoot, 'manuscript/order.json'), JSON.stringify({ volumes: [], chapters: [
    { chapterId: 'opening', title: '开篇', relativePath: 'manuscript/01-开篇.md' },
    { chapterId: 'turn', title: '转折', relativePath: 'manuscript/02-转折.md' }
  ] }))
  write(path.join(projectRoot, 'manuscript/01-开篇.md'), '开篇正文：雨落在旧城。\n\n林晚推门进来。')
  write(path.join(projectRoot, 'manuscript/02-转折.md'), '第二章正文：她看见了那封信。')
  write(path.join(projectRoot, 'objects/linwan.md'), serializeWorldObject({
    id: 'char_linwan', title: '林晚', type: 'entity', status: 'canon', aliases: ['晚晚'], tags: ['人物', '主角'],
    updatedAt: '2026-12-14T00:00:00.000Z', canonical_facts: '林晚，二十七岁，旧城档案馆临时工。', author_notes: '这是作者的私注。'
  }))
  write(path.join(projectRoot, 'narrative/outline.json'), JSON.stringify({
    nodes: [{ id: 'n1', title: '开篇', summary: '旧城雨夜' }], edges: []
  }))
  write(path.join(projectRoot, 'documents/rules/基调.md'), '叙述保持克制，不用感叹号堆情绪。')
}

function buildSourceFixture(sourceRoot) {
  write(path.join(sourceRoot, '故事主体', '卷一', '第001章-延迟', '小说.md'), '第001章-延迟\n\n她迟到了三年。\n')
  write(path.join(sourceRoot, '故事主体', '卷一', '第001章-延迟', '剧本.md'), '第001章 剧本\n\n内景 旧城 夜\n')
  write(path.join(sourceRoot, '正文', '第002章-倒带.md'), '第002章-倒带\n\n磁带倒回起点。\n')
  write(path.join(sourceRoot, '规则', '文风.md'), '一拍一段，少用成语。\n')
  write(path.join(sourceRoot, '约束', '文风.md'), '一拍一段，少用成语。\n')
  write(path.join(sourceRoot, '世界书', '人物-柯秒.md'), ['---', '{', '  "id": "pj/wb/人物-柯秒",', '  "title": "人物·柯秒",', '  "tags": ["柯秒", "冷穿越"]', '}', '---', '', '# 人物·柯秒', '', '她在火锅局里醒来，只记得片段。'].join('\n'))
  write(path.join(sourceRoot, '世界书', '00-索引.md'), '# 世界书索引\n\n- 人物-柯秒\n')
  write(path.join(sourceRoot, '世界书', 'graph.json'), JSON.stringify({ entries: [{ id: 'pj/wb/人物-柯秒', title: '人物·柯秒' }] }, null, 2))
  write(path.join(sourceRoot, '资料', '归档', '访谈.json'), JSON.stringify({ docId: 'interview-1', meta: { title: '作者访谈' }, chunks: [{ id: 'c1', text: '第一问：为什么改名叫大梦。' }] }, null, 2))
  write(path.join(sourceRoot, '大纲', 'outline.json'), JSON.stringify({ nodes: [{ id: 'o1', title: '开篇', summary: '火锅局醒来' }, { id: 'o2', title: '倒带', summary: '磁带回起点' }], edges: [] }, null, 2))
  write(path.join(sourceRoot, '大纲', '001-004.md'), '# 第一卷大纲\n\n四章收口。\n')
  write(path.join(sourceRoot, '构思', '项目总览.md'), '# 大梦构思\n\n梦界之主。\n')
  write(path.join(sourceRoot, '素材', '开篇参考-哪吒讲古.md'), '# 开篇参考\n\n讲古的节奏。\n')
  write(path.join(sourceRoot, '日志', '2026-10-26.md'), '# 2026-10-26\n\n定了名字。\n')
  write(path.join(sourceRoot, '素材', '图片.jpg'), '不是真图片，只是占位文本')
  write(path.join(sourceRoot, '乱七八糟', '说明.md'), '这文件没有固定类别，必须记账。\n')
}

function treeDigest(dir) {
  const hash = createHash('sha256')
  const walk = (current) => {
    for (const dirent of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, dirent.name)
      if (dirent.isDirectory()) {
        hash.update(`d\0${path.relative(dir, file)}\0`)
        walk(file)
        continue
      }
      hash.update(`f\0${path.relative(dir, file)}\0`).update(fs.readFileSync(file))
    }
  }
  walk(dir)
  return hash.digest('hex')
}

// 假 advisor：只验证「信封组装 + HTTP 桥 + 错误映射」，不触碰真实模型。
function createAdvisorStub() {
  const state = { requests: [], lastBody: null }
  const handle = (body, res) => {
    state.lastBody = body
    state.requests.push(body)
    if (String(body?.question || '').includes('__fail__')) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'AGENT_PROVIDER_FAILED', error: 'stub advisor failed', retryable: false }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      taskType: body?.taskType,
      advice: 'stub advice：先收紧第二章的转折，再补一封信的来历。',
      result: { answer: '档案馆', claims: [] },
      meta: {
        requestId: 'req_stub',
        provider: 'stub-provider',
        targetRevision: body?.envelope?.target?.revision || null,
        sourceRefs: ['stub:ref'],
        budget: body?.envelope?.budget || null
      }
    }))
  }
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    let body = {}
    try { body = JSON.parse(raw) } catch { body = {} }
    if (req.method === 'POST' && String(req.url || '').startsWith('/api/advisor/task')) {
      handle(body, res)
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })
  return { server, state, handle }
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
}

function close(server) {
  return new Promise((resolve) => server.close(resolve))
}

async function closedPort() {
  const server = http.createServer()
  await listen(server)
  const port = server.address().port
  await close(server)
  return port
}

async function withStdio(env, run) {
  const client = new Client({ name: 'pinax-smoke', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath, args: [path.join(root, 'server/mcp/index.js')],
    env: { ...process.env, PINAX_KNOWLEDGE_RUNTIME: path.join(temp, 'no-kit'), PINAX_KNOWLEDGE_CACHE_ROOT: path.join(temp, 'cache'), ...env }
  })
  try {
    await client.connect(transport)
    const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent
    return await run(call)
  } finally { await client.close() }
}

async function runStdio() {
  await withStdio({}, async call => {
    const ref = { projectId: 'smoke-project' }
    const projects = await call('pinax_project_list', {})
    check('书架能定位测试作品', projects.count === 1 && projects.projects[0].rootPath === projectRoot)
    const opened = await call('pinax_project_open', ref)
    check('按 ID 读到 2 章', opened.counts?.chapters === 2)
    const chapters = await call('pinax_chapter_list', ref)
    check('遵循显式章序', chapters.chapters.map(item => item.title).join('/') === '开篇/转折')
    const chapter = await call('pinax_chapter_read', { ...ref, index: 1 })
    check('读到未截断的第二章', !chapter.truncated && chapter.content.includes('那封信') && chapter.chapterId === 'turn')
    const context = await call('pinax_project_context', ref)
    check('大纲、设定目录和约束可见', context.outline.nodes[0].title === '开篇' &&
      context.worldbook.entries[0].name === '林晚' && context.rules[0].name === '基调')
    const alias = await call('pinax_worldbook_read', { ...ref, name: '晚晚' })
    check('别名定位且不泄露私注', alias.entry.content.includes('档案馆') && !JSON.stringify(alias).includes('私注'))
    const hits = await call('pinax_knowledge_search', { ...ref, verb: 'worldbook_search', q: '档案馆' })
    check('未装资料卡引擎也能查正式设定', hits.results[0].id === alias.entry.id)
    const keyword = await call('pinax_project_catalog', { ...ref, action: 'search', kind: 'chapter', query: '那封信' })
    check('短语命中原稿', keyword.total === 1 && keyword.items[0].chapterId === 'turn', JSON.stringify(keyword))
    check('未登记作品不放行', (await call('pinax_project_open', { projectId: 'missing' })).code === 'PROJECT_NOT_REGISTERED')
    const manuscript = path.join(projectRoot, chapter.file)
    const request = { ...ref, chapterId: chapter.chapterId, contentHash: chapter.contentHash,
      content: '她把信折好放回抽屉。', note: '收紧结尾' }
    const proposal = await call('pinax_chapter_write', request)
    const again = await call('pinax_chapter_write', request)
    const preview = await call('pinax_chapter_read', { ...ref, index: 1, proposalId: proposal.proposal.id })
    check('提案按原文版本去重', proposal.created && again.reused && again.proposal.id === proposal.proposal.id)
    check('提案可读回、原稿不变', preview.note === request.note && preview.content === request.content &&
      preview.contentHash === chapter.contentHash && fs.readFileSync(manuscript, 'utf8') === chapter.content)
    check('无变化不提交', (await call('pinax_chapter_write', { ...request, content: chapter.content })).code === 'ERR_PROPOSAL_UNCHANGED')
    await assert.rejects(call('pinax_chapter_write', { ...ref, content: request.content, contentHash: chapter.contentHash }), { code: -32602 })
    await checkImports(call)
  })
  await withStdio({ PINAX_PUBLIC_ORIGINS: 'https://example.com' }, async call => {
    const projectPath = projectRoot
    const publicCalls = [
      ['pinax_project_list', {}],
      ['pinax_chapter_write', { projectPath, chapterIndex: 0, content: '提案', contentHash: 'a'.repeat(64) }],
      ['pinax_rule_write', { projectPath, name: '约束', content: '导入' }]
    ]
    for (const [name, args] of publicCalls) check('公网拒绝 ' + name, (await call(name, args)).code === 'ERR_MCP_LOCAL_ONLY')
  })
}

async function checkImports(call) {
  const ref = { projectPath: path.join(temp, '素材接收') }
  const init = await call('pinax_project_init', { ...ref, name: '资料书' })
  const same = await call('pinax_project_init', ref)
  check('空作品可按路径重开', init.created && !same.created && init.project.projectId === same.project.projectId &&
    (await call('pinax_chapter_list', ref)).total === 0)
  const rule = { ...ref, name: '文风', content: '用短句。' }
  const first = await call('pinax_rule_write', rule)
  const second = await call('pinax_rule_write', rule)
  const changedRule = { ...rule, content: '不用形容词。' }
  const conflict = await call('pinax_rule_write', changedRule)
  const changed = await call('pinax_rule_write', { ...changedRule, overwrite: true })
  check('规则冲突需明确覆盖', first.created && second.reused && conflict.code === 'ERR_RULE_EXISTS' && changed.updated &&
    fs.readFileSync(path.join(ref.projectPath, first.file), 'utf8') === changedRule.content)
  const person = { ...ref, name: '苏醒', type: 'entity', content: '住在河边。', aliases: ['河伯'], tags: ['人物'] }
  const created = await call('pinax_worldbook_write', person)
  const updatePerson = { ...person, content: '住在山上。' }
  const denied = await call('pinax_worldbook_write', updatePerson)
  const updated = await call('pinax_worldbook_write', { ...updatePerson, overwrite: true })
  const saved = await call('pinax_worldbook_read', { ...ref, name: '河伯' })
  check('设定按稳定 ID 更新', created.created && denied.code === 'ERR_ENTRY_EXISTS' && updated.id === created.id &&
    saved.entry.content === updatePerson.content && (await call('pinax_worldbook_list', ref)).total === 1)
  const intro = { ...ref, chapterNumber: 3, title: '初次见面', content: '久别重逢。' }
  const chapter = await call('pinax_chapter_import', intro)
  const next = await call('pinax_chapter_import', { ...ref, content: '后来。' })
  const reused = await call('pinax_chapter_import', intro)
  const refused = await call('pinax_chapter_import', { ...intro, content: '变更。' })
  check('源稿编号可跳号，追加不覆盖，重复导入不重复建章', chapter.created && next.chapter.number === 4 && reused.reused &&
    refused.code === 'ERR_CHAPTER_EXISTS' && (await call('pinax_chapter_read', { ...ref, chapterId: chapter.chapter.chapterId })).content === intro.content)

  const sourcePath = path.join(temp, '素材')
  buildSourceFixture(sourcePath)
  const before = treeDigest(sourcePath)
  const target = { projectPath: path.join(temp, '目录接收') }
  await call('pinax_project_init', { ...target, name: '目录导入' })
  const plan = await call('pinax_project_import', { ...target, sourcePath })
  check('默认预览，列出无法识别的文件和不符合对象契约的设定', plan.mode === 'plan' && plan.written.length === 0 &&
    plan.skipReasons['worldbook-not-conform'] && plan.skipped.some(row => row.file === '乱七八糟/说明.md') &&
    plan.skipped.some(row => row.file === '世界书/graph.json') && (await call('pinax_chapter_list', target)).total === 0)
  const apply = { ...target, sourcePath, worldbookMode: 'wrap', dryRun: false }
  const imported = await call('pinax_project_import', apply)
  check('导入正文、衍生参考和作者条目', !imported.failedCount && imported.decisions.chapter === 2 &&
    imported.decisions.material === 1 && imported.items.some(row => row.wrapped && row.name === '人物·柯秒'), JSON.stringify(imported.writeFailures))
  const readBack = await call('pinax_project_context', target)
  check('目录顺序、大纲节点和重复规则归并正确', readBack.chapters[0].title === '延迟' && readBack.outline.nodeCount === 2 &&
    readBack.rules.length === 1 && readBack.worldbook.entries[0].status === 'provisional')
  const repeated = await call('pinax_project_import', apply)
  check('再次导入复用已存在的文件，源目录不变', repeated.reusedCount === imported.writtenCount &&
    repeated.createdCount === 0 && treeDigest(sourcePath) === before, JSON.stringify(repeated.writeFailures))
  write(path.join(sourcePath, '正文/第002章-倒带.md'), '作者另改。')
  const clash = await call('pinax_project_import', apply)
  check('批量导入内容冲突默认拒绝', clash.writeFailures.some(row => row.code === 'ERR_CHAPTER_EXISTS'))
  const index = await call('pinax_project_index', target)
  check('资料索引盘点只显示真实状态', index.verdict === 'runtime-missing' && index.inputs.files > 0 && !fs.existsSync(index.cacheRoot))
  const sync = await call('pinax_project_index', { ...target, action: 'sync' })
  const missing = await call('pinax_knowledge_search', { ...target, q: '访谈' })
  check('未安装资料卡引擎时同步与检索明确失败', sync.code === 'KNOWLEDGE_RUNTIME_MISSING' && missing.code === sync.code)
  await assert.rejects(call('pinax_knowledge_search', { ...target, verb: 'kb_write', q: '访谈' }), { code: -32602 })
  check('拒绝源目录与作品目录相互包含', (await call('pinax_project_import', { ...target, sourcePath: target.projectPath })).code === 'ERR_SOURCE_IS_PROJECT')
  const dirty = await call('pinax_project_init', { projectPath: sourcePath, name: '非空' })
  check('不能在作者素材目录新建作品', !dirty.ok && !fs.existsSync(path.join(sourcePath, '.pinax')))
  const outside = path.join(temp, 'outside')
  fs.mkdirSync(outside)
  fs.renameSync(path.join(target.projectPath, 'documents/rules'), path.join(target.projectPath, 'documents/archived'))
  fs.symlinkSync(outside, path.join(target.projectPath, 'documents/rules'), 'junction')
  const external = await call('pinax_rule_write', { ...target, name: '链接', content: '不可写入外部。' })
  check('目录外文件不可写', !fs.readdirSync(outside).length && external.code === 'PATH_ESCAPE_DENIED', JSON.stringify(external))
}

async function runAskStdio(advisorUrl, stub) {
  await withStdio({ PINAX_SERVER_URL: advisorUrl }, async call => {
    const ask = await call('pinax_agent_ask', { projectPath: projectRoot, question: '林晚在档案馆里发现的信说明了什么？' })
    check('agent_ask 返回意见', ask.ok === true && String(ask.advice).includes('stub advice'), JSON.stringify(ask).slice(0, 240))

    const body = stub.state.lastBody
    const kinds = (body?.envelope?.blocks || []).map((block) => block.kind)
    check('agent_ask 默认任务类型', body?.taskType === 'authoring.knowledge.query', String(body?.taskType))
    check('agent_ask 信封带 surface/版本', body?.envelope?.surface === 'authoring' && body?.envelope?.version === 1, JSON.stringify(body?.envelope?.surface))
    check('agent_ask 信封含约束/大纲/世界书', ['rules', 'outline', 'worldbook'].every((kind) => kinds.includes(kind)), kinds.join(','))
    check('agent_ask 默认不带章节正文', !kinds.includes('selection'), kinds.join(','))
    check('agent_ask 世界书带档案馆正文', String((body?.envelope?.blocks || []).find((block) => block.kind === 'worldbook')?.content || '').includes('档案馆'))
    check('agent_ask 使用任务 profile 预算', body?.envelope?.budget?.maxChars === 28000, String(body?.envelope?.budget?.maxChars))
    const sum = (body?.envelope?.blocks || []).reduce((total, block) => total + String(block.content || '').length, 0)
    check('agent_ask 预算 usedChars 自洽', sum === body?.envelope?.budget?.usedChars && sum <= (body?.envelope?.budget?.maxChars || 0), `${sum} vs ${body?.envelope?.budget?.usedChars}`)
    check('agent_ask 回执带块清单与来源', ask.context?.blocks?.length >= 3 && ask.meta?.requestId === 'req_stub' && ask.meta?.provider === 'stub-provider', JSON.stringify(ask.meta).slice(0, 200))

    const review = await call('pinax_agent_ask', { projectPath: projectRoot, question: '批注这一章', taskType: 'authoring.review.chapter' })
    const reviewBlocks = (stub.state.lastBody?.envelope?.blocks || [])
    check('review.chapter 默认最后一章', reviewBlocks.some((block) => block.kind === 'selection' && String(block.content).includes('那封信')), JSON.stringify(reviewBlocks.map((block) => block.kind)))
    check('review.chapter 提示默认章节', (review.context?.warnings || []).some((warning) => warning.includes('默认使用最后一章')), JSON.stringify(review.context?.warnings))

    const denied = await call('pinax_agent_ask', { projectPath: projectRoot, question: '续写下一段', taskType: 'authoring.continue' })
    check('拒绝非只读任务', denied.ok === false && denied.code === 'ERR_ASK_TASK_NOT_ALLOWED', JSON.stringify(denied).slice(0, 200))

    await assert.rejects(call('pinax_agent_ask', { projectPath: projectRoot }), { code: -32602 })

    const failed = await call('pinax_agent_ask', { projectPath: projectRoot, question: '__fail__ 看看这段' })
    check('advisor 失败映射 typed error', failed.ok === false && failed.code === 'ERR_ADVISOR_FAILED', JSON.stringify(failed).slice(0, 200))

    const notProject = await call('pinax_agent_ask', { projectPath: temp, question: '这本书讲什么？' })
    check('agent_ask 同样拒绝非项目目录', notProject.ok === false && notProject.code === 'NOT_FOUND', JSON.stringify(notProject).slice(0, 200))

    const experts = await call('pinax_expert_list', {})
    check('expert_list 返回 3 位内置', experts.ok === true && experts.count === 3 && ['polish-master', 'dramaturg', 'senior-reader'].every((id) => experts.experts?.some((expert) => expert.id === id)), JSON.stringify(experts).slice(0, 240))
    check('expert_list 默认不给模板', (experts.experts || []).every((expert) => expert.prompt === undefined))
    const withPrompt = await call('pinax_expert_list', { includePrompt: true })
    check('expert_list 可选返回模板', (withPrompt.experts || []).every((expert) => typeof expert.prompt === 'string' && expert.prompt.length > 0))

    const invoked = await call('pinax_expert_invoke', { projectPath: projectRoot, expertId: 'polish-master', question: '重点看对话' })
    const invokeBody = stub.state.lastBody
    check('expert_invoke 返回意见', String(invoked.advice).includes('stub advice') && invoked.expert?.id === 'polish-master', JSON.stringify(invoked).slice(0, 200))
    check('expert_invoke 模板与问题都进入提问', String(invokeBody?.question || '').includes('请以润笔编辑的身份') && String(invokeBody?.question || '').includes('重点看对话'))
    check('expert_invoke 带末章正文', (invokeBody?.envelope?.blocks || []).some((block) => block.kind === 'selection' && String(block.content).includes('那封信')))
    check('expert_invoke 预算按专家配置', invokeBody?.envelope?.budget?.maxChars === 24000, String(invokeBody?.envelope?.budget?.maxChars))

    const templateOnly = await call('pinax_expert_invoke', { projectPath: projectRoot, expertId: 'senior-reader' })
    check('expert_invoke 可只用模板', templateOnly.ok === true && String(stub.state.lastBody?.question || '').includes('资深读者'))

    const missingExpert = await call('pinax_expert_invoke', { projectPath: projectRoot, expertId: 'no-such-expert' })
    check('未知专家 typed error', missingExpert.ok === false && missingExpert.code === 'ERR_EXPERT_NOT_FOUND', JSON.stringify(missingExpert).slice(0, 200))
  })
}

async function runInProcess(deadPort) {
  const { askAdvisor, resolveAdvisorBaseUrl } = await import(pathToFileURL(path.join(root, 'server/mcp/agentAsk.js')).href)

  let publicTarget = null
  try { resolveAdvisorBaseUrl('http://10.0.0.5:3001') } catch (error) { publicTarget = error }
  check('拒绝非回环 advisor 地址', publicTarget?.code === 'ERR_ADVISOR_TARGET_INVALID', publicTarget?.message)

  let unavailable = null
  try {
    await askAdvisor({ projectPath: projectRoot, question: '在吗', advisorBaseUrl: `http://127.0.0.1:${deadPort}` })
  } catch (error) {
    unavailable = error
  }
  check('advisor 未启动给 ERR_ADVISOR_UNAVAILABLE', unavailable?.code === 'ERR_ADVISOR_UNAVAILABLE', unavailable?.message)
}

async function runExperts() {
  process.env.PINAX_APP_DATA = appData
  const registry = await import(pathToFileURL(path.join(root, 'server/mcp/experts/registry.js')).href)
  const { askAdvisor, resolveAskTask, ASK_TASK_TYPES } = await import(pathToFileURL(path.join(root, 'server/mcp/agentAsk.js')).href)
  const expertFile = path.join(appData, 'experts.json')

  const builtin = registry.loadExperts({ appDataPath: appData })
  check('内置专家 3 个', builtin.experts.length === 3, builtin.experts.map((expert) => expert.id).join(','))
  check('内置专家 id 齐全', ['polish-master', 'dramaturg', 'senior-reader'].every((id) => builtin.experts.some((expert) => expert.id === id)))
  check('专家只用只读任务', builtin.experts.every((expert) => ASK_TASK_TYPES.includes(expert.taskType)), builtin.experts.map((expert) => expert.taskType).join(','))
  check('专家预算不超任务上限', builtin.experts.every((expert) => expert.maxChars <= resolveAskTask(expert.taskType).profile.maxChars))
  check('无配置文件时不创建文件', builtin.file === null && !fs.existsSync(expertFile))

  write(expertFile, JSON.stringify({
    schema: 'pinax-experts@1',
    experts: [
      {
        id: 'my-editor',
        name: '我的编辑',
        role: '按作者自己的口径挑错',
        taskType: 'authoring.review.chapter',
        prompt: '按我的要求看：{question}',
        context: { chapter: 'last', includeOutline: false, worldbookLimit: 2 },
        maxChars: 8000
      },
      { id: 'bad-task', name: '坏任务', taskType: 'authoring.continue', prompt: '续写' },
      { id: 'bad-hooks', name: '坏钩子', taskType: 'authoring.review.chapter', prompt: 'x', hooks: { after: 'rm -rf' } },
      { id: 'polish-master', name: '润笔大师（本机版）', taskType: 'authoring.review.chapter', prompt: '只挑错别字与病句。', context: { chapter: 'last' }, maxChars: 6000 },
      { id: 'dramaturg', disabled: true }
    ]
  }, null, 2))

  const loaded = registry.loadExperts({ appDataPath: appData })
  check('配置文件按应用数据目录读取', loaded.file === expertFile, String(loaded.file))
  check('自定义专家被加载', loaded.experts.some((expert) => expert.id === 'my-editor'))
  check('内置专家可被覆盖', loaded.experts.find((expert) => expert.id === 'polish-master')?.name === '润笔大师（本机版）')
  check('内置专家可被停用', !loaded.experts.some((expert) => expert.id === 'dramaturg'))
  check('非只读任务被拒绝', !loaded.experts.some((expert) => expert.id === 'bad-task') && loaded.warnings.some((warning) => warning.includes('bad-task')))
  check('hooks 配置被拒绝', !loaded.experts.some((expert) => expert.id === 'bad-hooks') && loaded.warnings.some((warning) => warning.includes('hooks')))

  const tooBig = registry.validateExpert({ id: 'too-big', name: '超预算', taskType: 'authoring.next-actions', prompt: 'x', maxChars: 32000 })
  check('超预算专家被拒绝', tooBig.valid === false && tooBig.failures.some((failure) => failure.includes('预算上限')), JSON.stringify(tooBig.failures))

  const myEditor = loaded.experts.find((expert) => expert.id === 'my-editor')
  const composed = registry.composeExpertQuestion(myEditor, '第 2 章的结尾')
  check('模板占位符被替换', composed === '按我的要求看：第 2 章的结尾', composed)
  const appended = registry.composeExpertQuestion(registry.BUILTIN_EXPERTS[0], '重点看对话')
  check('无占位符时问题附在末尾', appended.includes('重点看对话') && appended.startsWith('请以润笔编辑的身份'), appended.slice(0, 60))
  check('空问题只用模板', registry.composeExpertQuestion(registry.BUILTIN_EXPERTS[0], '') === registry.BUILTIN_EXPERTS[0].prompt)

  const options = registry.expertAskOptions(myEditor)
  check('专家选项映射完整', options.taskType === 'authoring.review.chapter' && options.chapterPolicy === 'last' && options.includeOutline === false && options.maxChars === 8000, JSON.stringify(options))

  const stub = createAdvisorStub()
  await listen(stub.server)
  try {
    const advisorUrl = `http://127.0.0.1:${stub.server.address().port}`
    const ask = await askAdvisor({
      projectPath: projectRoot,
      question: registry.composeExpertQuestion(myEditor, '第 2 章的结尾'),
      options: registry.expertAskOptions(myEditor),
      advisorBaseUrl: advisorUrl
    })
    const body = stub.state.lastBody
    const kinds = (body?.envelope?.blocks || []).map((block) => block.kind)
    check('专家提问走既有 advisor', String(ask.advice).includes('stub advice') && body?.taskType === 'authoring.review.chapter', String(body?.taskType))
    check('专家模板进入问题', String(body?.question || '').includes('按我的要求看：第 2 章的结尾'), String(body?.question).slice(0, 80))
    check('专家上下文按配置附带末章', kinds.includes('selection') && !kinds.includes('outline'), kinds.join(','))
    check('专家字数上限生效', body?.envelope?.budget?.maxChars === 8000, String(body?.envelope?.budget?.maxChars))
  } finally {
    await close(stub.server)
  }
}

async function runHttp() {
  const { handleMcpHttp } = await import(pathToFileURL(path.join(root, 'server/mcp/http.js')).href)
  const stub = createAdvisorStub()
  const server = http.createServer(async (req, res) => {
    if (String(req.url || '').startsWith('/api/advisor/task')) {
      let raw = ''
      for await (const chunk of req) raw += chunk
      let body = {}
      try { body = JSON.parse(raw) } catch { body = {} }
      stub.handle(body, res)
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    if (body) {
      try { req.body = JSON.parse(body) } catch { req.body = undefined }
    }
    await handleMcpHttp(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const url = `http://127.0.0.1:${port}/mcp`
  const init = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'http-smoke', version: '0.0.0' } }
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(init)
    })
    const body = await response.json()
    check('HTTP initialize 返回 serverInfo', response.ok && body.result?.serverInfo?.name === 'pinax-local', JSON.stringify(body).slice(0, 240))

    const blocked = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin: 'https://evil.example' },
      body: JSON.stringify(init)
    })
    check('HTTP 拒绝浏览器 Origin', blocked.status === 403, String(blocked.status))

    // 经反代转发的请求一律拒：同机 nginx 转发后 remoteAddress 是回环、Host 可能被改写成
    // localhost，这两道校验会被击穿，带转发头就是反代来的证据。
    const proxied = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': '203.0.113.7',
        'x-forwarded-host': 'localhost'
      },
      body: JSON.stringify(init)
    })
    check('HTTP 拒绝经反代转发的请求', proxied.status === 403, String(proxied.status))

    const expertCall = {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'pinax_expert_list', arguments: {} }
    }
    const expertResponse = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(expertCall)
    })
    const expertBody = await expertResponse.json()
    let expertPayload = {}
    try { expertPayload = JSON.parse(expertBody.result?.content?.find((item) => item.type === 'text')?.text || '{}') } catch { expertPayload = {} }
    check(
      'HTTP expert_list 读取本机配置',
      expertPayload.count === 3
        && expertPayload.experts?.some((expert) => expert.id === 'polish-master' && expert.name === '润笔大师（本机版）')
        && !expertPayload.experts?.some((expert) => expert.id === 'dramaturg'),
      JSON.stringify(expertPayload.experts?.map((expert) => expert.id))
    )

    // /mcp 轨：按监听端口回环调既有 /api/advisor，验证同一服务上的问答桥。
    const call = {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'pinax_agent_ask',
        arguments: { projectPath: projectRoot, question: '档案馆那封信是谁写的？' }
      }
    }
    const asked = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(call)
    })
    const askedBody = await asked.json()
    const askedText = askedBody.result?.content?.find((item) => item.type === 'text')?.text || ''
    let askedPayload = {}
    try { askedPayload = JSON.parse(askedText) } catch { askedPayload = {} }
    check('HTTP /mcp 问答桥可用', asked.ok && askedPayload.ok === true && String(askedPayload.advice).includes('stub advice'), JSON.stringify(askedPayload).slice(0, 240))
    check('HTTP /mcp 用本机端口调 advisor', stub.state.lastBody?.envelope?.surface === 'authoring' && stub.state.lastBody?.taskType === 'authoring.knowledge.query', JSON.stringify(stub.state.lastBody?.taskType))

    const badCall = { ...call, id: 3, params: { ...call.params, arguments: { ...call.params.arguments, question: '__fail__ 看这段' } } }
    const failedResponse = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(badCall)
    })
    const failedBody = await failedResponse.json()
    const failedText = failedBody.result?.content?.find((item) => item.type === 'text')?.text || ''
    let failedPayload = {}
    try { failedPayload = JSON.parse(failedText) } catch { failedPayload = {} }
    check('HTTP /mcp 透传 typed error', failedPayload.ok === false && failedPayload.code === 'ERR_ADVISOR_FAILED', JSON.stringify(failedPayload).slice(0, 200))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

try {
  buildFixture()
  const stub = createAdvisorStub()
  await listen(stub.server)
  const advisorUrl = `http://127.0.0.1:${stub.server.address().port}`
  try {
    await runStdio()
    await runAskStdio(advisorUrl, stub)
  } finally {
    await close(stub.server)
  }
  await runInProcess(await closedPort())
  await runExperts()
  await runHttp()
} catch (error) {
  failed += 1
  console.error(`FAIL runner — ${error.stack || error.message}`)
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}

console.log(`mcp smoke: ${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
