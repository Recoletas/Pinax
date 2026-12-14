import { resolveProject, chapterReference, projectRef } from '../localProjects.js'
import { REVIEW_JUDGEMENTS, MAX_REVIEW_SOURCES, MAX_REVIEW_FINDINGS } from '../../../shared/reviewEvidenceValidator.mjs'
import { withKernelProject } from '../../services/dataKernel/projectAccess.mjs'

const sourceRefSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['quote'],
  properties: {
    offset: { type: 'integer', minimum: 0, description: '原句在全章重复时必填。章节完整正文中的绝对 UTF-16 偏移，等于该页返回的 offset 加页内位置。也可延长引用至全章唯一。' },
    quote: { type: 'string', minLength: 1, maxLength: 600, description: '该位置逐字一致的原句。' }
  }
}
const findingSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'judgement', 'message', 'sourceRefs'],
  properties: {
    category: { type: 'string', minLength: 1, maxLength: 60 },
    judgement: { type: 'string', enum: REVIEW_JUDGEMENTS },
    message: { type: 'string', minLength: 1, maxLength: 2000 },
    sourceRefs: { type: 'array', minItems: 1, maxItems: MAX_REVIEW_SOURCES, items: sourceRefSchema }
  }
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code })
}

export const reviewTools = [{
  name: 'pinax_chapter_review_submit',
  title: '提交章节核对报告',
  description: '保存版本绑定的章节核对报告。先读章节并回传 contentHash，再用 findings 提交逐条意见和原句位置。Data Kernel 作品支持 chapterId，报告写入运行库。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['contentHash', 'findings'],
    allOf: [
      { anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }] },
      { anyOf: [{ required: ['index'] }, { required: ['chapterId'] }] }
    ],
    properties: {
      ...projectRef,
      index: { type: 'integer', minimum: 0 },
      chapterId: { type: 'string', minLength: 1, maxLength: 120 },
      contentHash: { type: 'string' },
      findings: { type: 'array', maxItems: MAX_REVIEW_FINDINGS, items: findingSchema }
    }
  },
  annotations: { readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false },
  async run({ projectPath, projectId, index, chapterId, contentHash, findings }) {
    const project = resolveProject({ projectPath, projectId })
    return withKernelProject(project, (query, command) => {
      const chapter = chapterReference(query, { chapterId, index })
      let receipt
      try {
        receipt = command('runtime.appendReview', { chapterId: chapter.chapterId, contentHash,
          payload: { runtime: 'MCP', findings } })
      } catch (error) {
        if (error.code === 'CONFLICT') fail('ERR_REVIEW_STALE_CHAPTER', '章节已变化，请重新读取原稿并核对。')
        throw error
      }
      return { id: receipt.id, chapterId: chapter.chapterId, file: chapter.file, storage: 'runtime.db',
        acceptedFindings: receipt.findings.length, discardedFindings: receipt.discardedFindings }
    })
  }
}]
