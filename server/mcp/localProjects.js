import { writingRuleDocuments } from '../../shared/projectWritingContext.mjs'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { localKernelProjects, registeredProject, resolveKernelProject, withKernelProject } from '../services/dataKernel/projectAccess.mjs'
import { kernelError } from '../services/dataKernel/files.mjs'

export const projectRef = {
  projectPath: { type: 'string', description: '本机作品目录的绝对路径。' },
  projectId: { type: 'string', description: '本机书架或服务已配置作品的 projectId。' }
}

export function assertLocalRoute() {
  if (process.env.PINAX_PUBLIC_ORIGINS?.trim() || process.env.PINAX_PROXY_SECRET) {
    throw kernelError('ERR_MCP_LOCAL_ONLY', 'MCP 仅支持本机项目。')
  }
}

export function resolveProject({ projectPath, projectId } = {}) {
  assertLocalRoute()
  if (!projectPath) {
    if (!projectId) throw kernelError('ERR_PROJECT_REQUIRED', '请提供 projectPath 或 projectId。')
    return registeredProject(projectId)
  }
  if (!isAbsolute(projectPath)) throw kernelError('ERR_PATH_NOT_ABSOLUTE', 'projectPath 必须是绝对路径。')
  return resolveKernelProject(projectPath, projectId)
}

export function listLocalProjects() {
  assertLocalRoute()
  const projects = localKernelProjects().map(({ projectId, name, directory, storage, lastOpenedAt }) => ({
    projectId, name, storage, rootPath: directory, lastOpenedAt,
    exists: existsSync(directory), hasMarker: existsSync(join(directory, '.pinax', 'project.json'))
  }))
  return { count: projects.length, projects }
}

export function projectSummary({ root, manifest }) {
  const { projectId, name, updatedAt } = manifest
  return { projectId, name, updatedAt, rootPath: root, storage: 'data-kernel' }
}

function fail(code, message) {
  throw kernelError(code, message)
}

export function kernelChapters(query) {
  return query('manuscript.list', { metadata: true }).data.chapters.map((row, index) => ({
    chapterId: row.chapterId, index, title: row.title, file: row.relativePath, bytes: row.bytes
  }))
}

export function chapterReference(query, { chapterId, index, title } = {}) {
  const chapters = kernelChapters(query)
  if (!chapters.length) fail('ERR_NO_CHAPTERS', '作品尚未登记章节。')
  const wanted = typeof title === 'string' ? title.trim() : ''
  let target
  if (chapterId) target = chapters.find(row => row.chapterId === chapterId)
  else if (Number.isInteger(index)) target = chapters[index]
  else if (wanted) {
    const candidates = chapters.filter(row => row.title === wanted)
    const matches = candidates.length ? candidates : chapters.filter(row => row.title.includes(wanted))
    if (matches.length > 1) fail('ERR_CHAPTER_AMBIGUOUS', '有多个匹配章节。请用 chapterId 或 index 选择。')
    target = matches[0]
  }
  if (!target) fail('ERR_CHAPTER_NOT_FOUND', '未找到章节，请先调用 pinax_chapter_list。')
  return target
}

export function kernelChapter(query, input) {
  const target = chapterReference(query, input)
  let result
  try { result = query('manuscript.read', { chapterId: target.chapterId, maxBytes: 2 * 1024 * 1024 }) }
  catch (error) {
    if (error.code === 'FILE_TOO_LARGE') fail('ERR_FILE_TOO_LARGE', '章节超过 2MB 读取上限。')
    throw error
  }
  return { ...target, contentHash: result.contentHash, chars: result.text.length, content: result.text }
}

export function kernelObjects(query, { type, domain, limit = 300 } = {}) {
  const { total, items } = query('object.query', { type: type || undefined, domain: domain || undefined,
    limit: Math.min(limit || 300, 500), includeTotal: true, visibleOnly: true })
  return {
    total, truncated: total > items.length, warnings: [],
    entries: items.map(row => ({
      id: row.id, name: row.title, type: row.type, status: row.status, domains: row.domains, tags: row.tags, aliases: row.aliases
    }))
  }
}

export function kernelObject(query, { id, name } = {}) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  const wantedId = typeof id === 'string' ? id.trim() : ''
  if (!wantedId && !wanted) fail('ERR_ENTRY_REQUIRED', '请提供 id 或 name。')
  if (wantedId) return projectObject(query('object.get', { id: wantedId, publicOnly: true }), wantedId)
  const filter = { name: wanted, includeTotal: true, visibleOnly: true, limit: 2 }
  let { items, total } = query('object.query', { ...filter, exactName: true })
  if (!total) ({ items, total } = query('object.query', filter))
  if (total > 1) fail('ERR_ENTRY_AMBIGUOUS', '有多个同名条目，请按 ID 读取。')
  return projectObject(items[0] ? query('object.get', { id: items[0].id, publicOnly: true }) : null, wanted)
}

function projectObject(object, requested) {
  if (!object || object.status === 'deprecated') fail('ERR_ENTRY_NOT_FOUND', '没有可读的设定：' + requested)
  return {
    entry: {
      id: object.id, name: object.title, type: object.type, status: object.status,
      contentHash: object.contentHash, file: object.relativePath,
      domains: object.domains || [], aliases: object.aliases || [], tags: object.tags || [],
      content: object.status === 'canon' ? object.canonical_facts : '',
      relations: object.outbound
    },
    warnings: object.status === 'provisional' ? ['此条目为待确认设定。'] : []
  }
}

export function paginateChapter(chapter, { offset = 0, maxChars = 20000 } = {}) {
  const limit = Math.max(1000, Math.min(200000, Number(maxChars) || 20000))
  const start = Math.max(0, Math.min(Number(offset) || 0, 10 * 1024 * 1024))
  const slice = chapter.content.slice(start, start + limit)
  const next = start + slice.length
  return {
    ...chapter,
    offset: start,
    content: slice,
    truncated: next < chapter.chars,
    nextOffset: next < chapter.chars ? next : null
  }
}

export function outlineSummary(raw, { maxNodes = 300, warnings = [] } = {}) {
  const nodes = Array.isArray(raw?.nodes) ? raw.nodes : []
  const edges = Array.isArray(raw?.edges) ? raw.edges : []
  const max = Math.max(1, Math.min(1000, Number(maxNodes) || 300))
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    truncated: nodes.length > max,
    warnings,
    nodes: nodes.slice(0, max).map((node) => ({
      id: node?.id ?? null,
      title: String(node?.title ?? node?.label ?? node?.name ?? ''),
      type: String(node?.type ?? ''),
      summary: String(node?.summary ?? node?.description ?? node?.text ?? '').slice(0, 240)
    })),
    edges: edges.slice(0, max).map((edge) => ({
      from: edge?.from ?? edge?.source ?? null,
      to: edge?.to ?? edge?.target ?? null,
      label: String(edge?.label ?? edge?.type ?? '')
    }))
  }
}

export function projectRules(query) {
  return writingRuleDocuments(query('document.list'))
}

export function kernelProjectContext(project) {
  return withKernelProject(project, (query, _command, health) => {
    const direction = query('narrative.read', { kind: 'direction' })
    const outline = query('narrative.read', { kind: 'outline' })
    const chapters = kernelChapters(query)
    return {
      project: projectSummary(project), chapters: chapters.slice(0, 500), totalChapters: chapters.length,
      outline: outlineSummary(outline.data), worldbook: kernelObjects(query, { limit: 200 }),
      rules: projectRules(query), directionAvailable: direction.data !== null,
      warnings: health.parseErrors.map(issue => issue.relativePath + ': ' + issue.code),
      catalog: { available: true, storage: 'data-kernel', parseErrors: health.parseErrors.length,
        danglingRelations: health.danglingRelations.length }
    }
  })
}

export function openProject(input) {
  const context = kernelProjectContext(resolveProject(input))
  return { project: context.project, counts: {
    chapters: context.totalChapters, outlineNodes: context.outline.nodeCount, worldbookEntries: context.worldbook.total
  } }
}
