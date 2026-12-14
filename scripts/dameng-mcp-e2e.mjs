import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import express from 'express'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createKnowledgeRouter } from '../server/routes/knowledge.js'

// Only a supplied directory is read. All writes, including the registry and index, are isolated.
const input = process.env.DAMENG_SOURCE
assert(input && path.isAbsolute(input), '请用 DAMENG_SOURCE 指定要读取的源目录绝对路径。')
const sourcePath = fs.realpathSync(input)
const base = path.resolve(process.env.PINAX_E2E_ROOT || path.join(os.tmpdir(), 'pinax-dameng-e2e'))
assert(base !== sourcePath && !base.startsWith(sourcePath + path.sep), '验收目录必须在原稿目录外。')
const root = fileURLToPath(new URL('../', import.meta.url))
fs.mkdirSync(base, { recursive: true })
const runRoot = fs.mkdtempSync(path.join(base, 'run-'))
const projectPath = path.join(runRoot, 'project')
Object.assign(process.env, {
  PINAX_APP_DATA: path.join(runRoot, 'app'),
  PINAX_KNOWLEDGE_CACHE_ROOT: path.join(runRoot, 'cache'),
  PINAX_KERNEL_PROJECT_ROOT: '', PINAX_PUBLIC_ORIGINS: '', PINAX_PROXY_SECRET: '', PINAX_KIT_PROTOCOL_PORT: ''
})

function digest() {
  const hash = createHash('sha256')
  for (const name of fs.readdirSync(sourcePath, { recursive: true }).sort()) {
    const file = path.join(sourcePath, name)
    const stat = fs.lstatSync(file)
    hash.update(name).update('\0')
    if (stat.isFile()) hash.update(fs.readFileSync(file))
  }
  return hash.digest('hex')
}

const before = digest()
const app = express()
app.use(express.json())
app.use('/api/knowledge', createKnowledgeRouter())
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const client = new Client({ name: 'manuscript-import', version: '1.0.0' })
const transport = new StdioClientTransport({
  command: process.execPath, cwd: root, args: ['server/mcp/index.js'],
  env: { ...process.env, PINAX_SERVER_URL: 'http://127.0.0.1:' + server.address().port }
})

async function call(name, args = {}) {
  const { structuredContent: result } = await client.callTool({ name: 'pinax_' + name, arguments: { projectPath, ...args } })
  assert(result.ok, name + ' ' + result.code + ' ' + result.message)
  return result
}

try {
  await client.connect(transport)
  await call('project_init', { name: '导入验收' })
  const strict = await call('project_import', { sourcePath })
  assert.equal(strict.written.length, 0)
  assert.equal((await call('chapter_list')).total, 0)
  const request = { sourcePath, worldbookMode: 'wrap', dryRun: false }
  const imported = await call('project_import', request)
  assert.deepEqual(imported.writeFailures, [])
  const chapters = imported.written.filter(row => row.chapter)
  assert(chapters.length, '未识别到正文。请检查原稿章节编号。')
  assert.equal((await call('chapter_list')).total, chapters.length)
  for (const row of chapters) {
    const actual = fs.readFileSync(path.join(projectPath, row.target))
    assert(actual.equals(fs.readFileSync(path.join(sourcePath, row.source))), row.source + ' 导入后内容改变')
  }
  const repeat = await call('project_import', request)
  assert.equal(repeat.reusedCount, imported.writtenCount)
  const { chapterId } = chapters[0].chapter
  const original = await call('chapter_read', { chapterId, maxChars: 200000 })
  const content = '试读稿\n' + original.content.slice(0, 256)
  const { proposal } = await call('chapter_write', { chapterId, content, contentHash: original.contentHash })
  assert.equal((await call('chapter_read', { chapterId, proposalId: proposal.id })).content, content)
  const unchanged = await call('chapter_read', { chapterId, includeProposals: true })
  assert.equal(unchanged.contentHash, original.contentHash)
  assert(unchanged.proposals.some(row => row.id === proposal.id))
  const status = await call('project_index')
  let index = status.verdict
  if (status.runtimeInstalled) {
    index = (await call('project_index', { action: 'sync' })).verdict
    assert.equal(index, 'fresh')
    await call('knowledge_search', { verb: 'kb_search', q: '设定' })
  }
  assert.equal(digest(), before, '源文件已变化。')
  const report = { strict: strict.decisions, imported: imported.decisions, skipped: imported.skipReasons,
    chapters: chapters.length, reused: repeat.reusedCount, index, sourceHash: before }
  fs.writeFileSync(path.join(runRoot, 'report.json'), JSON.stringify(report, null, 2))
  process.stdout.write(JSON.stringify({ ...report, runRoot }) + '\n')
} finally {
  await client.close()
  server.close()
}
