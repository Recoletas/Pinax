import { writeChapterProposal } from '../chapterProposals.js'
import { projectRef } from '../localProjects.js'
import { getExpert } from '../experts/registry.js'

export const writeTools = [
  {
    name: 'pinax_chapter_write',
    title: '提交章节修改提案（审阅档）',
    description: '将待审阅的改写稿保存到作品运行库。提案绑定原文哈希，可用 pinax_chapter_read 查看。相同版本的同一提案会复用。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        chapterId: { type: 'string', description: '稳定章节 ID。' },
        contentHash: { type: 'string', description: '提交改稿依据的原文版本，来自 pinax_chapter_read。' },
        chapterIndex: {
          type: 'integer',
          minimum: 0,
          description: '目标章节序号（见 pinax_chapter_list）。'
        },
        chapterTitle: {
          type: 'string',
          description: '按章节标题指定目标；chapterIndex 优先。'
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: 200000,
          description: '提案中的新正文（整章替换文本）。'
        },
        note: {
          type: 'string',
          maxLength: 500,
          description: '给作者的备注：本次改了什么、为什么。'
        },
        expertId: {
          type: 'string',
          description: '产生该提案的专家 id（可选，仅作溯源记录）。'
        },
        requestId: {
          type: 'string',
          maxLength: 120,
          description: '对应的 advisor requestId（可选，仅作溯源记录）。'
        }
      },
      allOf: [
        { anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }] },
        { anyOf: [{ required: ['chapterId'] }, { required: ['chapterIndex'] }, { required: ['chapterTitle'] }] }
      ],
      required: ['content', 'contentHash']
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const known = args.expertId ? getExpert(args.expertId).expert : null
      return writeChapterProposal({
        ...args,
        expert: args.expertId ? { id: args.expertId, name: known?.name || '' } : null
      })
    }
  }
]
