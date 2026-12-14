import { randomUUID, createHash } from 'node:crypto'
import { createReadStream, mkdirSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { check, nonempty, record, validateChapterOrder, validateProjectManifest } from './contracts.mjs'
import { WRITING_LANGUAGES } from '../../../shared/writingLanguage.js'
import { fileHash, kernelPath, publishFile, readFileState } from './files.mjs'
import { openReadOnlyDatabase, checkKernelDatabase } from './database.mjs'

const owned = (root, path) => kernelPath(root, path, { privateFile: true })
const asJson = data => JSON.stringify(data, null, 2) + '\n'

function projectSeed(initial) {
  if (initial === undefined) initial = { chapters: [{ title: '第一章', text: '' }] }
  check(record(initial) && Array.isArray(initial.chapters) &&
    initial.chapters.length <= 10000 && WRITING_LANGUAGES.includes(initial.manuscriptLanguage ?? ''), 'initial', '书稿结构无效')
  const files = []
  const chapters = initial.chapters.map(row => {
    check(nonempty(row?.title) && row.title.length <= 120 && !/[\r\n]/u.test(row.title) && typeof row.text === 'string',
      'chapters', '请检查章名与正文')
    const chapterId = randomUUID()
    const relativePath = 'manuscript/' + chapterId + '.md'
    files.push([relativePath, row.text])
    return { chapterId, title: row.title.trim(), relativePath }
  })
  const documents = initial.documents ?? []
  check(Array.isArray(documents), 'documents', '请检查资料文件列表')
  for (const [i, doc] of documents.entries()) {
    check(nonempty(doc?.name) && !/[<>:"/\\|?*]/u.test(doc.name) && !/[. ]$/u.test(doc.name) &&
      doc.name.length <= 190 && doc.bytes instanceof Uint8Array, 'documents', '请检查资料文件名与内容')
    files.push(['documents/' + (i + 1) + '-' + doc.name, doc.bytes])
  }
  return { files, hasDocuments: documents.length > 0, language: initial.manuscriptLanguage,
    order: validateChapterOrder({ volumes: [], chapters }) }
}

export function initializeKernelProject({ directory, name, initial, projectId = randomUUID() }) {
  check(nonempty(directory) && isAbsolute(directory) && nonempty(name) && name.trim().length <= 120, 'project', '请选择空目录并填写作品名')
  const root = realpathSync(directory)
  check(!readdirSync(root).length, 'directory', '新建项目请选择空目录。已有项目请直接打开。')
  const now = new Date().toISOString()
  const { files, hasDocuments, language, order } = projectSeed(initial)
  const manifest = validateProjectManifest({ schemaVersion: 1, projectId, name: name.trim(),
    ...(language ? { manuscriptLanguage: language } : {}), createdAt: now, updatedAt: now })
  files.push(['manuscript/order.json', asJson(order)], ['.pinax/project.json', asJson(manifest)])
  const directories = []
  const published = []
  try {
    for (const path of ['.pinax', '.pinax/tmp', 'manuscript', ...(hasDocuments ? ['documents'] : [])]) {
      mkdirSync(owned(root, path), { mode: 0o700 })
      directories.push(path)
    }
    for (const [path, text] of files) {
      publishFile(root, owned(root, '.pinax/tmp'), { relativePath: path, expectedHash: null, text })
      published.push([path, fileHash(text)])
    }
    return root
  } catch (error) {
    // Only undo files which are still exactly the bytes this call published.
    for (const [path, hash] of published.reverse()) {
      try {
        const target = owned(root, path)
        if (readFileState(target).hash === hash) unlinkSync(target)
      } catch { /* leave changed files in place */ }
    }
    for (const path of directories.reverse()) {
      try { rmdirSync(owned(root, path)) } catch { /* never remove populated directories */ }
    }
    throw error
  }
}

const roots = ['manuscript', 'objects', 'narrative', 'documents', 'studio', 'assets']
async function inventory(root) {
  const files = []
  async function visit(path, optional = false) {
    const target = owned(root, path)
    let stat
    try { stat = await lstat(target, { bigint: true }) }
    catch (error) { if (optional && error.code === 'ENOENT') return; throw error }
    if (stat.isDirectory()) {
      const children = await readdir(target)
      for (const name of children.sort()) await visit(path + '/' + name)
    } else {
      check(stat.isFile(), path, '不支持备份此文件类型', 'PATH_ESCAPE_DENIED')
      files.push([path, [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')])
    }
  }
  await visit('.pinax/project.json')
  for (const dir of roots) await visit(dir, true)
  check(files.some(([path]) => path === 'manuscript/order.json'), 'order', '章序文件不存在', 'NOT_FOUND')
  return files
}

async function digest(path, flush = false) {
  if (flush) {
    const fd = await open(path, 'r+')
    try { await fd.sync() } finally { await fd.close() }
  }
  const hash = createHash('sha256')
  let byteLength = 0
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
    byteLength += chunk.length
  }
  return { sha256: hash.digest('hex'), byteLength }
}

function requireOutside(root, directory) {
  const delta = relative(root, directory)
  check(isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep), 'destinationDirectory', '请将备份存放到项目目录外', 'PATH_ESCAPE_DENIED')
}

export async function backupKernelProject({ root, projectId, name }, destinationDirectory) {
  check(nonempty(destinationDirectory) && isAbsolute(destinationDirectory), 'destinationDirectory', '请选择备份目录')
  requireOutside(root, destinationDirectory)
  const destination = await realpath(destinationDirectory)
  requireOutside(root, destination)
  const dbPath = owned(root, '.pinax/runtime.db')
  for (const suffix of ['-wal', '-shm']) owned(root, '.pinax/runtime.db' + suffix)
  // The independent reader observes writes from *every* connection, including
  // the current window. Abort on any concurrent commit during a file copy.
  const db = openReadOnlyDatabase(dbPath)
  let staging
  try {
    const version = () => db.pragma('data_version', { simple: true })
    const start = version()
    check(!db.prepare("SELECT 1 FROM command_receipts WHERE state='pending' LIMIT 1").get(), 'runtime', '项目仍有待恢复的写入', 'WRITE_PENDING')
    const before = await inventory(root)
    const createdAt = new Date().toISOString()
    const prefix = name.replace(/[<>:"/\\|?*]/gu, '-').slice(0, 50) + '-' + createdAt.replaceAll(':', '-')
    staging = await mkdtemp(join(destination, '.pinax-staging-'))
    const finalPath = join(destination, prefix + '-' + randomUUID().slice(0, 8) + '.pinax-backup')
    const files = []
    for (const [relativePath] of before) {
      const from = owned(root, relativePath)
      const to = owned(staging, relativePath)
      await mkdir(dirname(to), { recursive: true })
      await copyFile(from, to)
      const result = await digest(to, true)
      check((await digest(owned(root, relativePath))).sha256 === result.sha256, relativePath, '源文件已变化，备份未发布', 'CONFLICT')
      files.push({ relativePath, ...result })
    }
    const identity = JSON.parse(readFileState(owned(staging, '.pinax/project.json')).bytes.toString('utf8'))
    check(identity.projectId === projectId, 'projectId', '项目身份已变更', 'PROJECT_CHANGED')
    const relativePath = '.pinax/runtime.db'
    const snapshot = owned(staging, relativePath)
    await db.backup(snapshot)
    const copy = openReadOnlyDatabase(snapshot)
    try {
      const health = checkKernelDatabase(copy)
      check(health.integrityCheck === 'ok' && !health.foreignKeyViolation, 'runtime', '备份运行库校验失败', 'INTEGRITY_FAILED')
    } finally { copy.close() }
    for (const suffix of ['-wal', '-shm']) await rm(snapshot + suffix, { force: true })
    files.push({ relativePath, ...await digest(snapshot, true) })
    const manifest = { version: 1, projectId, projectName: identity.name, createdAt, files }
    await writeFile(join(staging, 'backup-manifest.json'), asJson(manifest), { flag: 'wx', flush: true })
    check(JSON.stringify(before) === JSON.stringify(await inventory(root)) && version() === start, 'project', '备份期间项目已更新，请重试', 'CONFLICT')
    await rename(staging, finalPath)
    staging = null
    return { path: finalPath, manifest }
  } finally {
    db.close()
    if (staging) await rm(staging, { recursive: true, force: true })
  }
}
