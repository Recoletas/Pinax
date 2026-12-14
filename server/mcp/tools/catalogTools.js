import { projectRef, resolveProject, paginateChapter, kernelChapter, kernelChapters, kernelObject } from '../localProjects.js'
import { withKernelProject } from '../../services/dataKernel/projectAccess.mjs'
import { kernelError } from '../../services/dataKernel/files.mjs'

export function projectCatalog({ projectPath, projectId, action = 'status', kind, id, query: phrase, limit = 100, offset = 0 }) {
  const project = resolveProject({ projectPath, projectId })
  const base = { action, projectId: project.manifest.projectId, storage: 'data-kernel' }
  return withKernelProject(project, (query, _command, health) => {
    // Opening the project has already reconciled the derived index.
    if (action === 'status' || action === 'sync') return {
      ...base, parseErrors: health.parseErrors, danglingRelations: health.danglingRelations
    }
    if (action === 'search') {
      if (!phrase?.trim()) throw kernelError('CATALOG_QUERY', '请输入查询词。')
      if (kind === 'chapter') {
        const first = kernelChapters(query)[0]
        if (!first) return { ...base, items: [], total: 0, nextOffset: null }
        const { results: [hit], unreadable } = query('manuscript.search', {
          chapterId: first.chapterId, scope: 'book', terms: [phrase], offset
        })
        return { ...base, total: hit.matchedLines, items: hit.excerpts, nextOffset: hit.nextOffset, unreadable }
      }
      const { items, total } = query('object.query', {
        q: phrase, status: 'canon', canonSearch: true, includeTotal: true, limit, offset
      })
      return { ...base, total, items: items.map(row => ({ ...row, kind: 'worldbook-entry' })) }
    }
    if (!kind) throw kernelError('CATALOG_INPUT', '列出或读取时需要指定 kind。')
    if (action === 'read') {
      if (!id) throw kernelError('CATALOG_INPUT', '请选择条目 ID。')
      const item = kind === 'chapter' ? paginateChapter(kernelChapter(query, { chapterId: id })) : kernelObject(query, { id }).entry
      return { ...base, item: { ...item, kind } }
    }
    if (kind === 'chapter') {
      const chapters = kernelChapters(query)
      return { ...base, total: chapters.length, items: chapters.slice(offset, offset + limit).map(row => ({ ...row, id: row.chapterId, kind })) }
    }
    const { items, total } = query('object.query', { visibleOnly: true, includeTotal: true, limit, offset })
    return { ...base, total, items: items.map(row => ({ ...row, kind })) }
  })
}

export const catalogTools = [{
  name: 'pinax_project_catalog',
  title: '检索本地作品',
  description: '打开作品会同步派生索引。status 和 sync 返回诊断，list 和 read 按稳定 ID 访问章节或设定。search 默认检索正式设定，指定 chapter 可按原词查全书正文。',
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      ...projectRef,
      action: { type: 'string', enum: ['status', 'sync', 'search', 'list', 'read'] },
      kind: { type: 'string', enum: ['chapter', 'worldbook-entry'] },
      query: { type: 'string', minLength: 1, maxLength: 500, description: '正文原词不超过 80 字。' },
      id: { type: 'string', minLength: 1, description: 'list 返回的稳定 ID。' },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: '目录及设定检索的页长。正文按匹配行返回，每页 5 条。' },
      offset: { type: 'integer', minimum: 0, maximum: 100000 }
    },
    anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  run: projectCatalog
}]
