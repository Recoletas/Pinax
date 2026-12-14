import { existsSync, mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { initializeKernelProject } from '../services/dataKernel/projectFiles.mjs'
import { createProjectRegistry } from '../services/dataKernel/projectRegistry.mjs'
import { userDirectory, withKernelProject } from '../services/dataKernel/projectAccess.mjs'
import { fileHash, kernelError } from '../services/dataKernel/files.mjs'
import { assertLocalRoute, projectSummary, resolveProject } from './localProjects.js'

export function initProject({ projectPath, name, projectId }) {
  assertLocalRoute()
  if (!projectPath || !isAbsolute(projectPath)) throw kernelError('ERR_PATH_NOT_ABSOLUTE', '请提供绝对目录。')
  const created = !existsSync(join(projectPath, '.pinax', 'project.json'))
  if (created) {
    if (!name?.trim()) throw kernelError('ERR_NAME_REQUIRED', '新建作品需要书名。')
    mkdirSync(projectPath, { recursive: true })
    initializeKernelProject({ directory: projectPath, name, projectId, initial: { chapters: [] } })
  }
  const resolved = resolveProject({ projectPath, projectId })
  const project = projectSummary(resolved)
  const registry = createProjectRegistry(userDirectory())
  if (!registry.list().projects.some(row => row.projectId === project.projectId && row.directory === resolved.root && row.storage === 'data-kernel')) registry.remember({
    projectId: project.projectId, name: project.name, directory: resolved.root, storage: 'data-kernel', mode: 'read-write'
  })
  return { project, created }
}

export function rulePath(name) {
  if (!name?.trim() || /[\\/<>:"|?*]/u.test(name)) throw kernelError('ERR_NAME_REQUIRED', '请填写单个规则名。')
  return 'documents/rules/' + name.trim() + '.md'
}

export const objectIdForTitle = title => 'obj-' + fileHash(title).slice(0, 32)
const normalized = text => text?.replace(/\r\n?/gu, '\n').trim()

function outcome(file, hash, result) {
  return { file, created: !hash, reused: !result, updated: Boolean(hash && result),
    contentHash: result?.contentHash ?? hash, ...(result && { indexUpdated: result.indexUpdated }) }
}

// Single-item tools and a folder import use exactly the same kernel commands.
export function importItems(query, command, overwrite = false) {
  function checkOverwrite(hash, code, name) {
    if (hash && !overwrite) throw kernelError(code, name + ' 已存在且内容不同。')
  }

  function writeDocument(id, text) {
    const documents = query('document.list')
    const expectedHash = documents.find(doc => doc.id === id)?.contentHash ?? null
    if (expectedHash === fileHash(text)) return outcome(id, expectedHash)
    const rule = id.startsWith('documents/rules/')
    if (rule && !expectedHash && documents.filter(doc => doc.id.startsWith('documents/rules/')).length >= 8) {
      throw kernelError('ERR_RULE_LIMIT', '作品最多可导入 8 份写作约束。')
    }
    checkOverwrite(expectedHash, rule ? 'ERR_RULE_EXISTS' : 'ERR_FILE_EXISTS', id)
    return outcome(id, expectedHash, command('document.save', { id, text, expectedHash }))
  }

  function writeRule({ name, content }) {
    const text = normalized(content)
    if (!text || text.length > 50000) throw kernelError('INVALID_INPUT', '约束正文需为 1 至 50000 字。')
    return writeDocument(rulePath(name), text)
  }

  function writeOutline(data) {
    const { data: previous, contentHash } = query('narrative.read', { kind: 'outline' })
    const target = 'narrative/outline.json'
    if (isDeepStrictEqual(previous, data)) return outcome(target, contentHash)
    checkOverwrite(contentHash, 'ERR_OUTLINE_EXISTS', target)
    return outcome(target, contentHash, command('narrative.save', { kind: 'outline', data, expectedHash: contentHash }))
  }

  function writeObject({ id, updatedAt, ...fields }) {
    const previous = query('object.get', { id, graphDepth: 0 })
    const expectedHash = previous?.contentHash ?? null
    if (previous && Object.entries(fields).every(([key, value]) => isDeepStrictEqual(previous[key], value))) {
      return { ...outcome(previous.relativePath, expectedHash), id }
    }
    checkOverwrite(expectedHash, 'ERR_ENTRY_EXISTS', fields.title)
    const result = previous
      ? command('object.patch', { id, fields, expectedHash })
      : command('object.upsert', { object: { id, updatedAt: updatedAt ?? new Date().toISOString(), ...fields }, expectedHash })
    return { ...outcome(result.relativePath, expectedHash, result), id }
  }

  function writeWorldbookEntry({ id, name, type, content, aliases, tags, domains }) {
    const title = name?.trim()
    const facts = normalized(content)
    if (!title || !facts || !type) throw kernelError('INVALID_INPUT', '请指定名称、本体类型和正式设定。')
    if (!id) {
      const hits = query('object.query', { name: title, exactName: true, limit: 2 })
      if (hits.length > 1) throw kernelError('ERR_ENTRY_AMBIGUOUS', '同名条目不唯一，请指定 ID。')
      id = hits[0]?.id ?? objectIdForTitle(title)
    }
    return writeObject({ id, title, type, canonical_facts: facts, status: 'canon',
      ...(aliases && { aliases }), ...(tags && { tags }), ...(domains && { domains }) })
  }

  function importChapter({ title, chapterNumber, content }) {
    if (!content?.trim()) throw kernelError('ERR_CONTENT_REQUIRED', '请提供章节正文。')
    const order = query('manuscript.list').data.chapters
    // An import number belongs to the source, not the current (reorderable) chapter list.
    const number = chapterNumber ?? order.reduce((max, row) => {
      const match = /^import-(\d+)$/u.exec(row.chapterId)
      return match ? Math.max(max, Number(match[1])) : max
    }, order.length) + 1
    const chapterId = 'import-' + number
    const row = order.find(row => row.chapterId === chapterId)
    const chapterTitle = title?.trim() || row?.title || '第' + number + '章'
    let result
    let hash = null
    if (row) {
      const previous = query('manuscript.read', { chapterId: row.chapterId })
      hash = previous.contentHash
      if (previous.text !== content || row.title !== chapterTitle) {
        checkOverwrite(hash, 'ERR_CHAPTER_EXISTS', row.title)
        result = command('manuscript.save', { chapterId: row.chapterId, text: content, title: chapterTitle,
          expectedHash: hash, expectedTitle: row.title, expectedPath: row.relativePath })
      }
    } else {
      result = command('manuscript.create', { chapterId, text: content, title: chapterTitle })
    }
    const target = result || row
    return { ...outcome(target.relativePath, hash, result),
      chapter: { chapterId: target.chapterId, number, title: chapterTitle, file: target.relativePath } }
  }

  return { writeDocument, writeRule, writeOutline, writeObject, writeWorldbookEntry, importChapter }
}

export function importItem(operation, args) {
  return withKernelProject(resolveProject(args), (query, command) => importItems(query, command, args.overwrite)[operation](args))
}
