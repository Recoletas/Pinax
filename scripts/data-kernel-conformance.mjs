import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import express from 'express'
import { chromium } from 'playwright'
import { parseWorldObject, serializeWorldObject } from '@pinax/core/domain/worldObjectContract'
import { openDataKernel } from '../server/services/dataKernel/dataKernel.mjs'
import { fileHash } from '../server/services/dataKernel/files.mjs'
import { createKernelRouter } from '../server/routes/kernel.js'
import { createKernelProjectHost } from '../server/services/dataKernel/projectHost.mjs'
import { registerProjectHandlers } from '../electron/ipc/registerProjectHandlers.mjs'
import channelsModule from '../electron/ipc/channels.cjs'
import { readProjectManifest } from '../electron/projects/projectManifest.mjs'
import { createProjectService } from '../electron/projects/projectService.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'pinax-data-kernel-'))
const timestamp = '2026-12-11T00:00:00.000Z'
const manifest = { schemaVersion: 1, projectId: 'conformance', name: '铅青测试', domains: [] }
const object = (id = 'ether', extra = {}) => ({
  id, title: id, status: 'canon', type: 'entity', updatedAt: timestamp,
  canonical_facts: '', in_universe_notes: '', open_questions: '', author_notes: '', ...extra
})
const richObject = object('ether-engine', {
  title: '以太机', aliases: ['Ether engine'], domains: ['technology'], tags: ['器物'],
  canonical_facts: '以太机需冷却。\n', in_universe_notes: '工会称它不会故障。\n```md\n## Author Notes\n```',
  open_questions: '谁造的是原型？', author_notes: '第二卷才揭露。\n',
  profile: { active: true, parts: ['轴承'], units: 4 }, relations: [{ type: 'powered_by', target: 'ether' }]
})
const yaml = serializeWorldObject(richObject)
const must = result => {
  assert.equal(result.ok, true, JSON.stringify(result.error))
  return result.value
}
const fails = (result, code) => assert.equal(result.error?.code, code, JSON.stringify(result))
let count = 0
const cases = []
const test = (number, label, run) => cases.push({ number, label, run })

function fixture(name, run, options = {}) {
  const root = join(scratch, name)
  const userRoot = join(root, 'user')
  for (const dir of ['.pinax', 'objects', 'manuscript', 'narrative', 'documents', 'studio']) mkdirSync(join(root, dir), { recursive: true })
  const write = (path, value) => writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value) + '\n')
  const put = (item, file = item.id) => write('objects/' + file + '.md', serializeWorldObject(item))
  write('.pinax/project.json', manifest)
  let kernel
  return Promise.resolve().then(() => run({
    root, userRoot, write, put,
    open() { kernel?.close(); kernel = openDataKernel(root, { userRoot, scanIntervalMs: 0, ...options }); return kernel },
    get kernel() { return kernel }
  })).finally(() => kernel?.close())
}

test(1, 'YAML 与四层正文无损往返', () => {
  const parsed = parseWorldObject(yaml)
  assert.deepEqual(parsed.object, richObject)
  assert.deepEqual(parseWorldObject(serializeWorldObject(parsed.object)).object, richObject)
})
test(2, '缺字段、未知字段与重复键拒绝', () => {
  for (const field of ['id', 'status']) {
    assert.throws(() => parseWorldObject(yaml.replace(new RegExp('^' + field + ':.*\\n', 'm'), '')), { code: 'INVALID_OBJECT_SCHEMA', field })
  }
  assert.throws(() => parseWorldObject(yaml.replace('status: canon', 'status: canon\nstatus: deprecated')), { code: 'INVALID_OBJECT_SCHEMA' })
  assert.throws(() => parseWorldObject(yaml.replace('status: canon', 'status: canon\nprivateField: true')), { code: 'INVALID_OBJECT_SCHEMA' })
})
test(3, '拒绝旧本体，接收三种正式类型', () => {
  for (const type of ['faction', 'rule']) assert.throws(() => parseWorldObject(yaml.replace('type: entity', 'type: ' + type)), { code: 'INVALID_OBJECT_SCHEMA' })
  for (const type of ['entity', 'event', 'concept']) assert.equal(parseWorldObject(serializeWorldObject(object('ether', { type }))).object.type, type)
})
test(4, '项目自定义领域影响存量文件校验', () => fixture('domains', f => {
  f.write('objects/ether-engine.md', yaml.replace('technology', 'unknown-domain'))
  const k = f.open()
  assert.equal(must(k.query('project.health')).parseErrors[0].code, 'INVALID_OBJECT_SCHEMA')
  assert.throws(() => parseWorldObject(yaml.replace('technology', 'unknown-domain')), { code: 'INVALID_OBJECT_SCHEMA' })
  f.write('.pinax/project.json', { ...manifest, domains: ['unknown-domain'] })
  assert.equal(must(k.query('object.get', { id: 'ether-engine' })).domains[0], 'unknown-domain')
  f.write('.pinax/project.json', manifest)
  assert.equal(must(f.open().query('project.health')).parseErrors[0].code, 'INVALID_OBJECT_SCHEMA')
}))
test(5, '拒绝非法关系类型和非稳定引用', () => {
  assert.throws(() => parseWorldObject(yaml.replace('powered_by', 'Bad-Type')), { code: 'INVALID_OBJECT_SCHEMA' })
  assert.throws(() => parseWorldObject(yaml.replace('target: ether', 'target: ../ether')), { code: 'INVALID_OBJECT_SCHEMA' })
})
test(6, '重复 ID 双边拒绝，删重后恢复投影', () => fixture('duplicates', f => {
  f.put(object(), 'a')
  f.put(object(), 'b')
  const k = f.open()
  const health = must(k.command('index.rebuild'))
  assert.deepEqual(health.parseErrors.map(({ relativePath, code }) => [relativePath, code]),
    [['objects/a.md', 'DUPLICATE_OBJECT_ID'], ['objects/b.md', 'DUPLICATE_OBJECT_ID']])
  assert.equal(must(k.query('object.get', { id: 'ether' })), null)
  rmSync(join(f.root, 'objects/b.md'))
  assert.equal(must(k.query('object.get', { id: 'ether' })).relativePath, 'objects/a.md')
  assert.deepEqual(must(k.query('project.health')).parseErrors, [])
}))
test(7, '改标题和领域保持路径与关联', () => fixture('rename', f => {
  f.put(richObject)
  f.put(object(), 'old-filename')
  const k = f.open()
  const before = must(k.query('object.get', { id: 'ether' }))
  must(k.command('object.upsert', { object: object('ether', { title: '以太', domains: ['foundations'] }), expectedHash: before.contentHash }))
  const after = must(k.query('object.get', { id: 'ether' }))
  assert.equal(after.relativePath, before.relativePath)
  assert.equal(after.title, '以太')
  assert.equal(after.inbound[0].sourceId, 'ether-engine')
  assert.deepEqual(must(k.query('project.health')).danglingRelations, [])
}))
test(8, '单向声明派生反向查阅', () => fixture('reverse', f => {
  f.put(richObject); f.put(object())
  const k = f.open()
  const result = must(k.query('object.get', { id: 'ether', graphDepth: 1 }))
  assert.equal(result.inbound[0].relationType, 'powered_by')
  assert.equal(result.inbound[0].sourceId, 'ether-engine')
  assert.deepEqual(result.outbound, [])
  assert.equal(result.graph.nodes.length, 2)
}))
test(9, '正文维基链接不写关系表', () => fixture('wikilink', f => {
  f.put(object('ether', { canonical_facts: '联系 [[engine]]' }))
  must(f.open().query('project.open'))
  const db = new Database(join(f.root, '.pinax/index.db'), { readonly: true })
  try { assert.equal(db.prepare('SELECT count(*) AS count FROM object_relations').get().count, 0) }
  finally { db.close() }
}))
test(10, '循环图去重并受深度约束', () => fixture('cycles', f => {
  f.put(object('aa', { relations: [{ type: 'knows', target: 'bb' }] }))
  f.put(object('bb', { relations: [{ type: 'knows', target: 'aa' }] }))
  const k = f.open()
  const { graph } = must(k.query('object.get', { id: 'aa', graphDepth: 3 }))
  assert.deepEqual(graph.nodes.map(node => node.id).sort(), ['aa', 'bb'])
  assert.equal(graph.edges.length, 2)
  fails(k.query('object.get', { id: 'aa', graphDepth: 4 }), 'INVALID_INPUT')
}))
test(11, '坏文件单独记录，正常文件仍可写', () => fixture('broken', f => {
  f.put(object()); f.put(richObject)
  f.write('objects/broken.md', 'bad')
  const k = f.open()
  assert.equal(must(k.command('index.rebuild')).parseErrors[0].relativePath, 'objects/broken.md')
  const current = must(k.query('object.get', { id: 'ether' }))
  must(k.command('object.upsert', { object: object('ether', { title: '修改后' }), expectedHash: current.contentHash }))
  assert.equal(must(k.query('object.query')).length, 2)
}))
test(12, '允许悬空边，删除目标不会改源文件', () => fixture('dangling', f => {
  const k = f.open()
  must(k.command('object.upsert', { object: object('engine', { relations: [{ type: 'powered_by', target: 'alchemy' }] }) }))
  assert.equal(must(k.query('project.health')).danglingRelations[0].targetId, 'alchemy')
  const target = must(k.command('object.upsert', { object: object('alchemy') }))
  assert.deepEqual(must(k.query('project.health')).danglingRelations, [])
  const before = readFileSync(join(f.root, 'objects/engine.md'))
  must(k.command('object.delete', { id: 'alchemy', expectedHash: target.contentHash }))
  assert.deepEqual(readFileSync(join(f.root, 'objects/engine.md')), before)
  assert.equal(must(k.query('project.health')).danglingRelations[0].targetId, 'alchemy')
}))

function indexContents(root) {
  const db = new Database(join(root, '.pinax/index.db'), { readonly: true })
  try {
    const tables = db.prepare('PRAGMA table_list').all().filter(row => row.schema === 'main' && ['table', 'virtual'].includes(row.type) && !row.name.startsWith('sqlite_'))
    return Object.fromEntries(tables.map(({ name }) => [
      name, db.prepare('SELECT * FROM "' + name + '"').all().map(row => JSON.stringify(row)).sort()
    ]))
  } finally { db.close() }
}

function memorySnapshot(content = '港口夜间关门。') {
  const item = { id: 'memory-1', content, scope: 'project', scopeId: manifest.projectId, status: 'pending' }
  const revision = { id: 'revision-1', schemaVersion: 1, candidateId: item.id, parentId: null,
    operation: 'created', recordedAt: 1200, before: null, after: item }
  return { items: [{ ...item, _historyHead: revision.id, _historyPending: [revision] }], expectedHash: null }
}

test(13, '删除派生库可等价重建，运行态完整', () => fixture('rebuild', f => {
  f.put(richObject); f.put(object())
  const k = f.open()
  const chapter = must(k.command('manuscript.create', { title: '第一章', text: '门开了。' }))
  const saved = must(k.command('manuscript.save', { chapterId: chapter.chapterId, expectedHash: chapter.contentHash, text: '铁门开了。' }))
  const notes = { annotations: [{ id: 'secret', body: '作者批注' }], outlineItems: [], units: [],
    sceneAnchors: [{ id: 'market', unitId: 'scene1', plannedCharacterIds: ['ether'] }] }
  const noted = must(k.command('manuscript.save', { chapterId: chapter.chapterId, expectedHash: saved.contentHash,
    keepText: true, expectedNotesHash: null, notes }))
  assert.ok(saved.receiptId)
  must(k.command('runtime.appendReview', { chapterId: chapter.chapterId, contentHash: saved.contentHash, payload: { runtime: 'MCP', findings: [] } }))
  must(k.command('runtime.saveSession', { id: 'one-session', expectedHash: null, payload: { messages: ['继续'] } }))
  const decision = { id: 'review:edit', bookId: manifest.projectId, changes: [{ kind: 'chapter', targetId: chapter.chapterId, status: 'discarded' }] }
  const receipt = must(k.command('assistant.commit', { id: decision.id, payload: decision, expectedHash: null }))
  must(k.command('runtime.saveSession', { id: 'assistant-draft', expectedHash: null, payload: { draft: '未发送' } }))
  fails(k.command('runtime.appendReview', { chapterId: chapter.chapterId, contentHash: saved.contentHash,
    payload: { runtime: 'fake', findings: [{ category: '时序', judgement: 'issue', message: '无效引文', sourceRefs: [{ quote: '不存在' }] }] }
  }), 'ERR_REVIEW_EVIDENCE_REQUIRED')
  const memory = must(k.command('runtime.saveMemory', memorySnapshot()))
  const indexed = indexContents(f.root)
  const search = must(k.query('object.query', { q: '器' }))
  const snapshots = must(k.query('runtime.listSnapshots', { chapterId: chapter.chapterId }))
  assert.equal(snapshots[0].text, '门开了。')
  k.close()
  rmSync(join(f.root, '.pinax/index.db'))
  const next = f.open()
  must(next.command('index.rebuild'))
  assert.deepEqual(indexContents(f.root), indexed)
  assert.equal(must(next.query('manuscript.read', { chapterId: chapter.chapterId, includeNotes: true })).notesHash, noted.notesHash)
  assert.equal(must(next.query('object.get', { id: 'ether' })).narrativeRefs[0].sourceId, chapter.chapterId + ':market')
  assert.equal(must(next.query('runtime.readMemory')).contentHash, memory.contentHash)
  assert.deepEqual(must(next.query('runtime.memoryHistory')), memorySnapshot().items[0]._historyPending)
  assert.deepEqual(must(next.query('object.query', { q: '器' })), search)
  assert.deepEqual(must(next.query('runtime.listSnapshots', { chapterId: chapter.chapterId })), snapshots)
  assert.deepEqual(must(next.query('runtime.readSession', { id: 'one-session' })), { messages: ['继续'] })
  assert.equal(must(next.query('runtime.listReviews', { chapterId: chapter.chapterId })).length, 1)
  assert.deepEqual(must(next.query('runtime.readEditReceipt', { id: decision.id })), { contentHash: receipt.contentHash, payload: decision })
  assert.equal(must(next.query('runtime.readSession', { id: 'assistant-draft' })).draft, '未发送')
}))
test(14, 'mtime 变化仅重读修改文件', () => {
  const reads = []
  return fixture('mtime', f => {
    f.put(richObject); f.put(object())
    const k = f.open()
    must(k.query('project.open'))
    reads.length = 0
    f.put(object('ether', { title: '更名以太' }))
    const time = new Date(Date.now() + 2000)
    utimesSync(join(f.root, 'objects/ether.md'), time, time)
    assert.equal(must(k.query('object.get', { id: 'ether' })).title, '更名以太')
    assert.deepEqual(reads, [join(f.root, 'objects/ether.md')])
    assert.equal(must(k.query('object.query', { q: '更名以' })).length, 1)
    assert.equal(reads.length, 1)
    const created = must(k.command('manuscript.create', { title: '新章', text: '雾港。 A boat.' }))
    const metadata = instance => must(instance.query('manuscript.list', { metadata: true })).data.chapters[0]
    assert.equal(metadata(k).wordCount, 4)
    k.close()
    const old = new Database(join(f.root, '.pinax/index.db'))
    try { old.exec('ALTER TABLE project_files DROP COLUMN word_count; DELETE FROM schema_migrations WHERE version>=2; PRAGMA user_version=1') }
    finally { old.close() }
    reads.length = 0
    const upgraded = f.open()
    assert.equal(metadata(upgraded).wordCount, 4)
    assert.deepEqual(reads, [join(f.root, created.relativePath)])
    reads.length = 0
    f.write(created.relativePath, '雾港，清晨。 两只船。')
    assert.equal(metadata(upgraded).wordCount, 7)
    assert.equal(metadata(upgraded).wordCount, 7)
    assert.deepEqual(reads, [join(f.root, created.relativePath)])
  }, { indexRead: path => { reads.push(path); return readFileSync(path) } })
})
test(15, '对象、正文及多实例并发写入保护', () => fixture('concurrent', async f => {
  f.put(object())
  const k = f.open()
  const other = openDataKernel(f.root, { userRoot: f.userRoot })
  try {
    const memory = must(other.command('runtime.saveMemory', memorySnapshot()))
    fails(k.command('runtime.saveMemory', memorySnapshot('旧窗口')), 'CONFLICT')
    fails(k.command('runtime.saveMemory', { ...memorySnapshot('重复的历史标识'), expectedHash: memory.contentHash }), 'CONFLICT')
    assert.equal(must(k.query('runtime.readMemory')).items[0].content, '港口夜间关门。')
    assert.equal(must(k.query('runtime.memoryHistory')).length, 1)
    const { contentHash } = must(k.query('object.get', { id: 'ether' }))
    must(other.command('object.upsert', { object: object('ether', { title: '新名字' }), expectedHash: contentHash }))
    fails(k.command('object.upsert', { object: object('ether'), expectedHash: contentHash }), 'CONFLICT')
    const c = must(k.command('manuscript.create', { title: '第一章', text: '原文。' }))
    const current = '外部编辑。'
    f.write(c.relativePath, current)
    fails(k.command('manuscript.save', { chapterId: c.chapterId, text: '不能覆盖。', expectedHash: c.contentHash }), 'CONFLICT')
    assert.equal(readFileSync(join(f.root, c.relativePath), 'utf8'), current)
    assert.equal(must(k.query('object.get', { id: 'ether' })).title, '新名字')
    const draft = must(k.command('manuscript.create', { chapterId: 'draft', title: '草稿', text: '第一行。\r\n第二行。\n' }))
    const version = { chapterId: 'draft', expectedHash: draft.contentHash, expectedNotesHash: null, expectedTitle: '草稿' }
    const details = { annotations: [{ id: 'note', body: '后加的批注' }], outlineItems: [], units: [], sceneAnchors: [] }
    const withNotes = must(k.command('manuscript.save', { ...version, keepText: true, notes: details }))
    assert.equal(withNotes.contentHash, draft.contentHash)
    fails(other.command('manuscript.save', { ...version, text: '覆盖', notes: details }), 'CONFLICT')
    fails(other.command('manuscript.delete', version), 'CONFLICT')
    fails(other.command('manuscript.delete', { ...version, expectedNotesHash: undefined }), 'CONFLICT')
    assert.equal(must(k.query('manuscript.read', { chapterId: 'draft' })).text, '第一行。\r\n第二行。\n')
    fails(k.command('manuscript.save', { ...version, expectedNotesHash: withNotes.notesHash, keepText: true,
      notes: { ...details, annotations: [...details.annotations, ...details.annotations] } }), 'INVALID_CHAPTER_NOTES')
    must(k.command('manuscript.delete', { ...version, expectedNotesHash: withNotes.notesHash }))
    assert.ok(!existsSync(join(f.root, 'narrative/chapters/draft.json')))
    const damaged = must(k.command('manuscript.create', { chapterId: 'broken-notes', title: '坏批注', text: '本章' }))
    f.write('narrative/chapters/broken-notes.json', '{')
    const brokenNotes = must(k.query('manuscript.read', { chapterId: damaged.chapterId, includeNotes: true }))
    assert.equal(brokenNotes.notesError.code, 'INVALID_JSON')
    assert.equal(brokenNotes.text, '本章')
    must(k.command('manuscript.save', { chapterId: damaged.chapterId, expectedHash: damaged.contentHash, text: '正文照常保存' }))
    assert.equal(readFileSync(join(f.root, 'narrative/chapters/broken-notes.json'), 'utf8'), '{')
    const runtime = new Database(join(f.root, '.pinax/runtime.db'))
    const recoverable = { relativePath: c.relativePath, expectedHash: fileHash(current), text: '恢复提交。' }
    const id = 'interrupted-save'
    try {
      // Model a crash after rename but before the receipt was finalized.
      runtime.prepare('INSERT INTO command_receipts VALUES (?, ?, ?, ?, ?, ?)').run(
        id, 'manuscript.save', 'pending',
        JSON.stringify([{ ...recoverable, resultingHash: fileHash(recoverable.text) }]),
        JSON.stringify({ chapterId: c.chapterId, contentHash: fileHash(recoverable.text) }), timestamp)
      f.write(c.relativePath, recoverable.text)
    } finally { runtime.close() }
    const reopened = f.open()
    assert.equal(must(reopened.query('runtime.readReceipt', { id })).state, 'committed')
    assert.equal(must(reopened.query('manuscript.read', { chapterId: c.chapterId })).text, recoverable.text)
    const order = must(reopened.query('manuscript.list'))
    const extra = { chapterId: 'after-crash', title: '第二章', relativePath: 'manuscript/after-crash.md' }
    const ordered = JSON.stringify({ ...order.data, chapters: [...order.data.chapters, extra] })
    const createPlan = [
      { relativePath: extra.relativePath, expectedHash: null, text: '第二章恢复。' },
      { relativePath: 'manuscript/order.json', expectedHash: order.contentHash, text: ordered }
    ].map(change => ({ ...change, resultingHash: fileHash(change.text) }))
    const journal = new Database(join(f.root, '.pinax/runtime.db'))
    try {
      journal.prepare('INSERT INTO command_receipts VALUES (?, ?, ?, ?, ?, ?)').run(
        'interrupted-create', 'manuscript.create', 'pending', JSON.stringify(createPlan), JSON.stringify(extra), timestamp)
      f.write(extra.relativePath, createPlan[0].text)
    } finally { journal.close() }
    const restarted = f.open()
    assert.equal(must(restarted.query('runtime.readReceipt', { id: 'interrupted-create' })).state, 'committed')
    assert.equal(must(restarted.query('manuscript.read', { chapterId: extra.chapterId })).text, createPlan[0].text)
    const baseline = must(restarted.query('object.get', { id: 'ether' })).contentHash
    const execute = promisify(execFile)
    const change = title => execute(process.execPath, ['--input-type=module', '-e', `
      import { openDataKernel } from './server/services/dataKernel/dataKernel.mjs'
      const [root, input] = process.argv.slice(1)
      const kernel = openDataKernel(root)
      try { process.stdout.write(JSON.stringify(kernel.command('object.upsert', JSON.parse(input)))) }
      finally { kernel.close() }
    `, f.root, JSON.stringify({ object: object('ether', { title }), expectedHash: baseline })])
    const concurrent = (await Promise.all([change('写入甲'), change('写入乙')])).map(({ stdout }) => JSON.parse(stdout))
    assert.equal(concurrent.filter(row => row.ok).length, 1)
    fails(concurrent.find(row => !row.ok), 'CONFLICT')
    const winner = must(restarted.query('object.get', { id: 'ether' }))
    assert.equal(winner.contentHash, concurrent.find(row => row.ok).value.contentHash)
    const session = { id: 'session', payload: { messages: ['第一轮'] }, expectedHash: null }
    const sessionVersion = must(restarted.command('runtime.saveSession', session))
    fails(other.command('runtime.saveSession', session), 'CONFLICT')
    must(other.command('runtime.saveSession', { ...session, expectedHash: sessionVersion.contentHash, payload: { messages: ['第二轮'] } }))
    fails(restarted.command('runtime.saveSession', { ...session, expectedHash: sessionVersion.contentHash }), 'CONFLICT')
    const batch = {
      id: 'ask-one:edit', expectedHash: null,
      chapters: [c, extra].map((chapter, i) => ({ action: 'save', chapterId: chapter.chapterId,
        title: '修订' + i, expectedTitle: chapter.title, text: '定稿' + i, expectedHash: fileHash(i ? '过期第二章' : recoverable.text) }))
    }
    batch.payload = { id: batch.id, bookId: manifest.projectId, changes: batch.chapters.map(({ chapterId }) => ({
      kind: 'chapter', targetId: chapterId, status: 'adopted' })) }
    const receiptQuery = () => must(other.query('runtime.readEditReceipt', { id: batch.id }))
    fails(restarted.command('assistant.commit', batch), 'CONFLICT')
    assert.equal(receiptQuery().payload, null)
    assert.equal(readFileSync(join(f.root, c.relativePath), 'utf8'), recoverable.text)
    batch.chapters[1].expectedHash = fileHash(createPlan[0].text)
    const receipt = must(restarted.command('assistant.commit', batch))
    assert.deepEqual(receiptQuery(), { contentHash: receipt.contentHash, payload: batch.payload })
    for (const [i, row] of batch.chapters.entries()) {
      const chapter = must(other.query('manuscript.read', row))
      assert.equal(chapter.text, row.text)
      assert.equal(chapter.title, row.title)
      assert.equal(must(other.query('runtime.listSnapshots', row))[0].text, i ? createPlan[0].text : recoverable.text)
    }
    fails(other.command('assistant.commit', { ...batch, chapters: [] }), 'CONFLICT')
    const interrupted = { ...batch.payload, status: 'completed' }
    const storage = new Database(join(f.root, '.pinax/runtime.db'))
    try {
      storage.prepare('INSERT INTO command_receipts VALUES (?, ?, ?, ?, ?, ?)').run('batch-resume',
        'assistant.commit', 'pending', '[]', '{}', timestamp)
      storage.prepare('INSERT INTO assistant_edit_intents VALUES (?, ?, ?)').run('batch-resume', batch.id, JSON.stringify(interrupted))
    } finally { storage.close() }
    f.open()
    assert.equal(receiptQuery().payload.status, 'completed')


  } finally { other.close() }
}))
test(16, '拒绝路径穿越和根外符号链接', () => fixture('path', f => {
  const k = f.open()
  fails(k.query('object.get', { id: '../outside.md' }), 'PATH_ESCAPE_DENIED')
  fails(k.command('object.upsert', { object: object('../outside.md') }), 'PATH_ESCAPE_DENIED')
  const outside = join(scratch, 'outside.md')
  writeFileSync(outside, 'outside secret')
  symlinkSync(outside, join(f.root, 'manuscript/link.md'), 'file')
  f.write('manuscript/order.json', { volumes: [], chapters: [{ chapterId: 'link', title: 'link', relativePath: 'manuscript/link.md' }] })
  fails(k.query('manuscript.read', { chapterId: 'link' }), 'PATH_ESCAPE_DENIED')
  fails(k.command('manuscript.save', { chapterId: 'link', expectedHash: fileHash('outside secret'), text: 'no' }), 'PATH_ESCAPE_DENIED')
  assert.equal(readFileSync(outside, 'utf8'), 'outside secret')
  const binary = { mimeType: 'image/png', bytes: Uint8Array.from([0, 255, 7]), expectedHash: null }
  fails(k.command('asset.putBinary', { ...binary, id: '../foo' }), 'INVALID_INPUT')
  fails(k.command('asset.save', { kind: 'media', items: [{ id: 'a', projectId: 'other' }], expectedHash: null }), 'PROJECT_CHANGED')
  const a = must(k.command('asset.putBinary', { ...binary, id: 'a' }))
  const b = must(k.command('asset.putBinary', { ...binary, id: 'b' }))
  const folder = join(f.root, 'assets/images')
  assert.deepEqual(readdirSync(folder), [fileHash(binary.bytes)])
  fails(k.command('asset.deleteBinary', { id: 'a', expectedHash: null }), 'CONFLICT')
  must(k.command('asset.deleteBinary', { id: 'a', expectedHash: a.contentHash }))
  must(k.command('index.rebuild'))
  const reopened = f.open()
  assert.deepEqual(must(reopened.query('asset.listBinary')), ['b'])
  assert.equal(must(reopened.query('asset.readBinary', { id: 'b' })).base64, Buffer.from(binary.bytes).toString('base64'))
  must(reopened.command('asset.deleteBinary', { id: 'b', expectedHash: b.contentHash }))
  assert.deepEqual(readdirSync(folder), [])
  f.write('assets/binaries.json', [{ id: 'a', mimeType: 'image/jpeg', byteLength: 0, sha256: '../outside.md' }])
  fails(reopened.query('asset.readBinary', { id: 'a' }), 'INVALID_INPUT')
  f.write('assets/media.json', '{broken')
  fails(reopened.command('asset.save', { kind: 'media', items: [], expectedHash: fileHash('{broken') }), 'INVALID_JSON')
}))
test(17, '中文 trigram、短词及外文别名', () => fixture('search', f => {
  f.put(object('book', { title: '《铅青册子》', aliases: ['Lead-Blue Notebook'] }))
  const k = f.open()
  for (const q of ['铅青册', '铅青', 'Lead-Blue']) assert.deepEqual(must(k.query('object.query', { q })).map(row => row.id), ['book'])
  assert.deepEqual(must(k.query('object.query', { q: '%' })), [])
}))
test(18, '叙事流反链派生，伏笔不落对象目录', () => fixture('refs', f => {
  f.put(object())
  const k = f.open()
  const before = must(k.query('narrative.read', { kind: 'ledger' }))
  const data = { foreshadow: [{ id: 'f1', objectId: 'ether' }], facts: [] }
  const save = (data, expectedHash = before.contentHash) => k.command('narrative.save', { kind: 'ledger', expectedHash, data })
  fails(save({ ...data, foreshadow: [{ id: 'f', content: '未确认', status: 'unknown' }] }), 'INVALID_NARRATIVE_SCHEMA')
  fails(save({ ...data, chapterCards: [{ chapterId: 'one', handoff: ['仅一项'] }] }), 'INVALID_NARRATIVE_SCHEMA')
  fails(save({ ...data, chapterCards: [{ chapterId: 'one', handoff: ['守门', '关灯', '等船'] }] }), 'INVALID_NARRATIVE_SCHEMA')
  fails(save({ ...data, chapterCards: [{ chapterId: 'one', summary: '章节' }, { chapterId: 'one', summary: '重复' }] }), 'INVALID_NARRATIVE_SCHEMA')
  const first = must(save(data))
  const oldRefs = must(k.query('object.get', { id: 'ether' })).narrativeRefs
  k.close()
  const db = new Database(join(f.root, '.pinax/index.db'))
  try {
    const ddl = db.prepare("SELECT sql FROM sqlite_schema WHERE name='narrative_refs'").get().sql.replace("'chapter-card', ", '')
    db.exec('ALTER TABLE narrative_refs RENAME TO v3; ' + ddl + '; INSERT INTO narrative_refs SELECT * FROM v3; DROP TABLE v3; DELETE FROM schema_migrations WHERE version=3; PRAGMA user_version=2')
  } finally { db.close() }
  const upgraded = f.open()
  assert.deepEqual(must(upgraded.query('object.get', { id: 'ether' })).narrativeRefs, oldRefs)
  const chapter = must(upgraded.command('manuscript.create', { title: '第一章', text: '港口已封。' }))
  const chapterCards = [{ chapterId: chapter.chapterId, handoff: ['守门', '关灯', '等船'], handoffRevision: chapter.contentHash }]
  const saved = must(upgraded.command('narrative.save', { kind: 'ledger', expectedHash: first.contentHash, data: { ...data, chapterCards } }))
  assert.equal(saved.indexUpdated, true)
  assert.deepEqual(must(upgraded.query('narrative.read', { kind: 'ledger' })).data.chapterCards, chapterCards)
  assert.deepEqual(must(upgraded.query('object.get', { id: 'ether' })).narrativeRefs, [
    { sourceKind: 'foreshadow', sourceId: 'f1', targetKind: 'object', targetId: 'ether' }
  ])
  assert.deepEqual(must(upgraded.query('object.query')).map(row => row.id), ['ether'])
}))
test(19, '客观事实、传闻、待定和泄底边界', () => fixture('review', f => {
  f.put(richObject)
  f.put(object('rumor', { status: 'provisional', canonical_facts: '尚未成立' }))
  f.put(object('old', { status: 'deprecated', canonical_facts: '废弃规则' }))
  const d = must(f.open().query('review.context'))
  assert.deepEqual(d.hardFacts.map(row => row.text), ['以太机需冷却。\n'])
  assert.deepEqual(d.provisional.map(row => row.text), ['尚未成立'])
  assert.deepEqual(d.perspectives.map(row => row.id), ['ether-engine'])
  assert.deepEqual(d.openQuestions.map(row => row.text), ['谁造的是原型？'])
  assert.deepEqual(d.spoilers.map(row => row.text), ['第二卷才揭露。\n'])
  assert.ok(!JSON.stringify(d).includes('废弃规则'))
  f.put(object('ether', { title: '源质', canonical_facts: '公开依据', relations: [{ type: 'powered_by', target: 'another' }] }))
  f.put(object('another', { title: '第二跳' }))
  f.put(object('public', { title: '公开反向', relations: [{ type: 'uses', target: 'ether-engine' }] }))
  for (const [id, extras] of [['hidden', { covert: true }], ['unclear', { confidence: 'rumored' }], ['argued', { confidence: 'disputed' }]]) {
    f.put(object(id, { title: '秘密端点', relations: [{ type: 'uses', target: 'ether-engine', ...extras }] }))
  }
  f.write('narrative/outline.json', { nodes: [{ id: 'out', title: '以太机结局', intent: '仅为构思' }] })
  const settings = (query, review = true) => must(f.kernel.query('assistant.findSettings', { query, review }))
  for (const term of ['Ether engine', '以太', '需冷却']) {
    const results = settings(term)
    assert.deepEqual(results.map(row => row.id), ['ether-engine', 'ether', 'public'])
    assert.ok(!/秘密端点|第二跳|故障|第二卷|原型|仅为构思|争议/.test(JSON.stringify(results)))
  }
  for (const term of ['第二卷', '不会故障', '尚未成立', '废弃规则']) assert.deepEqual(settings(term), [])
  assert.equal(settings('以太机', false).at(-1).kind, 'outline')
  fails(f.kernel.query('assistant.findSettings', { query: '' }), 'INVALID_INPUT')
}))

test(20, '隔离浏览器经真内核保存，localStorage 无作品数据', () => fixture('browser', async f => {
  const k = f.open()
  f.write('manuscript/order.json', { volumes: [], chapters: [] })
  const api = createKernelRouter({ root: f.root, userRoot: f.userRoot })
  const publicApi = createKernelRouter({ root: f.root, publicDeployment: true })
  const app = express()
  app.use(express.json())
  app.get('/', (_req, res) => res.send('<title>Pinax Data Kernel Conformance</title>'))
  app.use('/api/kernel', api.router)
  app.use('/public', publicApi.router)
  const server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch()
    const page = await browser.newPage()
    const url = 'http://127.0.0.1:' + server.address().port
    await page.goto(url)
    const result = await page.evaluate(async ({ item, projectId }) => {
      async function call(method, operation, input) {
        const payload = await (await fetch('/api/kernel/' + method, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation, projectId, input }) })).json()
        if (!payload.ok) throw new Error(JSON.stringify(payload.error))
        return payload.value
      }
      localStorage.setItem('pinax-theme', 'dark')
      const c = await call('command', 'manuscript.create', { title: '起点', text: '开门。' })
      await call('command', 'manuscript.save', { chapterId: c.chapterId, expectedHash: c.contentHash, text: '他开门。' })
      await call('command', 'object.upsert', { object: item })
      await call('command', 'narrative.save', { kind: 'outline', expectedHash: null, data: { nodes: [{ id: 'outline1', objectId: item.id }] } })
      await call('command', 'author.savePreferences', { text: '对白克制。', expectedHash: null })
      const read = await call('query', 'manuscript.read', { chapterId: c.chapterId })
      return { keys: Object.keys(localStorage), read }
    }, { item: object(), projectId: manifest.projectId })
    assert.deepEqual(result.keys, ['pinax-theme'])
    assert.equal(result.read.text, '他开门。')
    assert.equal(readFileSync(join(f.userRoot, 'author/preferences.md'), 'utf8'), '对白克制。')
    assert.equal(must(k.query('narrative.read', { kind: 'outline' })).data.nodes[0].objectId, 'ether')
    await verifyTransports(f, url, result.read)
  } finally {
    await browser?.close()
    api.close()
    publicApi.close()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}))

async function verifyTransports(f, url, chapter) {
  const { DESKTOP_CHANNELS } = channelsModule
  const handlers = new Map()
  const kernelHost = createKernelProjectHost({ userRoot: f.userRoot })
  const frame = { url }
  const window = { webContents: { mainFrame: frame }, isDestroyed: () => false }
  let selection = f.root
  registerProjectHandlers({
    ipcMain: { on: (channel, handler) => handlers.set(channel, handler), handle: (channel, handler) => handlers.set(channel, handler) },
    getWindow: () => window, isTrustedUrl: candidate => candidate === url,
    dialog: { showOpenDialog: async () => ({ filePaths: [selection] }) },
    repository: { close: async () => false, getActive: async () => null }, kernelHost, userRoot: f.userRoot
  })
  const ipc = (channel, input) => handlers.get(channel)({ senderFrame: frame }, input)
  const read = { operation: 'manuscript.read', projectId: manifest.projectId, input: { chapterId: chapter.chapterId } }
  const save = { operation: 'manuscript.save', projectId: manifest.projectId,
    input: { chapterId: chapter.chapterId, expectedHash: chapter.contentHash, text: '他关门。' } }
  const request = (path, data, headers = {}) => fetch(url + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data)
  })
  const editor = input => {
    const event = { senderFrame: frame }
    handlers.get(DESKTOP_CHANNELS.PROJECT_MANUSCRIPT)(event, { bookId: manifest.projectId, ...input })
    return event.returnValue
  }
  try {
    fails(await ipc(DESKTOP_CHANNELS.KERNEL_QUERY, read), 'PROJECT_CLOSED')
    fails(await handlers.get(DESKTOP_CHANNELS.KERNEL_OPEN)({ senderFrame: { url } }), 'DESKTOP_INVALID_INPUT')
    assert.equal(must(await ipc(DESKTOP_CHANNELS.KERNEL_OPEN)).project.projectId, manifest.projectId)
    assert.equal(must(await ipc(DESKTOP_CHANNELS.KERNEL_QUERY, read)).text, chapter.text)
    fails(await ipc(DESKTOP_CHANNELS.KERNEL_COMMAND, { ...save, projectId: 'another-project' }), 'PROJECT_CHANGED')
    must(await ipc(DESKTOP_CHANNELS.KERNEL_COMMAND, save))
    assert.equal((await request('/api/kernel/command', save)).status, 409)
    assert.equal(must(await (await request('/api/kernel/query', read)).json()).text, '他关门。')
    assert.equal((await request('/public/query', read)).status, 403)
    assert.equal((await request('/api/kernel/command', save, { origin: 'https://example.org' })).status, 403)
    assert.equal((await request('/api/kernel/command', save, { 'x-forwarded-for': '127.0.0.1' })).status, 403)

    selection = join(scratch, 'legacy-layout')
    mkdirSync(join(selection, '.pinax'), { recursive: true })
    writeFileSync(join(selection, '.pinax/project.json'), JSON.stringify({ ...manifest, spec: 'pinax-project@1' }))
    fails(await ipc(DESKTOP_CHANNELS.KERNEL_OPEN), 'PROJECT_LAYOUT_UNSUPPORTED')
    assert.equal(must(await ipc(DESKTOP_CHANNELS.KERNEL_QUERY, read)).text, '他关门。')
    await assert.rejects(readProjectManifest(f.root), { code: 'DESKTOP_INTEGRITY_FAILED' })
    assert.equal(readFileSync(join(f.root, chapter.relativePath), 'utf8'), '他关门。')
    assert.equal(must(await ipc(DESKTOP_CHANNELS.PROJECT_OPEN, { directory: f.root, mode: 'read-write' })).storage, 'data-kernel')
    assert.equal(must(editor({ action: 'catalog' }))[0].chapters[0].id, chapter.chapterId)
    const bound = must(editor({ action: 'read', chapterId: chapter.chapterId }))
    const renamed = must(editor({ action: 'write', chapterId: chapter.chapterId, contentHash: bound.contentHash,
      expectedTitle: bound.title, title: '终点', text: '他关门。' }))
    fails(editor({ action: 'write', chapterId: chapter.chapterId, contentHash: renamed.contentHash,
      expectedTitle: bound.title, title: '旧标题写入', text: '不能覆盖。' }), 'CONFLICT')
    assert.equal(must(editor({ action: 'catalog' }))[0].chapters[0].title, '终点')
    const created = must(editor({ action: 'create', chapterId: 'desktop-new', title: '新章', text: '新的正文。' }))
    must(editor({ action: 'draft.save', chapterId: 'desktop-new', id: 'draft', payload: { markdown: '未保存的草稿。' } }))
    assert.equal(must(editor({ action: 'draft.list', chapterId: 'desktop-new' }))[0].markdown, '未保存的草稿。')
    must(editor({ action: 'draft.clear', chapterId: 'desktop-new', id: 'draft' }))
    assert.deepEqual(must(editor({ action: 'draft.list', chapterId: 'desktop-new' })), [])
    const captured = must(editor({ action: 'snapshot.capture', chapterId: 'desktop-new', label: '手稿' })).rows[0]
    assert.equal(must(editor({ action: 'snapshot.list', chapterId: 'desktop-new' })).rows[0].label, '手稿')
    assert.equal(must(editor({ action: 'snapshot.delete', chapterId: 'desktop-new', id: captured.id })).deleted, true)
    must(editor({ action: 'delete', chapterId: 'desktop-new', contentHash: created.contentHash, expectedTitle: created.title }))
    assert.equal(must(editor({ action: 'read', chapterId: 'desktop-new' })), null)
    assert.equal(must(f.kernel.query('runtime.listSnapshots', { chapterId: 'desktop-new' }))[0].text, '新的正文。')
    must(await ipc(DESKTOP_CHANNELS.KERNEL_CLOSE))
    fails(await ipc(DESKTOP_CHANNELS.KERNEL_QUERY, read), 'PROJECT_CLOSED')
    f.write('manuscript/order.json', '{broken')
    selection = f.root
    const health = must(await ipc(DESKTOP_CHANNELS.KERNEL_OPEN))
    assert.equal(health.parseErrors.find(row => row.relativePath === 'manuscript/order.json')?.code, 'INVALID_JSON')
    assert.equal(must(await ipc(DESKTOP_CHANNELS.KERNEL_QUERY, { operation: 'object.query' })).length, 1)
    await verifyDesktopLifecycle(ipc, DESKTOP_CHANNELS, f.userRoot)
    await verifyShelfRestart(DESKTOP_CHANNELS)

  } finally {
    kernelHost.close()
  }
}

async function verifyShelfRestart(channels) {
  const userRoot = join(scratch, 'reader-home')
  const legacy = mkdtempSync(join(scratch, 'registered-legacy-'))
  const folder = mkdtempSync(join(scratch, 'registered-native-'))
  const setup = createProjectService()
  try { await setup.create({ directory: legacy, name: '旧格式试读' }) }
  finally { await setup.close() }

  async function runSession(visit) {
    const kernelHost = createKernelProjectHost({ userRoot })
    const repository = createProjectService()
    const frame = { url: 'app://desktop' }
    const handlers = new Map()
    registerProjectHandlers({
      ipcMain: { on: () => {}, handle: (name, handler) => handlers.set(name, handler) },
      getWindow: () => ({ webContents: { mainFrame: frame } }), isTrustedUrl: url => url === frame.url,
      repository, kernelHost, userRoot
    })
    try {
      fails(await handlers.get(channels.PROJECT_LIST_RECENT)({ senderFrame: { ...frame } }), 'DESKTOP_INVALID_INPUT')
      await visit(async (name, input) => must(await handlers.get(name)({ senderFrame: frame }, input)))
    } finally {
      kernelHost.close()
      await repository.close()
    }
  }
  await runSession(async call => {
    assert.equal((await call(channels.PROJECT_OPEN, { directory: legacy, mode: 'read-only' })).storage, 'desktop')
    await call(channels.PROJECT_CREATE, { directory: folder, name: '雨后' })
  })
  await runSession(async call => {
    const { projects } = await call(channels.PROJECT_LIST_RECENT)
    assert.deepEqual(projects.map(row => row.name), ['雨后', '旧格式试读'])
    assert.equal((await call(channels.PROJECT_REOPEN, { key: projects[1].key })).mode, 'read-only')
    assert.equal((await call(channels.PROJECT_REOPEN, { key: projects[0].key })).directory, folder)
    assert.equal((await call(channels.PROJECT_LIST_TEXT, { kind: 'manuscript' }))[0].title, '第一章')
  })
}

async function verifyDesktopLifecycle(ipc, channels, userRoot) {
  const directory = mkdtempSync(join(scratch, 'empty-project-'))
  const destinationDirectory = mkdtempSync(join(scratch, 'backups-'))
  const imported = mkdtempSync(join(scratch, 'import-'))
  const seed = { directory: imported, name: '来信', initial: { manuscriptLanguage: 'zh-CN',
    chapters: [{ title: '起风', text: '风起。\r\n\r\n船开。' }, { title: '渡口', text: '到了。' }],
    documents: [{ name: '设定.txt', bytes: new Uint8Array([65, 66]) }] } }
  fails(await ipc(channels.PROJECT_CREATE, { ...seed, initial: { chapters: [...seed.initial.chapters, { title: '' }] } }), 'DESKTOP_INVALID_INPUT')
  assert.deepEqual(readdirSync(imported), [])
  must(await ipc(channels.PROJECT_CREATE, seed))
  assert.equal(readFileSync(join(imported, 'documents/1-设定.txt'), 'utf8'), 'AB')
  assert.deepEqual(must(await ipc(channels.PROJECT_LIST_TEXT, { kind: 'manuscript' })).map(({ title, text }) => ({ title, text })), seed.initial.chapters)
  const project = must(await ipc(channels.PROJECT_CREATE, { directory, name: '晨雾' }))
  assert.equal(project.storage, 'data-kernel')
  assert.equal(existsSync(join(directory, '.pinax/project.sqlite')), false)
  const { projectId } = project
  const query = (operation, input) => ipc(channels.KERNEL_QUERY, { projectId, operation, input })
  const command = (operation, input) => ipc(channels.KERNEL_COMMAND, { projectId, operation, input })
  const backup = () => ipc(channels.PROJECT_CREATE_BACKUP, { destinationDirectory })
  const [row] = must(await ipc(channels.PROJECT_LIST_TEXT, { kind: 'manuscript', view: 'summary' }))
  const { itemId, relativePath, contentHash: expectedHash } = row
  assert.ok(itemId)
  assert.equal(row.title, '第一章')
  const edit = { itemId, relativePath, expectedHash, text: '这是第一章。' }
  fails(await ipc(channels.PROJECT_WRITE_TEXT, { ...edit, expectedHash: undefined, expectedRevision: 0 }), 'DESKTOP_INVALID_INPUT')
  fails(await ipc(channels.PROJECT_WRITE_TEXT, { ...edit, relativePath: 'manuscript/another.md' }), 'DESKTOP_STALE_REVISION')
  must(await ipc(channels.PROJECT_WRITE_TEXT, edit))
  fails(await ipc(channels.PROJECT_WRITE_TEXT, edit), 'DESKTOP_STALE_REVISION')
  fails(await ipc(channels.PROJECT_CREATE, { directory, name: '不能覆盖' }), 'DESKTOP_INVALID_INPUT')
  assert.equal(must(await ipc(channels.PROJECT_READ_TEXT, { itemId })).text, edit.text)
  const health = must(await query('project.health'))
  must(await command('project.update', { manifest: { fields: { name: '船过晨雾' }, expectedHash: health.contentHash } }))
  assert.equal(must(await ipc(channels.PROJECT_GET_ACTIVE)).name, '船过晨雾')
  must(await command('runtime.saveSession', { id: 'history', expectedHash: null, payload: { text: '前文' } }))
  assert.equal(must(await ipc(channels.PROJECT_CHECK_INTEGRITY)).sqlite.integrityCheck, 'ok')
  fails(await ipc(channels.PROJECT_CREATE_BACKUP, { destinationDirectory: directory }), 'DESKTOP_PATH_OUTSIDE_PROJECT')
  mkdirSync(join(directory, 'assets'))
  writeFileSync(join(directory, 'assets/asset.bin'), Buffer.from([0, 255, 45]))
  symlinkSync(join(directory, 'assets/asset.bin'), join(directory, 'assets/link'))
  fails(await backup(), 'DESKTOP_PATH_OUTSIDE_PROJECT')
  rmSync(join(directory, 'assets/link'))
  const writer = new Database(join(directory, '.pinax/runtime.db'))
  try {
    writer.prepare("INSERT INTO command_receipts VALUES ('busy', 'test', 'pending', '[]', '{}', 'today')").run()
    fails(await backup(), 'DESKTOP_INTEGRITY_FAILED')
    writer.prepare("DELETE FROM command_receipts WHERE id='busy'").run()
  } finally { writer.close() }
  assert.deepEqual(readdirSync(destinationDirectory), [])
  const { path, manifest: copy } = must(await backup())
  assert.equal(copy.projectName, '船过晨雾')
  assert.deepEqual(readdirSync(join(path, '.pinax')).sort(), ['project.json', 'runtime.db'])
  for (const row of copy.files) assert.equal(row.sha256, fileHash(readFileSync(join(path, row.relativePath))))
  assert.deepEqual(readFileSync(join(path, 'assets/asset.bin')), Buffer.from([0, 255, 45]))
  assert.equal(must(await ipc(channels.PROJECT_OPEN, { directory: path, mode: 'read-write' })).projectId, projectId)
  assert.equal(must(await query('runtime.readSession', { id: 'history' })).text, '前文')
  assert.equal(must(await ipc(channels.PROJECT_LIST_TEXT, { kind: 'manuscript' }))[0].text, edit.text)
  assert.equal(must(await query('runtime.listSnapshots', { chapterId: itemId }))[0].text, '')
  rmSync(join(path, relativePath))
  assert.equal(must(await ipc(channels.PROJECT_CHECK_INTEGRITY)).missingItemFiles[0].itemId, itemId)
  assert.equal(readFileSync(join(directory, relativePath), 'utf8'), edit.text)

  const list = async () => must(await ipc(channels.PROJECT_LIST_RECENT))
  const registry = join(userRoot, 'projects.json')
  const first = await list()
  const original = first.projects.find(entry => entry.directory === directory)
  const savedCopy = first.projects.find(entry => entry.directory === path)
  assert.equal(first.projects.filter(entry => entry.projectId === projectId).length, 2)
  assert.equal(original.name, '船过晨雾')
  assert.notEqual(original.key, savedCopy.key)
  assert.equal(savedCopy.active, true)
  assert.equal(readFileSync(registry, 'utf8').includes(edit.text), false)
  fails(await ipc(channels.PROJECT_FORGET, { key: savedCopy.key, expectedHash: first.contentHash }), 'DESKTOP_INVALID_INPUT')
  must(await ipc(channels.PROJECT_CLOSE))
  assert.equal(must(await ipc(channels.PROJECT_REOPEN, { key: original.key })).directory, directory)
  assert.equal(must(await ipc(channels.PROJECT_READ_TEXT, { itemId })).text, edit.text)
  fails(await ipc(channels.PROJECT_FORGET, { key: savedCopy.key, expectedHash: first.contentHash }), 'DESKTOP_STALE_REVISION')
  const second = await list()
  assert.equal(second.projects.filter(entry => entry.directory === directory).length, 1)
  const importedEntry = second.projects.find(entry => entry.directory === imported)
  const importedManifest = join(imported, '.pinax/project.json')
  writeFileSync(importedManifest, JSON.stringify({ ...JSON.parse(readFileSync(importedManifest)), projectId: 'somebody-else' }))
  fails(await ipc(channels.PROJECT_REOPEN, { key: importedEntry.key }), 'DESKTOP_STALE_REVISION')
  assert.equal(must(await ipc(channels.PROJECT_GET_ACTIVE)).directory, directory)
  must(await ipc(channels.PROJECT_FORGET, { key: importedEntry.key, expectedHash: second.contentHash }))
  assert.ok(existsSync(importedManifest))
  assert.equal((await list()).projects.some(entry => entry.directory === imported), false)
  writeFileSync(registry, '{broken')
  fails(await ipc(channels.PROJECT_LIST_RECENT), 'DESKTOP_INTEGRITY_FAILED')
  assert.equal(must(await ipc(channels.PROJECT_OPEN, { directory: imported, mode: 'read-write' })).directory, imported)
  assert.equal(readFileSync(registry, 'utf8'), '{broken')
}

try {
  for (const { number, label, run } of cases) {
    await run()
    count++
    process.stdout.write('C' + number + ' PASS ' + label + '\n')
  }
  assert.equal(count, 20)
  process.stdout.write('Data Kernel Conformance: 20/20\n')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
