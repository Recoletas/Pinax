import { fileHash, kernelError } from '../services/dataKernel/files.mjs'
import { withKernelProject } from '../services/dataKernel/projectAccess.mjs'
import { kernelChapter, paginateChapter, resolveProject } from './localProjects.js'

const kind = 'chapter-proposal'
const proposals = (query, chapterId) => query('runtime.listDrafts', { chapterId, kind })

export function writeChapterProposal({
  projectPath, projectId, chapterId, chapterIndex, chapterTitle, contentHash, content, note, expert, requestId
}) {
  if (!content.trim()) throw kernelError('ERR_CONTENT_REQUIRED', '提案内容不能为空。')
  return withKernelProject(resolveProject({ projectPath, projectId }), (query, command) => {
    const chapter = kernelChapter(query, { chapterId, index: chapterIndex, title: chapterTitle })
    if (chapter.contentHash !== contentHash) throw kernelError('CONFLICT', '原稿已经改变，请重新读取。')
    if (chapter.content === content) throw kernelError('ERR_PROPOSAL_UNCHANGED', '提案内容与原文相同。')
    const id = 'proposal-' + fileHash(contentHash + '\n' + content)
    const existing = proposals(query, chapter.chapterId).find(row => row.id === id)
    const createdAt = existing?.createdAt ?? new Date().toISOString()
    if (!existing) command('runtime.saveDraft', {
      chapterId: chapter.chapterId, id, payload: { kind, contentHash, content, note, expert, requestId, createdAt }
    })
    return {
      reused: Boolean(existing), created: !existing,
      proposal: { id, storage: 'runtime.db', createdAt, contentChars: content.length },
      target: { chapterId: chapter.chapterId, contentHash, index: chapter.index, title: chapter.title, file: chapter.file }
    }
  })
}

export function readChapterProposals(query, chapter, args) {
  const rows = proposals(query, chapter.chapterId)
  if (!args.proposalId) {
    return { ...paginateChapter(chapter, args), proposals: rows.map(({ content, ...meta }) => ({
      ...meta, contentChars: content.length, stale: meta.contentHash !== chapter.contentHash
    })) }
  }
  const proposal = rows.find(row => row.id === args.proposalId)
  if (!proposal) throw kernelError('NOT_FOUND', '本章没有这份提案。')
  return paginateChapter({ ...proposal, stale: proposal.contentHash !== chapter.contentHash, chars: proposal.content.length }, args)
}
