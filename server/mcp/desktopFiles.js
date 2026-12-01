// Read the same registered paths that the desktop editor uses. Windows and
// WSL cannot share SQLite WAL locks on all mounted drives.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { validateRelativeProjectPath } from '../../shared/desktopProjectContract.js'

const require = createRequire(import.meta.url)

function query(file, kind) {
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare('SELECT id, relative_path FROM project_items WHERE kind = ? ORDER BY sort_order, id').all(kind)
  } finally { db.close() }
}

function signature(file) {
  try {
    const stat = fs.statSync(file, { bigint: true })
    return [stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join('/')
  } catch (e) { if (e.code === 'ENOENT') return ''; throw e }
}

function readRows(file, kind) {
  try { return query(file, kind) } catch (e) {
    if (process.platform !== 'linux' || !/disk I\/O|locked|readonly/i.test(e.message)) throw e
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinax-catalog-'))
  try {
    const parts = ['', '-wal']
    const before = parts.map(part => signature(file + part))
    for (const [i, part] of parts.entries()) {
      if (before[i]) fs.copyFileSync(file + part, path.join(temp, 'project.sqlite' + part))
    }
    if (parts.some((part, i) => before[i] !== signature(file + part))) throw new Error('项目正在保存，请重试。')
    return query(path.join(temp, 'project.sqlite'), kind)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
}

export function desktopFiles(root, kind) {
  const file = path.join(root, '.pinax', 'project.sqlite')
  if (!fs.existsSync(file)) return null
  const base = fs.realpathSync(root)
  return readRows(file, kind).map(({ id, relative_path: relative }) => {
    if (!validateRelativeProjectPath(relative).valid) throw new Error('无效的作品文件路径')
    const absolute = fs.realpathSync(path.join(base, relative))
    if (!absolute.startsWith(base + path.sep)) throw new Error('文件位于项目目录之外')
    return { id, absolute, relative }
  })
}
