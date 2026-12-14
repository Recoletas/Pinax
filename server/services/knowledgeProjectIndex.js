import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { withKernelProject } from './dataKernel/projectAccess.mjs'
import { decodeText } from './dataKernel/files.mjs'
import { planningObject } from './dataKernel/assistant.mjs'
import { sourceChunkLocator } from '../../src/services/workspace/sourceChunkLocator.js'

const exec = promisify(execFile)
const hash = value => createHash('sha256').update(value).digest('hex')
const fail = (code, message) => Object.assign(new Error(message), { code, status: 409 })

// Only the canonical projection and reference documents participate in RAG.
// The cache key uses the same rows as compilation, without reading every file on a hit.
export function collectKnowledgeSources(project, signal) {
  signal?.throwIfAborted()
  return withKernelProject(project, query => knowledgeInputs(query('object.directory'), query('document.list')))
}

export function knowledgeInputs(objects, documents) {
  const files = []
  for (const object of objects) {
    if (planningObject(object)) continue
    const { id, title, aliases = [], tags = [], canonical_facts } = object
    const header = { id, title, tags: [...tags, ...aliases] }
    const text = `---\n${JSON.stringify(header, null, 2)}\n---\n\n# ${title}\n\n${canonical_facts}`
    files.push({ relative: object.relativePath, text, bytes: Buffer.byteLength(text), contentHash: hash(text) })
  }
  for (const { id, bytes, contentHash } of documents) {
    if (/^documents\/(构思|大纲|日志|世界书辅助)\//u.test(id) || /(^|\/)README\.md$/iu.test(id)) continue
    if (/\.(md|markdown|txt)$/iu.test(id) || /^documents\/归档\/[^/]+\.json$/u.test(id)) files.push({ relative: id, bytes, contentHash })
  }
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0)
  if (bytes > 64 * 1024 * 1024 || files.some(file => file.bytes > 16 * 1024 * 1024) || files.length > 500) {
    throw fail('KNOWLEDGE_LIMIT', '本书资料超过单次索引容量，请拆分较大的归档后重试。')
  }
  const revision = hash(JSON.stringify(files.map(({ relative, contentHash }) => [relative, contentHash])))
  return { files, bytes, revision }
}

function loadDocuments(project, files, signal) {
  withKernelProject(project, query => {
    for (const file of files) {
      if (file.text !== undefined) continue
      signal.throwIfAborted()
      const { base64 } = query('document.read', { id: file.relative, expectedHash: file.contentHash })
      file.text = decodeText(Buffer.from(base64, 'base64'))
    }
  })
}

export function createKnowledgeProjectIndexer({ runtimeRoot, cacheRoot }) {
  async function prepare(project, signal) {
    const { projectId } = project.manifest
    const snapshot = collectKnowledgeSources(project, signal)
    const runtimeSource = JSON.parse(await fs.readFile(path.join(runtimeRoot, 'runtime-source.json'), 'utf8'))
    const cacheKey = hash(JSON.stringify([4, runtimeSource.commit, runtimeSource.lockSha256, project.root, snapshot.revision]))
    const projectRoot = path.join(cacheRoot, projectId)
    const destination = path.join(projectRoot, cacheKey)
    try {
      const coverage = JSON.parse(await fs.readFile(path.join(destination, 'coverage.json'), 'utf8'))
      return { directory: destination, coverage }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    loadDocuments(project, snapshot.files, signal)
    await fs.mkdir(projectRoot, { recursive: true })
    const stage = path.join(projectRoot, `.building-${randomUUID()}`)
    await fs.mkdir(path.join(stage, 'cards'), { recursive: true })
    const provenance = {}
    let cards = 0
    try {
      for (const file of snapshot.files) {
        signal?.throwIfAborted()
        if (!file.relative.endsWith('.json')) {
          const cardRef = `cards/${file.relative}.md`
          const target = path.join(stage, cardRef)
          await fs.mkdir(path.dirname(target), { recursive: true })
          await fs.writeFile(target, file.text)
          provenance[cardRef] = { path: file.relative, revision: hash(file.text) }
          cards++
        } else {
          const archive = JSON.parse(file.text)
          if (!archive.docId || !Array.isArray(archive.chunks)) throw fail('KNOWLEDGE_ARCHIVE_INVALID', '资料归档格式不完整，未更新索引。')
          for (const [index, chunk] of archive.chunks.entries()) {
            signal?.throwIfAborted()
            if (cards >= 500) throw fail('KNOWLEDGE_LIMIT', '本书有超过 500 份知识片段，请缩小索引资料范围后重试。')
            const content = String(chunk.text ?? chunk.content ?? '')
            if (!content.trim()) continue
            const ref = `cards/归档/${hash(String(archive.docId)).slice(0, 24)}-${index}.md`
            const title = String(archive.meta?.title || archive.meta?.name || archive.docId)
            const header = { id: `source/${archive.docId}/${chunk.id || index}`, title, tags: ['资料原文'] }
            await fs.mkdir(path.dirname(path.join(stage, ref)), { recursive: true })
            await fs.writeFile(path.join(stage, ref), `---\n${JSON.stringify(header, null, 2)}\n---\n\n${content}`)
            provenance[ref] = { docId: archive.docId, chunkId: chunk.id || null, locator: sourceChunkLocator(chunk, archive.docId), revision: archive.meta?.contentHash || hash(content), chunkRevision: hash(content), path: file.relative }
            cards++
          }
        }
        if (cards > 500) throw fail('KNOWLEDGE_LIMIT', '本书有超过 500 份知识片段，请缩小索引资料范围后重试。')
      }
      await fs.mkdir(path.join(stage, 'kit'))
      if (cards) {
        await exec(process.env.PINAX_PYTHON || 'python3', [path.join(runtimeRoot, 'tools/kit-compile.py'), '--src', path.join(stage, 'cards'), '--out', path.join(stage, 'kit/hypergraph.rag.json')], { signal, timeout: 45000, maxBuffer: 1024 * 1024 })
      } else await fs.writeFile(path.join(stage, 'kit/hypergraph.rag.json'), JSON.stringify({ entries: [], relations: [] }))
      const compiled = JSON.parse(await fs.readFile(path.join(stage, 'kit/hypergraph.rag.json'), 'utf8'))
      const coverage = { projectId, projectCards: compiled.entries.length, indexRevision: snapshot.revision,
        compilerCommit: runtimeSource.commit, indexedAt: new Date().toISOString() }
      await fs.writeFile(path.join(stage, 'coverage.json'), JSON.stringify(coverage))
      await fs.writeFile(path.join(stage, 'provenance.json'), JSON.stringify(provenance))
      await fs.rename(stage, destination)
      // Requests are serialized by project owner; old versions are only disposable indexes.
      for (const name of await fs.readdir(projectRoot)) if (/^[a-f0-9]{64}$/.test(name) && name !== cacheKey) await fs.rm(path.join(projectRoot, name), { recursive: true, force: true })
      return { directory: destination, coverage }
    } catch (error) {
      await fs.rm(stage, { recursive: true, force: true })
      if (signal?.aborted) throw signal.reason
      if (error.code && error.status) throw error
      throw fail('KNOWLEDGE_INDEX_FAILED', error.killed ? '资料索引耗时过长，请减少本书片段后重试。' : '资料索引建立失败，请检查资料文件和 Python 3 环境。')
    }
  }
  return { prepare }
}
