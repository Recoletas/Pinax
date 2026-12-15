import { computed, nextTick, ref, watch } from 'vue'
import { tr } from '../i18n/index.js'
import {
  createNarrativeAssetSourceRef,
  getAssetKindLabel,
  getAssetSourceDetail,
  listNarrativeAssets,
  mergeSourceRefs,
  normalizeContentRef,
  setNarrativeAssetsStatusDurable
} from '../services/media/narrativeAssets'
import {
  buildWorldbookEntryFromAsset,
  canConvertAssetToWorldbookEntry
} from '../services/worldbook/worldbookDraftAssets'
import {
  createWritingNoteFromAsset,
  prependWritingNote
} from '../services/agents/authoring/writingNotes'
import {
  addAssetsToChapterOutline,
  createChapterOutlineItem,
  normalizeChapterOutlineItems,
  removeChapterOutlineItem
} from '../services/writing/chapterOutline'
import { upsertOutlineNode as upsertProjectOutlineNode } from '../services/writing/projectOutlineRepository.js'
import { saveValidatedStoryboardVersion } from '../services/media/storyboardStore'
import { extractShotsFromChapter, toMarkdown } from '../services/media/shotExporter'
import { formatWorldbookStatus } from '../services/worldbook/worldbookFeedback'
import {
  buildBookManuscriptExport,
  buildChapterManuscriptExport
} from '../services/writing/writingManuscriptExport'
import { downloadTextFile } from '../utils/download.js'

export function quickNoteWordCount(text) {
  const normalized = String(text || '').trim()
  if (!normalized) return 0
  const chinese = (normalized.match(/[\u4e00-\u9fa5]/g) || []).length
  const english = (normalized.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length
  return chinese + english
}

export function buildChapterStoryboardExcerpt(shots = []) {
  return shots
    .slice(0, 4)
    .map((shot) => String(shot.content || shot.sourceText || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' / ')
    .slice(0, 240)
}

export function useAuthoringAssetInbox({
  books,
  chapters,
  selectedBookId,
  selectedChapterId,
  currentChapterTitle,
  boundWorldbook,
  worldStore,
  markdownContent,
  wordCount,
  chapterOutlineItems,
  wt3OutlineNodes,
  assetInboxOpen,
  inboxAssets,
  selectedInboxAssetIds,
  quickNoteStatus,
  pendingGhostAdoption,
  blockPreview,
  blockComposer,
  writingCompositionActive,
  referenceSource,
  writingAgentHost,
  editorRef,
  authoringTask,
  readCurrentCopilotReference,
  activeDocumentSaveScopeKey,
  syncCursorAndSelection,
  copilotEnabled,
  copilotManualTrigger,
  saveChapters,
  saveCurrentChapter,
  syncMarkdownToEditor,
  onContentChange,
  wt3RefreshDocs
}) {
  const assetInboxScope = ref('all')
  const assetInboxKind = ref('')
  const assetInboxActiveId = ref('')

  function openCapturedAsset(id) {
    assetInboxScope.value = 'current-book'
    assetInboxKind.value = ''
    assetInboxActiveId.value = id
    openAssetInbox()
  }

  function refreshAssetInbox() {
    const filters = { status: 'inbox' }
    if (assetInboxScope.value === 'current-book') {
      filters.projectId = selectedBookId.value || '__no_current_book__'
    } else if (assetInboxScope.value === 'unbound') {
      filters.projectId = null
    }
    if (assetInboxKind.value) {
      filters.kind = assetInboxKind.value
    }
    inboxAssets.value = listNarrativeAssets(filters)
    const visibleIds = new Set(inboxAssets.value.map((asset) => asset.id))
    selectedInboxAssetIds.value = selectedInboxAssetIds.value.filter((id) => visibleIds.has(id))
    if (!visibleIds.has(assetInboxActiveId.value)) {
      assetInboxActiveId.value = inboxAssets.value[0]?.id || ''
    }
  }

  function openAssetInbox() {
    assetInboxOpen.value = true
    refreshAssetInbox()
    nextTick(() => {
      if (!assetInboxActiveId.value && inboxAssets.value.length) {
        assetInboxActiveId.value = inboxAssets.value[0].id
      }
    })
  }

  function openInboxAssetFromInspector(asset) {
    assetInboxActiveId.value = String(asset?.id || '')
    openAssetInbox()
  }

  function openMaterialsPage() {
    openAssetInbox()
    return true
  }

  function closeAssetInbox() {
    assetInboxOpen.value = false
  }

  function toggleInboxAssetSelection(assetId) {
    const nextIds = [...selectedInboxAssetIds.value]
    const idx = nextIds.indexOf(assetId)
    if (idx >= 0) nextIds.splice(idx, 1)
    else nextIds.push(assetId)
    selectedInboxAssetIds.value = nextIds
  }

  function selectAllInboxAssets() {
    selectedInboxAssetIds.value = inboxAssets.value.map((asset) => asset.id)
  }

  function clearInboxAssetSelection() {
    selectedInboxAssetIds.value = []
  }

  function focusInboxAsset(assetId) {
    assetInboxActiveId.value = assetId
  }

  function getSelectedInboxAssets() {
    const picked = new Set(selectedInboxAssetIds.value)
    return inboxAssets.value.filter((asset) => picked.has(asset.id))
  }

  // 素材状态是独立持久域：只有真正写盘后才刷新收件箱。
  function persistInboxAssetStatus(assetIds, status, completedAction = '') {
    const result = setNarrativeAssetsStatusDurable(assetIds, status)
    if (result.ok) return true
    quickNoteStatus.value = completedAction
      ? tr('{value0}，但素材状态未保存，请重试', { value0: completedAction })
      : tr('素材状态未保存，请重试')
    return false
  }

  function getSelectedWorldbookDraftAssets() {
    return getSelectedInboxAssets().filter((asset) => canConvertAssetToWorldbookEntry(asset))
  }

  const activeInboxAsset = computed(() => {
    if (!inboxAssets.value.length) return null
    return inboxAssets.value.find((asset) => asset.id === assetInboxActiveId.value) || inboxAssets.value[0] || null
  })

  function buildCopilotAssetContext(asset) {
    const content = String(asset?.content || '').trim()
    if (!content) return ''
    const parts = [
      asset.title ? tr('标题：{value0}', { value0: asset.title }) : '',
      `类型：${getAssetKindLabel(asset.kind)}`,
      asset.source ? tr('来源：{value0}', { value0: getAssetSourceDetail(asset.source) }) : '',
      '',
      content
    ]
    return parts.filter((part) => part !== '').join('\n')
  }

  function selectedCopilotReferenceAssets() {
    const byId = new Map()
    for (const asset of [
      readCurrentCopilotReference(),
      ...inboxAssets.value.filter((item) => selectedInboxAssetIds.value.includes(item.id))
    ]) {
      if (asset?.id) byId.set(String(asset.id), asset)
    }
    return [...byId.values()]
  }

  function clearCopilotReference(options = {}) {
    const { silent = false } = options
    if (!referenceSource.clear()) return
    writingAgentHost.cancelForToolTakeover()
    if (!silent) {
      quickNoteStatus.value = '已清除续写参考'
    }
  }

  function useAssetAsCopilotContext(asset) {
    if (pendingGhostAdoption.value || blockPreview.value || blockComposer.open || writingCompositionActive.value) {
      quickNoteStatus.value = '请先处理当前草稿或输入法组合，再设置续写参考'
      return false
    }
    const content = String(asset?.content || '').trim()
    if (!content) {
      quickNoteStatus.value = '素材内容为空'
      return
    }
    referenceSource.select(asset, { scopeKey: activeDocumentSaveScopeKey() })
    assetInboxOpen.value = false
    quickNoteStatus.value = `已设为续写参考：${asset.title || '未命名素材'}`
    nextTick(() => {
      editorRef.value?.focus()
      syncCursorAndSelection()
      if (copilotEnabled.value) {
        copilotManualTrigger()
      }
    })
  }

  function recordChapterAssetSources(assets = [], chapter = null) {
    const target = chapter || chapters.value.find((item) => item.id === selectedChapterId.value)
    if (!target) return []
    const refs = assets.flatMap((asset) => [
      ...(Array.isArray(asset?.sourceRefs) ? asset.sourceRefs : []),
      createNarrativeAssetSourceRef(asset)
    ])
    target.sourceRefs = mergeSourceRefs(target.sourceRefs, refs)
    return target.sourceRefs
  }

  function syncChapterOutlineToCurrentChapter() {
    const chapter = chapters.value.find(c => c.id === selectedChapterId.value)
    if (!chapter) return
    chapter.outlineItems = normalizeChapterOutlineItems(chapterOutlineItems.value)
    saveChapters()
  }

  function addInboxAssetsToChapterOutline(assets = []) {
    if (!selectedChapterId.value) {
      quickNoteStatus.value = '先选择章节'
      return null
    }
    const result = addAssetsToChapterOutline(chapterOutlineItems.value, assets)
    if (!result.addedItems.length) {
      quickNoteStatus.value = result.skippedCount ? tr('所选素材已在纲要中或内容为空') : tr('先选择素材')
      return result
    }
    chapterOutlineItems.value = result.items
    const addedIds = new Set(result.addedItems.map((item) => item.assetId).filter(Boolean))
    recordChapterAssetSources(assets.filter((asset) => addedIds.has(asset.id)))
    syncChapterOutlineToCurrentChapter()
    return result
  }

  function addAssetToChapterOutline(asset) {
    const result = addInboxAssetsToChapterOutline([asset])
    if (!result?.addedItems.length) return
    if (!persistInboxAssetStatus([asset.id], 'accepted', '章节纲要已更新')) return
    refreshAssetInbox()
    quickNoteStatus.value = `已加入章节纲要：${result.addedItems[0].title}，会参与续写和章节分镜`
  }

  function addSelectedAssetsToChapterOutline() {
    const selectedAssets = getSelectedInboxAssets()
    if (!selectedAssets.length) {
      quickNoteStatus.value = '先选择素材'
      return
    }
    const result = addInboxAssetsToChapterOutline(selectedAssets)
    if (!result?.addedItems.length) return
    const acceptedIds = result.addedItems.map((item) => item.assetId).filter(Boolean)
    if (!persistInboxAssetStatus(acceptedIds, 'accepted', '章节纲要已更新')) return
    selectedInboxAssetIds.value = []
    refreshAssetInbox()
    quickNoteStatus.value = `已加入 ${result.addedItems.length} 条章节纲要，会参与续写和章节分镜`
  }

  function removeChapterOutlineItemFromChapter(itemId) {
    chapterOutlineItems.value = removeChapterOutlineItem(chapterOutlineItems.value, itemId)
    syncChapterOutlineToCurrentChapter()
    quickNoteStatus.value = '已移出章节纲要'
  }

  function addManualChapterOutlineItem(payload = {}) {
    const content = String(payload.content || '').trim()
    if (!selectedChapterId.value || (!content && !String(payload.title || '').trim())) return
    chapterOutlineItems.value = [...chapterOutlineItems.value, createChapterOutlineItem({
      title: payload.title,
      content,
      source: { type: 'manual' }
    })]
    syncChapterOutlineToCurrentChapter()
    quickNoteStatus.value = '已添加章纲节点'
  }

  function updateProjectOutlineFromInspector(nodeId, updates, scope = {}) {
    if (scope.bookId && String(scope.bookId) !== String(selectedBookId.value)) return
    const node = wt3OutlineNodes.value.find(item => String(item.id) === String(nodeId))
    if (!node) return
    const result = upsertProjectOutlineNode(selectedBookId.value, { ...node, ...updates })
    if (!result.ok) { authoringTask.notify(tr('保存失败')); return }
    wt3RefreshDocs()
  }

  function updateChapterOutlineItem(itemId, updates = {}, scope = {}) {
    if ((scope.bookId && String(scope.bookId) !== String(selectedBookId.value)) || (scope.chapterId && String(scope.chapterId) !== String(selectedChapterId.value))) return
    chapterOutlineItems.value = chapterOutlineItems.value.map((item) => (
      item.id === itemId
        ? createChapterOutlineItem({ ...item, ...updates, id: item.id, createdAt: item.createdAt, updatedAt: Date.now() })
        : item
    ))
    syncChapterOutlineToCurrentChapter()
    quickNoteStatus.value = '章纲已更新'
  }

  function moveChapterOutlineItem(index, direction) {
    const target = index + direction
    if (index < 0 || target < 0 || target >= chapterOutlineItems.value.length) return
    const next = [...chapterOutlineItems.value]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    chapterOutlineItems.value = next
    syncChapterOutlineToCurrentChapter()
  }

  function insertAssetsIntoChapter(assets = []) {
    const usable = assets.filter((asset) => String(asset?.content || '').trim())
    if (!usable.length) {
      quickNoteStatus.value = '素材内容为空'
      return false
    }
    const snippet = usable.map((asset) => asset.content.trim()).join('\n\n')
    markdownContent.value = markdownContent.value
      ? `${markdownContent.value.trimEnd()}\n\n${snippet}\n`
      : snippet
    recordChapterAssetSources(usable)
    syncMarkdownToEditor()
    onContentChange()
    return true
  }

  function insertChapterOutlineItem(item) {
    if (!insertAssetsIntoChapter([{ content: item?.content }])) return
    quickNoteStatus.value = '已插入纲要内容'
  }

  function insertAssetIntoChapter(asset) {
    if (!insertAssetsIntoChapter([asset])) return
    if (!persistInboxAssetStatus([asset.id], 'accepted', '正文已插入')) return
    refreshAssetInbox()
    quickNoteStatus.value = '已插入章节'
  }

  function saveAssetAsMaterial(asset) {
    const content = String(asset?.content || '').trim()
    if (!content) {
      quickNoteStatus.value = '素材内容为空'
      return false
    }
    try {
      const note = prependWritingNote({
        ...createWritingNoteFromAsset(asset, { fallbackLabel: '素材' }),
        wordCount: quickNoteWordCount(content)
      })
      if (!persistInboxAssetStatus([asset.id], 'accepted', '写作素材已创建')) return false
      refreshAssetInbox()
      quickNoteStatus.value = `已转成素材：${note.title}`
      return true
    } catch (error) {
      quickNoteStatus.value = error?.message || '转成素材失败'
      return false
    }
  }

  async function ensureWorldbookTarget() {
    if (boundWorldbook.value?.id) return boundWorldbook.value
    if (worldStore.activeWorldbook?.id) return worldStore.activeWorldbook
    await worldStore.loadWorldbooksIndex()
    if (worldStore.worldbooksIndex.length === 0) {
      return worldStore.createWorldbook({
        name: '写作素材世界书',
        description: '从写作素材收件箱创建的世界书'
      })
    }
    return worldStore.ensureActiveWorldbook()
  }

  async function acceptWorldbookDraftAsset(asset) {
    if (!canConvertAssetToWorldbookEntry(asset)) {
      quickNoteStatus.value = formatWorldbookStatus('仅支持将世界书草稿写入世界书。')
      return
    }
    try {
      const worldbook = await ensureWorldbookTarget()
      if (!worldbook?.id) {
        quickNoteStatus.value = formatWorldbookStatus('没有可写入的目标世界书。')
        return
      }
      const entry = buildWorldbookEntryFromAsset(asset)
      await worldStore.addEntry(worldbook.id, entry)
      if (!persistInboxAssetStatus([asset.id], 'accepted', '世界书条目已写入')) return
      refreshAssetInbox()
      quickNoteStatus.value = formatWorldbookStatus(`写入成功：${entry.name}`)
    } catch (error) {
      quickNoteStatus.value = formatWorldbookStatus(`写入失败：${error?.message || '未知错误'}`)
    }
  }

  async function acceptSelectedWorldbookDraftAssets() {
    const selectedAssets = getSelectedWorldbookDraftAssets()
    if (!selectedAssets.length) {
      quickNoteStatus.value = formatWorldbookStatus('请先选择世界书草稿素材。')
      return
    }
    try {
      const worldbook = await ensureWorldbookTarget()
      if (!worldbook?.id) {
        quickNoteStatus.value = formatWorldbookStatus('没有可写入的目标世界书。')
        return
      }
      const acceptedIds = []
      for (const asset of selectedAssets) {
        const entry = buildWorldbookEntryFromAsset(asset)
        await worldStore.addEntry(worldbook.id, entry)
        acceptedIds.push(asset.id)
      }
      if (!persistInboxAssetStatus(acceptedIds, 'accepted', '世界书条目已批量写入')) return
      selectedInboxAssetIds.value = selectedInboxAssetIds.value.filter((id) => !acceptedIds.includes(id))
      refreshAssetInbox()
      quickNoteStatus.value = formatWorldbookStatus(`批量写入成功：${acceptedIds.length} 条条目。`)
    } catch (error) {
      quickNoteStatus.value = formatWorldbookStatus(`批量写入失败：${error?.message || '未知错误'}`)
    }
  }

  function insertSelectedAssetsIntoChapter() {
    const selectedAssets = getSelectedInboxAssets()
    if (!selectedAssets.length) {
      quickNoteStatus.value = '先选择素材'
      return
    }
    if (!insertAssetsIntoChapter(selectedAssets)) return
    if (!persistInboxAssetStatus(selectedAssets.map((asset) => asset.id), 'accepted', '正文已插入')) return
    selectedInboxAssetIds.value = []
    refreshAssetInbox()
    quickNoteStatus.value = `已插入 ${selectedAssets.length} 条素材`
  }

  function exportCurrentChapterManuscript() {
    if (!selectedChapterId.value) {
      quickNoteStatus.value = '先选择章节'
      return
    }
    if (!saveCurrentChapter()) {
      quickNoteStatus.value = '当前章节保存失败，已取消导出'
      return
    }
    const book = books.value.find((item) => item.id === selectedBookId.value)
    const chapter = book?.chapters?.find((item) => item.id === selectedChapterId.value)
    try {
      const file = buildChapterManuscriptExport({ book, chapter })
      downloadTextFile(file.content, file.filename, file.mimeType)
      quickNoteStatus.value = `已导出《${chapter?.title || '当前章节'}》`
    } catch (error) {
      quickNoteStatus.value = error?.message || '章节导出失败'
    }
  }

  function exportCurrentBookManuscript() {
    if (!selectedBookId.value) {
      quickNoteStatus.value = '先选择书籍'
      return
    }
    if (selectedChapterId.value && !saveCurrentChapter()) {
      quickNoteStatus.value = '当前章节保存失败，已取消导出'
      return
    }
    const book = books.value.find((item) => item.id === selectedBookId.value)
    try {
      const file = buildBookManuscriptExport({ book })
      downloadTextFile(file.content, file.filename, file.mimeType)
      quickNoteStatus.value = `已导出《${book?.title || '当前书籍'}》`
    } catch (error) {
      quickNoteStatus.value = error?.message || '整书导出失败'
    }
  }

  function exportChapterStoryboardDraft() {
    if (!selectedChapterId.value) {
      quickNoteStatus.value = '先选择章节'
      return
    }
    if (!saveCurrentChapter()) {
      quickNoteStatus.value = '当前章节保存失败，已取消导出'
      return
    }
    const chapter = chapters.value.find(c => c.id === selectedChapterId.value)
    const chapterTitle = currentChapterTitle.value || chapter?.title || '当前章节'
    const shots = extractShotsFromChapter({
      chapter,
      chapterTitle,
      outlineItems: chapterOutlineItems.value
    })
    if (!shots.length) {
      quickNoteStatus.value = '当前章节没有可生成分镜的内容'
      return
    }
    try {
      const result = saveValidatedStoryboardVersion({
        source: {
          sourceType: 'chapter',
          sourceId: selectedChapterId.value,
          title: chapterTitle,
          excerpt: buildChapterStoryboardExcerpt(shots)
        },
        projectId: selectedBookId.value || null,
        sourceRefs: mergeSourceRefs(
          chapter?.sourceRefs,
          [normalizeContentRef({
            refType: 'chapter',
            refId: selectedChapterId.value,
            projectId: selectedBookId.value || null,
            excerpt: buildChapterStoryboardExcerpt(shots)
          }, selectedBookId.value || null)]
        ),
        shots,
        taskType: 'chapter.storyboard-draft',
        parameters: {
          bookId: selectedBookId.value || '',
          chapterId: selectedChapterId.value,
          outlineCount: chapterOutlineItems.value.length,
          wordCount: wordCount.value
        }
      })
      const markdown = toMarkdown(result.shots, {
        title: '章节分镜草稿',
        topic: chapterTitle
      })
      downloadTextFile(markdown, `chapter-storyboard-${Date.now()}.md`, 'text/markdown;charset=utf-8')
      quickNoteStatus.value = `已生成章节分镜，版本 ${result.version.versionId.slice(-6)}`
    } catch (error) {
      quickNoteStatus.value = error?.validation?.errors?.[0] || error?.message || '分镜校验未通过'
    }
  }

  function archiveAsset(asset) {
    if (!persistInboxAssetStatus([asset.id], 'archived')) return
    refreshAssetInbox()
    quickNoteStatus.value = '已归档素材'
  }

  function archiveSelectedAssets() {
    const selectedAssets = getSelectedInboxAssets()
    if (!selectedAssets.length) {
      quickNoteStatus.value = '先选择素材'
      return
    }
    if (!persistInboxAssetStatus(selectedAssets.map((asset) => asset.id), 'archived')) return
    selectedInboxAssetIds.value = []
    refreshAssetInbox()
    quickNoteStatus.value = `已归档 ${selectedAssets.length} 条素材`
  }

  function rejectAsset(asset) {
    if (!persistInboxAssetStatus([asset.id], 'rejected')) return
    refreshAssetInbox()
    quickNoteStatus.value = '已拒绝素材'
  }

  function rejectSelectedAssets() {
    const selectedAssets = getSelectedInboxAssets()
    if (!selectedAssets.length) {
      quickNoteStatus.value = '先选择素材'
      return
    }
    if (!persistInboxAssetStatus(selectedAssets.map((asset) => asset.id), 'rejected')) return
    selectedInboxAssetIds.value = []
    refreshAssetInbox()
    quickNoteStatus.value = `已拒绝 ${selectedAssets.length} 条素材`
  }

  watch(assetInboxOpen, (open) => {
    if (open) {
      refreshAssetInbox()
      nextTick(() => {
        if (!assetInboxActiveId.value && inboxAssets.value.length) {
          assetInboxActiveId.value = inboxAssets.value[0].id
        }
      })
      return
    }
    selectedInboxAssetIds.value = []
  })

  return {
    isCurrentBookScope: () => assetInboxScope.value === 'current-book',
    openCapturedAsset,
    modal: {
      assetInboxOpen, inboxAssets, selectedInboxAssetIds, assetInboxKind, assetInboxScope,
      assetInboxActiveId, selectedBookId, quickNoteStatus,
      activeInboxAsset, closeAssetInbox, refreshAssetInbox, toggleInboxAssetSelection, selectAllInboxAssets,
      clearInboxAssetSelection, focusInboxAsset, useAssetAsCopilotContext, addAssetToChapterOutline,
      addSelectedAssetsToChapterOutline, insertAssetIntoChapter, saveAssetAsMaterial,
      acceptWorldbookDraftAsset, acceptSelectedWorldbookDraftAssets, insertSelectedAssetsIntoChapter,
      archiveAsset, archiveSelectedAssets, rejectAsset, rejectSelectedAssets
    },
    openAssetInbox,
    openInboxAssetFromInspector,
    openMaterialsPage,
    refreshAssetInbox,
    buildCopilotAssetContext,
    selectedCopilotReferenceAssets,
    clearCopilotReference,
    syncChapterOutlineToCurrentChapter,
    removeChapterOutlineItemFromChapter,
    addManualChapterOutlineItem,
    updateProjectOutlineFromInspector,
    updateChapterOutlineItem,
    moveChapterOutlineItem,
    insertChapterOutlineItem,
    recordChapterAssetSources,
    exportCurrentChapterManuscript,
    exportCurrentBookManuscript,
    exportChapterStoryboardDraft
  }
}
