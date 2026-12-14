import { kernelFailure } from '../../server/services/dataKernel/projectHost.mjs'
import { success } from '../../shared/desktopProjectContract.js'

export function kernelManuscript(host, input) {
  const active = host.getActive()
  const { action, bookId, chapterId, projectId } = input || {}
  if (input?.directory !== undefined && input.directory !== active.directory) {
    return kernelFailure('PROJECT_CHANGED', '作品目录已切换，请重新打开原作品。')
  }
  const query = (operation, args) => host.dispatch('query', { operation, input: args, projectId: active.projectId })
  if (action === 'catalog') {
    const order = query('manuscript.list', { metadata: true, includeNotes: true, force: true })
    if (!order.ok) return order
    const health = query('project.health')
    if (!health.ok) return health
    const { project, contentHash } = health.value
    const modifiedAt = order.value.data.chapters.reduce((latest, chapter) =>
      Math.max(latest, chapter.modifiedAt || 0), Date.parse(project.updatedAt || project.createdAt) || 0)
    const direction = query('narrative.read', { kind: 'direction' })
    const outline = query('narrative.read', { kind: 'outline' })
    const narrativeErrors = [direction, outline].filter(row => !row.ok).map(row => row.error)
    return success([{ id: active.projectId, title: project.name, storage: 'data-kernel',
      createdAt: project.createdAt, updatedAt: modifiedAt ? new Date(modifiedAt).toISOString() : undefined, description: project.description || '',
      manuscriptLanguage: project.manuscriptLanguage || '', worldbookId: active.projectId, kernelDomains: project.domains || [],
      kernelManifestHash: contentHash, kernelOrderHash: order.value.contentHash,
      kernelDirectionHash: direction.value?.contentHash, kernelOutlineHash: outline.value?.contentHash,
      ...(narrativeErrors.length ? { kernelNarrativeErrors: narrativeErrors } : {}),
      ...direction.value?.data,
      outlineNodes: outline.value?.data?.nodes || [], outlineEdges: outline.value?.data?.edges || [],
      chapters: order.value.data.chapters.map(row => ({
        id: row.chapterId, title: row.title, content: '', contentFormat: 'md', kernelSourceHash: row.contentHash,
        kernelNotesHash: row.notesHash, annotations: row.notes?.annotations || [], sceneAnchors: row.notes?.sceneAnchors || [],
        outlineItems: row.notes?.outlineItems || [], ...(row.notesError ? { kernelNotesError: row.notesError } : {}),
        wordCount: row.wordCount ?? 0, updatedAt: row.modifiedAt ? new Date(row.modifiedAt).toISOString() : undefined
      })) }])
  }
  if (bookId !== active.projectId || (projectId && projectId !== active.projectId)) {
    return kernelFailure('PROJECT_CHANGED', '当前作品已切换。')
  }
  if (action === 'read') {
    const result = query('manuscript.read', { chapterId, includeNotes: true })
    if (!result.ok) return result.error.code === 'NOT_FOUND' ? success(null) : result
    const { text, layout } = result.value
    return success({ ...result.value, text: text.replace(/\r\n?/gu, '\n'), originalNewline: layout.newline, projectId: active.projectId })
  }
  if (['document.list', 'manuscript.list', 'manuscript.read', 'assistant.continuity', 'asset.list', 'runtime.readMemory', 'runtime.memoryHistory', 'runtime.readSession', 'runtime.readEditReceipt', 'object.directory', 'object.get', 'assistant.findSettings', 'narrative.read', 'author.readPreferences'].includes(action)) {
    return query(action, input.args)
  }
  if (['asset.save', 'runtime.saveMemory', 'runtime.importMemoryHistory', 'runtime.rollbackMemoryImport', 'runtime.saveSession', 'assistant.commit', 'project.update', 'object.upsert', 'object.patch', 'object.delete', 'narrative.save', 'author.savePreferences'].includes(action)) {
    return host.dispatch('command', { operation: action, input: input.args, projectId: active.projectId })
  }
  if (action === 'verify-write') return success(true)
  if (action === 'draft.list') return query('runtime.listDrafts', { chapterId })
  if (action === 'snapshot.delete') return host.dispatch('command', { operation: 'runtime.deleteSnapshot',
    input: { chapterId, id: input.id }, projectId: active.projectId })
  if (action === 'snapshot.list' || action === 'snapshot.capture') {
    const chapter = query('manuscript.read', { chapterId })
    if (!chapter.ok) return chapter
    const result = action === 'snapshot.list' ? query('runtime.listSnapshots', { chapterId })
      : host.dispatch('command', { operation: 'runtime.captureSnapshot', input: { chapterId, label: input.label }, projectId: active.projectId })
    return result.ok ? success({ chapter: chapter.value, rows: action === 'snapshot.list' ? result.value : [result.value] }) : result
  }
  if (action === 'draft.save' || action === 'draft.clear') {
    return host.dispatch('command', { operation: action === 'draft.save' ? 'runtime.saveDraft' : 'runtime.clearDraft',
      input: { chapterId, id: input.id, payload: input.payload }, projectId: active.projectId })
  }
  if (input?.proposalId || !['create', 'write', 'delete'].includes(action)) {
    return kernelFailure('INVALID_INPUT', '当前作品不支持此原稿操作。')
  }
  const operation = { create: 'manuscript.create', write: 'manuscript.save', delete: 'manuscript.delete' }[action]
  const args = { chapterId, expectedHash: input.contentHash, expectedTitle: input.expectedTitle,
    notes: input.notes, expectedNotesHash: input.expectedNotesHash, expectedPath: input.expectedPath, keepText: input.keepText,
    title: input.title, text: input.text, afterChapterId: input.afterChapterId }
  const result = host.dispatch('command', { operation, input: args, projectId: active.projectId })
  return result.ok ? success({ ...result.value, projectId: active.projectId }) : result
}
