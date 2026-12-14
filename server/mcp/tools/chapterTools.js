import { projectRef, resolveProject, kernelChapter, kernelChapters, paginateChapter } from '../localProjects.js'
import { readChapterProposals } from '../chapterProposals.js'
import { withKernelProject } from '../../services/dataKernel/projectAccess.mjs'

export const chapterTools = [
  {
    name: 'pinax_chapter_list',
    title: '列出章节',
    description: '按作品章序列出章节标题、序号、稳定 ID 和文件字节数。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        offset: { type: 'integer', minimum: 0, description: '从第几章开始，首章为 0。' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: '最多返回多少章，默认 200。' }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const resolved = resolveProject(args)
      const { offset = 0, limit = 200 } = args
      return withKernelProject(resolved, query => {
        const chapters = kernelChapters(query)
        const nextOffset = offset + limit < chapters.length ? offset + limit : null
        return { total: chapters.length, truncated: nextOffset !== null, nextOffset, chapters: chapters.slice(offset, offset + limit) }
      })
    }
  },
  {
    name: 'pinax_chapter_read',
    title: '读取章节正文',
    description: '按 chapterId、index 或标题读取单章正文，支持 offset/maxChars 分页。优先使用 chapterId。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        proposalId: { type: 'string', description: '按提案 ID 分页读取待审稿。省略时返回原稿。' },
        includeProposals: { type: 'boolean', description: '同时列出本章待审提案。' },
        chapterId: { type: 'string', minLength: 1, maxLength: 120, description: 'Data Kernel 的稳定章节 ID。' },
        index: { type: 'integer', minimum: 0, description: '章节序号（从 0 开始），与 title 二选一。' },
        title: { type: 'string', description: '章节标题（精确或包含匹配），与 index 二选一。' },
        offset: { type: 'integer', minimum: 0, description: '正文字符偏移，默认 0。' },
        maxChars: { type: 'integer', minimum: 1000, maximum: 200000, description: '本次最多返回字符数，默认 20000。' }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const resolved = resolveProject(args)
      return withKernelProject(resolved, query => {
        const chapter = kernelChapter(query, args)
        if (args.includeProposals || args.proposalId) return readChapterProposals(query, chapter, args)
        return paginateChapter(chapter, args)
      })
    }
  }
]
