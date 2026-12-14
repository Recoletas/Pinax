import { indexProject, searchKnowledge, KNOWLEDGE_TOOL_LIMITS } from '../knowledgeIndex.js'

import { projectRef } from '../localProjects.js'

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
}

export const knowledgeTools = [
  {
    name: 'pinax_project_index',
    title: '查看/同步项目知识索引（RAG）',
    description: [
      'status 盘点正式设定和 documents/ 中的资料，比较当前版本与知识索引。',
      'sync 由本机知识服务编译这些资料并核对版本。需要已登记的作品和已安装的知识引擎。',
      '章节原文请用 pinax_chapter_read，大纲请用 pinax_outline_read。'
    ].join('\n'),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        action: { type: 'string', enum: ['status', 'sync'], description: 'status 只读盘点（默认）；sync 触发一次索引并复核。' },
        probe: { type: 'string', minLength: 1, maxLength: 200, description: 'sync 时用于触发检索的探针词，默认「设定」。' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 180000, description: `sync 的上游等待毫秒数，默认 ${KNOWLEDGE_TOOL_LIMITS.defaultTimeoutMs}，上限 ${KNOWLEDGE_TOOL_LIMITS.maxTimeoutMs}。` }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => indexProject(args)
  },
  {
    name: 'pinax_knowledge_search',
    title: '检索项目知识面（只读）',
    description: 'worldbook_search 直接检索指定作品的正式设定，返回命中条目及一层公开关系。kb_search 检索资料卡，按 source 区分项目资料与通用参考。kb_read 按检索返回的 readRef 读取原文。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        verb: { type: 'string', enum: KNOWLEDGE_TOOL_LIMITS.verbs, description: '检索动词，默认 kb_search。' },
        q: { type: 'string', minLength: 1, maxLength: 2000, description: '检索词（kb_search / worldbook_search 必填）。' },
        ref: { type: 'string', minLength: 1, maxLength: 1000, description: '卡片引用（kb_read 必填，须是知识库内相对路径或卡片 ID）。' },
        dir: { type: 'string', maxLength: 100, description: 'kb_search 可选：限定目录前缀。' },
        cat: { type: 'string', maxLength: 100, description: 'worldbook_search 可选：限定分类。' },
        k: { type: 'integer', minimum: 1, maximum: 30, description: '返回条数上限，默认由内核决定，最大 30。' },
        maxChars: { type: 'integer', minimum: 1, maximum: 20000, description: 'kb_read 可选：卡片正文截断字数。' },
        worldbookId: { type: 'string', maxLength: 200, description: '可选：期望的世界书 id，不匹配时上游返回 STALE_INDEX 而不是错结果。' },
        worldbookRevision: { type: 'string', maxLength: 200, description: '可选：期望的世界书 revision（一致性护栏）。' },
        indexRevision: { type: 'string', maxLength: 200, description: '可选：期望的索引 revision（kb_read 一致性护栏）。' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 180000, description: `等待毫秒数，默认 ${KNOWLEDGE_TOOL_LIMITS.defaultTimeoutMs}。` }
      }
    },
    annotations: readOnlyAnnotations,
    run: async (args) => searchKnowledge(args)
  }
]
