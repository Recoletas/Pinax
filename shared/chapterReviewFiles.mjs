import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, lstat, writeFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'

async function reviewDirectory(root, create) {
  const base = await realpath(root)
  const metadata = path.join(base, '.pinax')
  if (await realpath(metadata) !== metadata) throw new Error('无效的项目元数据目录')
  const directory = path.join(metadata, 'reviews')
  if (create) {
    try { await mkdir(directory, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  if (await realpath(directory) !== directory) throw new Error('无效的核对报告目录')
  return directory
}
export async function saveReview(root, record) {
  const directory = await reviewDirectory(root, true)
  const id = randomUUID()
  const target = path.join(directory, id + '.json')
  const temp = target + '.tmp'
  const review = { ...record, id, createdAt: new Date().toISOString() }
  try {
    await writeFile(temp, JSON.stringify(review), { flag: 'wx', mode: 0o600 })
    await rename(temp, target)
  } finally { await rm(temp, {force:true}) }
  return review
}
export async function loadReviews(root, relativePath) {
  let directory
  try { directory = await reviewDirectory(root, false) } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  const matching = []
  for (const name of await readdir(directory)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue
    const file = path.join(directory, name)
    const info = await lstat(file)
    if (!info.isFile() || info.size > 2_000_000) continue
    const review = JSON.parse(await readFile(file, 'utf8'))
    if (review.file === relativePath) matching.push(review)
  }
  return matching.sort((a,b) => b.createdAt.localeCompare(a.createdAt))
}
