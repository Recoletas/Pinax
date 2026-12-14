import { projectRef, resolveProject, kernelObject, kernelObjects } from '../localProjects.js'
import { withKernelProject } from '../../services/dataKernel/projectAccess.mjs'

export const worldbookTools = [
  {
    name: 'pinax_worldbook_list',
    title: '列出世界书条目',
    description: '列出作品中可见的设定，按本体类型和领域筛选。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        type: { type: 'string', enum: ['entity', 'event', 'concept'] },
        domain: { type: 'string', description: '按领域过滤，例如 character。' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: '最多返回多少条，默认 300。' }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const resolved = resolveProject(args)
      return withKernelProject(resolved, query => kernelObjects(query, args))
    }
  },
  {
    name: 'pinax_worldbook_read',
    title: '读取世界书条目',
    description: '按 id 或名称读取单个世界书条目全文与关系字段；支持 maxChars 截断。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        id: { type: 'string', description: '条目 id。' },
        name: { type: 'string', description: '条目名称（精确或包含匹配）。' },
        maxChars: { type: 'integer', minimum: 1000, maximum: 200000, description: '正文最多返回字符数，默认 50000。' }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const resolved = resolveProject(args)
      const { entry, warnings } = withKernelProject(resolved, query => kernelObject(query, args))
      const limit = Math.max(1000, Math.min(200000, Number(args.maxChars) || 50000))
      const content = String(entry.content || '')
      return {
        entry: {
          ...entry,
          content: content.slice(0, limit),
          contentChars: content.length,
          contentTruncated: content.length > limit
        },
        warnings
      }
    }
  }
]
