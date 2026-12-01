import { readChapter, resolveProject } from '../localProjects.js'
import { saveReview } from '../../../shared/chapterReviewFiles.mjs'

export const reviewTools = [{
  name: 'pinax_chapter_review_submit',
  title: '提交章节核对报告',
  description: '将有原文和设定依据的核对报告保存到本地作品，在桌面写作助手的「对话」中查看本章核对记录。请先读取章节并传回 contentHash。',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['projectPath', 'index', 'contentHash', 'text'],
    properties: { projectPath: {type:'string'}, index: {type:'integer',minimum:0},
      contentHash:{type:'string'}, text:{type:'string',minLength:1,maxLength:200000} }
  },
  annotations: { readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false },
  async run({projectPath,index,contentHash,text}) {
    const { root } = resolveProject({projectPath})
    const chapter = readChapter(root, {index})
    if (chapter.contentHash !== contentHash || !text?.trim()) throw new Error('请核对当前章节版本与报告内容')
    const review = await saveReview(root,{file:chapter.file,contentHash,text,runtime:'MCP'})
    return { id:review.id, file:review.file }
  }
}]
