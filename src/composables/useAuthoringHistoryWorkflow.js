import { computed, ref } from 'vue'
import {
  createWritingSnapshot,
  getWritingSnapshotReasonLabel,
  getWritingSnapshotRestoreGuard
} from '../../shared/writingSnapshotContract.js'
import {
  cloneWritingSnapshotDocument,
  deleteWritingSnapshotsForChapter,
  deleteWritingSnapshot,
  listWritingSnapshots,
  saveWritingSnapshot
} from '../services/writing/writingSnapshots.js'
import {
  WRITING_HISTORY_INTERVAL_OPTIONS,
  loadWritingHistoryPreferences,
  planWritingMilestoneSnapshot,
  recordWritingMilestoneSnapshot,
  saveWritingHistoryPreferences,
  recordWritingProtectionSnapshot
} from '../services/writing/writingAutomaticHistory.js'
import {
  appendWritingBlockHistory,
  closeWritingBlockHistorySessions,
  deleteWritingBlockHistoryForChapter,
  listWritingBlockHistory
} from '../services/writing/writingBlockHistory.js'
import {
  clearWritingRecoveryDraft,
  listWritingRecoveryDrafts,
  createEditorRecoverySession
} from '../services/writing/writingRecovery.js'
import { normalizeWritingAnnotations } from '../services/writing/writingAnnotations.js'
import { buildWritingBlockHistoryEntries } from '../../shared/writingBlockHistoryContract.js'
import { requireWorkspace } from '../services/storage/workspaceBinding.js'
import { desktopManuscript, originalManuscriptHeading, originalManuscriptLayout } from '../services/writing/desktopManuscript.js'
import { createWritingDocument } from '../services/writing/writingDocumentSchema.js'

export function useAuthoringHistoryWorkflow(host) {
  const native = requireWorkspace().storage === 'data-kernel'
  const editorRecovery = createEditorRecoverySession(host.bookId)
  const snapshots = ref([])
  const blockHistory = ref([])
  const recoveryDraft = ref(null)
  const label = ref('')
  const status = ref('')
  const preferences = ref(loadWritingHistoryPreferences())
  const intervalOptions = WRITING_HISTORY_INTERVAL_OPTIONS
  const recentSnapshots = computed(() => snapshots.value.slice(0, 3))
  const recentBlockHistory = computed(() => blockHistory.value.slice(0, 4))

  function kernelSnapshots(action, chapterId, snapshotLabel) {
    const result = desktopManuscript({ action, bookId: host.bookId(), chapterId, label: snapshotLabel })
    return result.rows.flatMap(row => {
      const file = { ...result.chapter, originalNewline: result.chapter.layout.newline, projectId: host.bookId(),
        text: row.text.replace(/\r\n?/gu, '\n') }
      const heading = originalManuscriptHeading(file)
      const format = originalManuscriptLayout(file, heading)
      const markdown = format ? file.text.slice(format.source.headingLine.length) : file.text
      const snapshot = createWritingSnapshot({
        chapterId, chapterTitle: result.chapter.title, markdown, document: format?.document || createWritingDocument(markdown),
        label: row.label || '保存前版本', reason: row.label ? 'manual' : 'auto'
      })
      return snapshot ? [{ ...snapshot, id: row.id, createdAt: row.createdAt }] : []
    })
  }

  function updatePreference(patch = {}) {
    const result = saveWritingHistoryPreferences({ ...preferences.value, ...patch })
    preferences.value = result.preferences
    status.value = result.ok
      ? (result.preferences.enabled
          ? `自动历史已开启 · 每 ${result.preferences.intervalWords.toLocaleString()} 字`
          : '自动历史已关闭；手动与保护快照仍会保留。')
      : '自动历史设置保存失败，已保留原设置。'
    if (!result.ok) preferences.value = loadWritingHistoryPreferences()
    return result.ok
  }

  function setLabel(value) {
    label.value = String(value ?? '')
  }

  function recordAutomatic(payload = {}) {
    if (native) return { ok: true, recorded: false }
    const plan = planWritingMilestoneSnapshot({
      ...payload,
      persisted: true,
      preferences: preferences.value,
      snapshots: listWritingSnapshots(payload.chapterId)
    })
    if (!plan.shouldRecord) return plan
    const result = recordWritingMilestoneSnapshot(plan)
    if (result.recorded && String(payload.chapterId) === String(host.chapterId())) refreshSnapshots(payload.chapterId)
    if (!result.ok && host.historyVisible()) status.value = '正文已保存，但自动历史空间不足；请清理较旧版本。'
    return result
  }

  function refreshSnapshots(chapterId = host.chapterId()) {
    try {
      snapshots.value = chapterId
        ? (native ? kernelSnapshots('snapshot.list', chapterId) : listWritingSnapshots(chapterId))
        : []
    } catch {
      snapshots.value = []
    }
    return snapshots.value
  }

  function load(chapterId = host.chapterId()) {
    refreshSnapshots(chapterId)
    refreshBlockHistory(chapterId)
    recoveryDraft.value = null
    for (const draft of chapterId ? listWritingRecoveryDrafts(chapterId, host.bookId?.()) : []) {
      const guard = getWritingSnapshotRestoreGuard(draft, {
        chapterId,
        documentRevision: host.document()?.revision || 0,
        markdown: host.markdown()
      })
      if (guard) {
        recoveryDraft.value = draft
        break
      }
      editorRecovery.discard(draft)
    }
    status.value = ''
  }

  function formatTime(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return '未知时间'
    return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  function formatPreview(value) {
    const preview = String(value || '').replace(/\s+/g, ' ').trim()
    if (!preview) return '空片段'
    return preview.length > 96 ? `${preview.slice(0, 96)}…` : preview
  }

  function create({ snapshotLabel = label.value, reason = 'manual', quiet = false } = {}) {
    const chapterId = host.chapterId()
    if (!chapterId) return null
    if (!host.persistCurrent()) {
      status.value = '当前正文保存失败，未创建快照。'
      return null
    }
    if (native) {
      try {
        const [snapshot] = kernelSnapshots('snapshot.capture', chapterId, snapshotLabel || '手动快照')
        refreshSnapshots(chapterId)
        label.value = ''
        if (snapshot && !quiet) status.value = `已保存「${snapshot.label}」`
        return snapshot || null
      } catch (error) {
        status.value = error.message
        return null
      }
    }
    const snapshot = createWritingSnapshot({
      chapterId,
      chapterTitle: host.chapterTitle(),
      label: snapshotLabel || (reason === 'manual' ? `修订 ${host.document()?.revision || 0}` : ''),
      reason,
      document: host.document(),
      markdown: host.markdown(),
      annotations: host.annotations()
    })
    if (!snapshot) {
      status.value = '当前章节过大或结构无效，未能创建快照。'
      return null
    }
    const result = saveWritingSnapshot(snapshot)
    if (!result.ok) {
      status.value = result.reason === 'storage-budget-exceeded'
        ? '快照空间已达到上限，请删除旧版本后重试。'
        : '快照保存失败，当前正文未受影响。'
      return null
    }
    refreshSnapshots(chapterId)
    label.value = ''
    if (!quiet) status.value = `已保存「${snapshot.label}」`
    return snapshot
  }

  function restore(snapshot) {
    if (host.rejectMutation() || !snapshot || !host.chapterId()) return false
    const dual = host.dualSource()
    const dualShowsChapter = dual?.kind === 'chapter' && String(dual.id || '') === String(host.chapterId())
    if (dualShowsChapter && host.prepareDualClose() === false) {
      status.value = '恢复已停止：副栏正文尚未保存。'
      return false
    }
    const guard = getWritingSnapshotRestoreGuard(snapshot, {
      chapterId: host.chapterId(), documentRevision: host.document()?.revision || 0, markdown: host.markdown()
    })
    if (guard === 'chapter-mismatch') {
      status.value = '这个快照不属于当前章节，未执行恢复。'
      return false
    }
    if (guard && !host.confirmRestore()) return false
    const checkpoint = create({ snapshotLabel: `恢复前 · 修订 ${host.document()?.revision || 0}`, reason: 'before-restore', quiet: true })
    if (!checkpoint) {
      status.value = '恢复已停止：无法先保存当前正文的恢复前检查点。'
      return false
    }
    const document = cloneWritingSnapshotDocument(snapshot)
    const chapter = host.findChapter(host.chapterId())
    if (!document || !chapter) {
      status.value = '快照结构无效，未执行恢复。'
      return false
    }
    document.revision = Math.max(Number(host.document()?.revision || 0), Number(document.revision || 0)) + 1
    document.meta = { ...(document.meta || {}), historyRestoreEpoch: `restore-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }
    if (native) {
      if (!host.persistKernelSnapshot({ chapterId: chapter.id, title: chapter.title, markdown: snapshot.markdown, document })) {
        status.value = '恢复失败：无法写回原稿。'
        return false
      }
      host.selectChapter(chapter.id)
      if (dualShowsChapter) host.reloadDual({ sourceKind: 'chapter', sourceId: chapter.id, title: chapter.title, document, markdown: snapshot.markdown })
      status.value = `已恢复「${snapshot.label}」`
      host.markSaved()
      return true
    }
    chapter.editorDocument = document
    chapter.editorDocumentSchemaVersion = document.schemaVersion
    chapter.content = snapshot.markdown
    chapter.contentFormat = 'md'
    chapter.annotations = normalizeWritingAnnotations(snapshot.annotations, chapter.id)
    if (!host.persistChapters()) {
      status.value = '恢复失败：章节正文无法写入，原正文仍保留在当前页面。'
      return false
    }
    host.selectChapter(host.chapterId())
    if (dualShowsChapter) host.reloadDual({ sourceKind: 'chapter', sourceId: chapter.id, title: chapter.title, document, markdown: snapshot.markdown })
    status.value = `已恢复「${snapshot.label}」 · 当前修订 ${document.revision}`
    host.markSaved()
    return true
  }

  function restoreRecovery() {
    const draft = recoveryDraft.value
    if (!draft || !restore(draft)) return false
    editorRecovery.discard(draft)
    recoveryDraft.value = null
    status.value = '已恢复未保存草稿，并保留恢复前检查点。'
    return true
  }

  function discardRecovery() {
    if (!host.chapterId()) return false
    editorRecovery.discard(recoveryDraft.value)
    recoveryDraft.value = null
    status.value = '已丢弃未保存草稿，当前正文未改变。'
    return true
  }

  function canRestoreBlock(entry) {
    if (!entry?.nodeId) return false
    const unit = host.unitByNode(entry.nodeId)
    return Boolean(unit && (!entry.unitId || unit.attrs?.unitId === entry.unitId))
  }

  function restoreBlock(entry) {
    if (host.rejectMutation()) {
      status.value = '正文事务正在提交，暂不能恢复片段历史。'
      return false
    }
    if (!canRestoreBlock(entry)) {
      status.value = '这个片段已经不存在或已移到其他写作单元，无法单独恢复。'
      return false
    }
    if (!host.editorActive() || !host.editor()) {
      status.value = '片段恢复请先切回所见即所得编辑面。'
      return false
    }
    if (!create({ snapshotLabel: `片段恢复前 · 修订 ${host.document()?.revision || 0}`, reason: 'before-restore', quiet: true })) {
      status.value = '恢复已停止：无法保存片段恢复前检查点。'
      return false
    }
    if (!host.editor().replaceNodeText(entry.nodeId, entry.previousText)) {
      status.value = '编辑器未接受这次片段恢复。'
      return false
    }
    status.value = `已恢复片段历史 · 修订 ${entry.fromDocumentRevision}`
    return true
  }

  function remove(snapshot) {
    if (!snapshot?.id || !host.confirmDelete(snapshot)) return false
    let result
    try {
      result = native
        ? { ok: desktopManuscript({ action: 'snapshot.delete', bookId: host.bookId(), chapterId: snapshot.chapterId, id: snapshot.id }).deleted }
        : deleteWritingSnapshot(snapshot.id)
    } catch { result = { ok: false } }
    if (!result.ok) {
      status.value = '删除快照失败。'
      return false
    }
    refreshSnapshots()
    status.value = `已删除「${snapshot.label}」`
    return true
  }

  function recordProtection(payload = {}) {
    if (native) {
      try { return { ok: Boolean(kernelSnapshots('snapshot.capture', payload.chapterId, '操作前保护')[0]) } }
      catch { return { ok: false } }
    }
    const result = recordWritingProtectionSnapshot(payload)
    if (result.ok && String(payload.chapterId || '') === String(host.chapterId() || '')) refreshSnapshots(payload.chapterId)
    return result
  }

  function recordBlockChanges(payload = {}) {
    const entries = buildWritingBlockHistoryEntries(payload)
    appendBlockEntries(entries)
    if (String(payload.chapterId || '') === String(host.chapterId() || '')) {
      blockHistory.value = listWritingBlockHistory(payload.chapterId)
    }
    return entries
  }

  function appendBlockEntries(entries = []) {
    if (entries.length && !appendWritingBlockHistory(entries).ok) {
      status.value = '片段历史未能保存。'
      return 0
    }
    return entries.length
  }

  // NC03：离章/换书等边界封组微改会话，下一条 manual-save 另起新历史。
  function closeBlockHistorySessions(options = {}) {
    return closeWritingBlockHistorySessions(options)
  }

  function refreshBlockHistory(chapterId = host.chapterId()) {
    blockHistory.value = chapterId ? listWritingBlockHistory(chapterId) : []
    return blockHistory.value
  }

  function readRecovery(key) {
    const drafts = key ? listWritingRecoveryDrafts(key, host.bookId?.()) : []
    return drafts[0] || null
  }

  function writeRecovery(payload = {}) {
    const draft = createWritingSnapshot({ ...payload, label: '未保存草稿', reason: 'crash-recovery' })
    if (!draft) return null
    const result = editorRecovery.save(draft)
    if (!result.ok) return null
    // 本次会话的防崩溃写入不是“发现旧恢复稿”。保持入口安静；只有 load()
    // 在打开文稿时读到与已保存正文不同的旧副本，才设置 recoveryDraft。
    return draft
  }

  function clearRecovery(key) {
    const result = editorRecovery.clear(key)
    if (String(key || '') === String(host.chapterId() || '')) recoveryDraft.value = null
    return result
  }

  function removeChapter(chapterId) {
    deleteWritingBlockHistoryForChapter(chapterId)
    if (!native) {
      deleteWritingSnapshotsForChapter(chapterId)
      clearWritingRecoveryDraft(chapterId, host.bookId?.())
    }
    if (String(chapterId || '') === String(host.chapterId() || '')) {
      snapshots.value = []
      blockHistory.value = []
      recoveryDraft.value = null
    }
  }

  return {
    snapshots, blockHistory, recoveryDraft, label, status, preferences, intervalOptions,
    recentSnapshots, recentBlockHistory, reasonLabel: getWritingSnapshotReasonLabel,
    setLabel, updatePreference, recordAutomatic, refreshSnapshots, load, formatTime, formatPreview,
    create, restore, restoreRecovery, discardRecovery, canRestoreBlock, restoreBlock, remove,
    recordProtection, recordBlockChanges, appendBlockEntries, closeBlockHistorySessions, refreshBlockHistory, readRecovery, writeRecovery,
    clearRecovery, removeChapter
  }
}

export default useAuthoringHistoryWorkflow
