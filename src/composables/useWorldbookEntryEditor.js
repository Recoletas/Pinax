import { useTemplateRef, computed, nextTick, reactive, ref, watch } from 'vue'
import { tr, uiLocale } from '../i18n/index.js'
import { worldbookEntryEditFingerprint, entryWriteOptions } from '../stores/worldStore'
import { normalizeNarrativeVoiceProfile } from '../services/narrativeVoiceProfile'
import { profileFromEntry } from '../services/worldbook/entryProfileTemplates.js'
import { applyMigration, markDuplicates, scanEntriesForMigration } from '../services/worldbook/profileMigration'

export function useWorldbookEntryEditor({
  worldStore, route, activeWorldbook, contextLoading, editorTab, workspaceNotice,
  onWorldbookChange
}) {
  const entrySearch = ref('')
  const entryTypeFilter = ref('all')
  const injectionModeFilter = ref('all')
  const entryGroupFilter = ref('all')
  const selectedEntryId = ref('')
  const selectedEntryIds = ref([])
  const bulkModeTarget = ref('selective')
  const bulkGroupValue = ref('')
  const importFileInputRef = useTemplateRef('importFileInputRef')
  const importPreview = ref(null)
  const importError = ref('')
  const transferMessage = ref('')
  const importing = ref(false)
  const exporting = ref(false)
  const groupDraftName = ref('')
  const groupRenameSource = ref('')
  const groupRenameTarget = ref('')
  const groupMoveSource = ref('')
  const groupMoveTarget = ref('')
  const groupDeleteSource = ref('')
  const groupDropSourceAfterMove = ref(true)
  const groupWorking = ref(false)
  const groupError = ref('')
  const groupSuccess = ref('')
  const savingEntry = ref(false)
  // W·卡片制：档案迁移（预览）——needsMigration 回填 / duplicates 只标记不删
  const migrationOpen = ref(false)
  const migrationScan = ref(null)
  const migrationWorking = ref(false)
  const migrationApplying = ref(false)
  const migrationMessage = ref('')
  const migrationError = ref('')
  // W3·B2/B3：条目档案模板与关联编辑区——character 类型默认展开，其他类型可开。
  const entryAdvancedOpen = ref(false)
  // 总览浏览器点选条目 → 跳条目管理并定位（B1 组件只 emit，不路由）

  function onBrowserSelect(entry) {
    if (entry?.id) pickEntry(entry.id)
    editorTab.value = 'entries'
  }
  // 图谱建边（Shift 拖拽）：GraphCanvas 只报 from/to 两个 id，属性收集交给 RelationEdgeDialog；
  // 确认后先 pickEntry 对齐编辑条目，再走 EntryLinksEditor 的既有双层写回。
  const entryLinksEditorRef = useTemplateRef('entryLinksEditorRef')
  const edgeDialogOpen = ref(false)
  const edgeDialogFrom = ref({ id: '', name: '' })
  const edgeDialogTo = ref({ id: '', name: '' })

  function onGraphCreateEdge({ fromId, toId }) {
    const nameOf = (id) => {
      const entry = entries.value.find((item) => String(item.id) === String(id))
      return entry?.name || entry?.title || String(id)
    }
    edgeDialogFrom.value = { id: fromId, name: nameOf(fromId) }
    edgeDialogTo.value = { id: toId, name: nameOf(toId) }
    edgeDialogOpen.value = true
  }

  function onEdgeDialogConfirm(attrs) {
    const fromId = edgeDialogFrom.value.id
    if (!fromId || !edgeDialogTo.value.id || !pickEntry(fromId)) return
    editorTab.value = 'entries'
    void nextTick(() => {
      entryLinksEditorRef.value?.createEdge({
        fromId,
        toId: edgeDialogTo.value.id,
        ...attrs
      })
    })
  }
  // query 指向的条目在正确库里仍不存在：明确提示，不静默选中第一条冒充目标。
  const requestedEntryMissing = ref(false)
  const entryForm = reactive({
    name: '',
    type: 'general',
    keys: '',
    keysSecondary: '',
    content: '',
    injectionMode: 'selective',
    injectionProbability: 100,
    injectionCooldown: 0,
    injectionDepth: 1,
    excludeRecursion: false,
    injectionGroup: '',
    injectionSecondaryMode: 'any',
    injectionWholeWord: false,
    injectionCaseSensitive: false
  })
  const savedEntryForm = ref('')
  let loadedEntryFingerprint = ''
  const entryTypes = [
    { value: 'general', label: '通用' },
    { value: 'rule', label: '规则' },
    { value: 'style', label: '风格' },
    { value: 'forbidden', label: '禁忌' },
    { value: 'location', label: '地点' },
    { value: 'character', label: '角色' },
    { value: 'organization', label: '组织' },
    { value: 'item', label: '物品' },
    { value: 'lore', label: '设定' },
    { value: 'quest', label: '任务' },
    { value: 'event', label: '事件' }
  ]
  // kind 开放自由输入：已知 11 类 + source（W4 资料条目）只作 datalist 建议；
  // 未知 kind 原样保存，注入端（worldbookContextBuilder）对未知 type 落 general 优先级兜底。
  const entryTypeSuggestions = [...entryTypes.map((type) => type.value), 'source']
  const injectionModes = [
    { value: 'selective', label: '选择触发' },
    { value: 'constant', label: '常量注入' }
  ]
  const entries = computed(() => activeWorldbook.value?.entries || [])
  const availableGroups = computed(() => {
    const pool = new Set()
    for (const group of activeWorldbook.value?.groups || []) {
      const normalized = normalizeGroupName(group)
      if (normalized) pool.add(normalized)
    }
    for (const entry of entries.value) {
      const normalized = normalizeGroupName(entry?.injection?.group)
      if (normalized) pool.add(normalized)
    }
    return Array.from(pool)
  })
  const groupStats = computed(() => {
    const counter = new Map()

    for (const group of activeWorldbook.value?.groups || []) {
      const normalized = normalizeGroupName(group)
      if (!normalized || counter.has(normalized)) continue
      counter.set(normalized, 0)
    }

    for (const entry of entries.value) {
      const group = normalizeGroupName(entry?.injection?.group)
      if (!group) continue
      counter.set(group, (counter.get(group) || 0) + 1)
    }

    return Array.from(counter.entries())
      .map(([name, entryCount]) => ({ name, entryCount }))
      .sort((a, b) => a.name.localeCompare(b.name))
  })
  const filteredEntries = computed(() => {
    const keyword = entrySearch.value.toLowerCase()
    return entries.value.filter((entry) => {
      const matchType = entryTypeFilter.value === 'all' || entry.type === entryTypeFilter.value
      const modeValue = normalizeInjection(entry?.injection).mode
      const matchMode = injectionModeFilter.value === 'all' || modeValue === injectionModeFilter.value
      const groupValue = String(entry?.injection?.group || '').trim()
      const matchGroup = entryGroupFilter.value === 'all'
        || (entryGroupFilter.value === '__none' ? !groupValue : groupValue === entryGroupFilter.value)
      const matchKeyword = !keyword || [
        entry.name,
        entry.content,
        ...(entry.keys || []),
        ...(entry.keysSecondary || [])
      ]
        .map(v => String(v || '').toLowerCase())
        .some(v => v.includes(keyword))

      return matchType && matchMode && matchGroup && matchKeyword
    })
  })
  const selectedEntry = computed(() => {
    return entries.value.find(e => e.id === selectedEntryId.value) || null
  })
  const entryDirty = computed(() => Boolean(
    selectedEntry.value && savedEntryForm.value && JSON.stringify(entryForm) !== savedEntryForm.value
  ))

  watch(() => activeWorldbook.value?.id, () => {
    selectFirstEntry()
    selectedEntryIds.value = []
    groupDraftName.value = ''
    groupRenameTarget.value = ''
    groupMoveTarget.value = ''
    clearGroupMessages()
  }, { immediate: true })

  watch(selectedEntry, (entry, previous) => {
    const sameEntry = entry?.id && entry.id === previous?.id
    if (!entry) resetEntryForm()
    else if (!sameEntry || !entryDirty.value || savingEntry.value) syncEntryForm(entry)
  }, { immediate: true })
  // W3：档案模板/关联区默认展开策略——选中 character 时展开，其余类型收起（可手动开）。

  watch(() => [selectedEntry.value?.id, selectedEntry.value?.type], ([, type]) => {
    entryAdvancedOpen.value = type === 'character'
  })

  watch(entries, (nextEntries) => {
    const idSet = new Set(nextEntries.map(entry => entry.id))
    selectedEntryIds.value = selectedEntryIds.value.filter(id => idSet.has(id))
    if (selectedEntryId.value && !idSet.has(selectedEntryId.value)) {
      selectFirstEntry()
    }
  }, { deep: true })

  watch(availableGroups, (groups) => {
    if (entryGroupFilter.value === 'all' || entryGroupFilter.value === '__none') return
    if (!groups.includes(entryGroupFilter.value)) {
      entryGroupFilter.value = 'all'
    }
  })

  watch(groupStats, (stats) => {
    const names = stats.map(item => item.name)

    if (!names.length) {
      groupRenameSource.value = ''
      groupMoveSource.value = ''
      groupDeleteSource.value = ''
      return
    }

    if (!names.includes(groupRenameSource.value)) {
      groupRenameSource.value = names[0]
    }

    if (!names.includes(groupMoveSource.value)) {
      groupMoveSource.value = names[0]
    }

    if (!names.includes(groupDeleteSource.value)) {
      groupDeleteSource.value = names[0]
    }

    if (!normalizeGroupName(groupMoveTarget.value)) {
      groupMoveTarget.value = names.find(name => name !== groupMoveSource.value) || ''
    }
  }, { immediate: true })

  watch(
    () => [String(route.query.entryId || ''), entries.value.map((entry) => entry.id).join('|'), contextLoading.value],
    async ([entryId]) => {
      requestedEntryMissing.value = false
      if (!entryId || contextLoading.value) return
      if (!entries.value.some((entry) => entry.id === entryId)) {
        // 在正确库里也找不到：明确「已不存在」，保留目录与回程，不冒充目标。
        requestedEntryMissing.value = true
        return
      }
      editorTab.value = 'entries'
      entrySearch.value = ''
      entryTypeFilter.value = 'all'
      injectionModeFilter.value = 'all'
      entryGroupFilter.value = 'all'
      if (!pickEntry(entryId)) return
      await nextTick()
      const target = Array.from(document.querySelectorAll('[data-entry-id]'))
        .find((element) => element.dataset.entryId === entryId)
      target?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    },
    { immediate: true }
  )

  function clampNumber(value, fallback, min, max) {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(max, Math.max(min, parsed))
  }

  function toStringArray(value) {
    if (Array.isArray(value)) {
      return value
        .map(item => String(item || '').trim())
        .filter(Boolean)
    }
    const normalized = String(value || '').trim()
    return normalized ? [normalized] : []
  }

  function inferPreviewInjectionMode(rawEntry, type) {
    const modeText = String(rawEntry?.mode || '').trim().toLowerCase()
    if (rawEntry?.constant === true || modeText === 'constant') return 'constant'
    if (['rule', 'style', 'forbidden'].includes(type)) return 'constant'
    return 'selective'
  }

  function normalizePreview(rawData, fileName) {
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      throw new Error('JSON 结构无效：需要对象根节点')
    }

    const rawEntries = rawData.entries || rawData.entry || {}
    const entryPairs = Array.isArray(rawEntries)
      ? rawEntries.map((entry, idx) => [String(idx), entry])
      : (rawEntries && typeof rawEntries === 'object' ? Object.entries(rawEntries) : [])

    if (!entryPairs.length) {
      throw new Error('未检测到可导入的 entries 数据')
    }

    const previewEntries = entryPairs.map(([uid, entry]) => {
      const keys = toStringArray(entry?.key)
      const keysSecondary = toStringArray(entry?.keysecondary)
      const type = worldStore.guessEntryType(keys, String(entry?.content || ''), String(entry?.comment || uid || ''))
      const mode = inferPreviewInjectionMode(entry, type)
      const group = String(entry?.group || '').trim() || null

      return {
        uid,
        name: String(entry?.comment || keys[0] || uid || tr('未命名条目')),
        type,
        mode,
        group,
        keyCount: keys.length + keysSecondary.length
      }
    })

    const typeCounter = new Map()
    const groupSet = new Set()

    for (const entry of previewEntries) {
      typeCounter.set(entry.type, (typeCounter.get(entry.type) || 0) + 1)
      if (entry.group) groupSet.add(entry.group)
    }

    for (const group of Array.isArray(rawData.groups) ? rawData.groups : []) {
      const normalized = String(group || '').trim()
      if (normalized) groupSet.add(normalized)
    }

    const typeStats = Array.from(typeCounter.entries())
      .map(([type, count]) => ({
        type,
        label: entryTypeLabel(type),
        count
      }))
      .sort((a, b) => b.count - a.count)

    return {
      fileName,
      name: String(rawData.name || rawData.world_name || tr('导入世界书')),
      author: String(rawData.creator || rawData.author || ''),
      entryCount: previewEntries.length,
      groupCount: groupSet.size,
      typeStats,
      previewEntries: previewEntries.slice(0, 10),
      rawData
    }
  }

  function normalizeInjection(injection = {}) {
    const mode = injection?.mode === 'constant' ? 'constant' : 'selective'
    return {
      mode,
      probability: clampNumber(injection?.probability, 100, 0, 100),
      cooldown: clampNumber(injection?.cooldown, 0, 0, 99999),
      depth: clampNumber(injection?.depth, 1, 1, 99),
      excludeRecursion: Boolean(injection?.excludeRecursion),
      group: String(injection?.group || '').trim() || null,
      // R3：激活语义字段（builder 已支持，编辑 UI 补全）
      secondaryMode: injection?.secondaryMode === 'all' ? 'all' : 'any',
      wholeWord: Boolean(injection?.wholeWord),
      caseSensitive: Boolean(injection?.caseSensitive)
    }
  }

  function splitKeywords(input) {
    return String(input || '')
      .split(/[\n,，]/)
      .map(v => v.trim())
      .filter(Boolean)
  }

  function normalizeGroupName(value) {
    return String(value || '').trim()
  }

  function uniqueGroups(groups = []) {
    const result = []
    const seen = new Set()

    for (const group of groups) {
      const normalized = normalizeGroupName(group)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      result.push(normalized)
    }

    return result
  }

  function clearGroupMessages() {
    groupError.value = ''
    groupSuccess.value = ''
  }

  function displayStatus(status) {
    return typeof status === 'string' ? tr(status) : tr(status.message, status.values)
  }

  function setGroupError(message, values = {}) {
    groupError.value = { message, values }
    groupSuccess.value = ''
  }

  function setGroupSuccess(message, values = {}) {
    groupSuccess.value = { message, values }
    groupError.value = ''
  }

  function setTransferError(message, values = {}) {
    importError.value = { message, values }
    transferMessage.value = ''
  }

  function setTransferSuccess(message, values = {}) {
    transferMessage.value = { message, values }
    importError.value = ''
  }

  function getCurrentWorldbookGroups() {
    return uniqueGroups(activeWorldbook.value?.groups || [])
  }

  function getEntryIdsByGroup(groupName) {
    const normalizedGroup = normalizeGroupName(groupName)
    if (!normalizedGroup) return []

    return entries.value
      .filter(entry => normalizeGroupName(entry?.injection?.group) === normalizedGroup)
      .map(entry => entry.id)
  }

  function entryTypeLabel(typeValue) {
    const matched = entryTypes.find(t => t.value === typeValue)
    return tr(matched?.label || typeValue || '通用')
  }

  function entryModeLabel(modeValue) {
    const mode = normalizeInjection({ mode: modeValue }).mode
    const matched = injectionModes.find(item => item.value === mode)
    return tr(matched?.label || '选择触发')
  }

  function syncEntryForm(entry) {
    loadedEntryFingerprint = worldbookEntryEditFingerprint(entry)
    const injection = normalizeInjection(entry?.injection)
    entryForm.name = entry?.name || ''
    entryForm.type = entry?.type || 'general'
    entryForm.keys = (entry?.keys || []).join(', ')
    entryForm.keysSecondary = (entry?.keysSecondary || []).join(', ')
    entryForm.content = entry?.content || ''
    entryForm.injectionMode = injection.mode
    entryForm.injectionProbability = injection.probability
    entryForm.injectionCooldown = injection.cooldown
    entryForm.injectionDepth = injection.depth
    entryForm.excludeRecursion = injection.excludeRecursion
    entryForm.injectionGroup = injection.group || ''
    // R3：激活语义字段回填
    entryForm.injectionSecondaryMode = injection.secondaryMode || 'any'
    entryForm.injectionWholeWord = Boolean(injection.wholeWord)
    entryForm.injectionCaseSensitive = Boolean(injection.caseSensitive)
    savedEntryForm.value = JSON.stringify(entryForm)
  }

  function resetEntryForm() {
    entryForm.name = ''
    entryForm.type = 'general'
    entryForm.keys = ''
    entryForm.keysSecondary = ''
    entryForm.content = ''
    entryForm.injectionMode = 'selective'
    entryForm.injectionProbability = 100
    entryForm.injectionCooldown = 0
    entryForm.injectionDepth = 1
    entryForm.excludeRecursion = false
    entryForm.injectionGroup = ''
  }

  function selectFirstEntry() {
    const first = entries.value[0]
    selectedEntryId.value = first?.id || ''
  }

  function entryName(entryId) {
    return entries.value.find((entry) => entry.id === entryId)?.name || entryId
  }
  const entryRequest = ref(null)

  function onEntryCreated(resources) {
    entryRequest.value = null
    selectedEntryId.value = resources[0].id
  }

  async function createEntry() {
    if (activeWorldbook.value?.storage === 'data-kernel') {
      entryRequest.value = { type: 'entry', worldbookId: activeWorldbook.value.id }
      return
    }
    if (!activeWorldbook.value?.id) return
    const initialGroup = entryGroupFilter.value !== 'all' && entryGroupFilter.value !== '__none'
      ? entryGroupFilter.value
      : null
    const created = await worldStore.addEntry(activeWorldbook.value.id, {
      name: tr('新条目'),
      type: 'general',
      keys: [],
      keysSecondary: [],
      content: '',
      injection: {
        mode: 'selective',
        probability: 100,
        cooldown: 0,
        depth: 1,
        excludeRecursion: false,
        group: initialGroup
      }
    })
    await worldStore.loadWorldbooksIndex()
    if (initialGroup) {
      await persistWorldbookGroups([initialGroup])
    }
    if (created?.id) selectedEntryId.value = created.id
  }
  // 声口双轨合并（写侧）：character 保存时把「stored profile.speech > 正文【标签】反解 >
  // 顶层旧 speechStyle/samples」的合并结果物化进 profile；顶层镜像与 profile.speech 同源
  // 写出、不产生第二真相，仅供存量消费端（narrativeKernel 声口注入、ST 导出 pinax_voice）读。

  function characterVoicePayload(speech, name) {
    const source = speech && typeof speech === 'object' ? speech : {}
    return normalizeNarrativeVoiceProfile({
      speechStyle: source.speechStyle || '',
      samples: Array.isArray(source.samples) ? source.samples : []
    }, name)
  }

  async function saveEntry() {
    if (!activeWorldbook.value?.id || !selectedEntry.value) return
    savingEntry.value = true
    try {
      const normalizedInjection = normalizeInjection({
        mode: entryForm.injectionMode,
        probability: entryForm.injectionProbability,
        cooldown: entryForm.injectionCooldown,
        depth: entryForm.injectionDepth,
        excludeRecursion: entryForm.excludeRecursion,
        group: entryForm.injectionGroup,
        secondaryMode: entryForm.injectionSecondaryMode,
        wholeWord: entryForm.injectionWholeWord,
        caseSensitive: entryForm.injectionCaseSensitive
      })
      const nextName = entryForm.name.trim() || tr('未命名条目')
      // kind 自由输入：未知类型原样保存；空值回落 general
      const nextType = String(entryForm.type || '').trim() || 'general'
      const updates = {
        name: nextName,
        type: nextType,
        keys: splitKeywords(entryForm.keys),
        keysSecondary: splitKeywords(entryForm.keysSecondary),
        content: entryForm.content.trim(),
        injection: normalizedInjection
      }
      if (nextType === 'character') {
        const merged = profileFromEntry(
          { ...selectedEntry.value, name: nextName, content: updates.content },
          selectedEntry.value?.profile?.template || ''
        )
        updates.profile = merged
        Object.assign(updates, characterVoicePayload(merged.speech, nextName))
      }
      await worldStore.updateEntry(activeWorldbook.value.id, selectedEntry.value.id, updates, entryWriteOptions(selectedEntry.value, loadedEntryFingerprint))
      await worldStore.loadWorldbooksIndex()
      if (normalizedInjection.group) {
        await persistWorldbookGroups([normalizedInjection.group])
      }
      workspaceNotice.value = ''
    } catch (error) {
      workspaceNotice.value = error?.message || '条目未能保存，当前输入仍保留。'
    } finally {
      savingEntry.value = false
    }
  }

  async function deleteEntry() {
    if (!activeWorldbook.value?.id || !selectedEntry.value?.id) return
    const ok = window.confirm(tr('确认删除条目「{name}」？', { name: selectedEntry.value.name || tr('未命名条目') }))
    if (!ok) return

    await worldStore.deleteEntry(activeWorldbook.value.id, selectedEntry.value.id)
    await worldStore.loadWorldbooksIndex()
    selectFirstEntry()
  }
  // W3·B2：档案模板保存——profile 落条目；仅在作者显式选「覆盖原文」时才以投影替换
  // content（content 是注入真相，禁默认覆盖）。character 同时把 profile.speech 镜像到
  // 顶层声口字段（同源写出，存量消费端 narrativeKernel/ST 导出继续有供数）。

  async function applyProfileSave({ profile, content, overwrite }) {
    if (!activeWorldbook.value?.id || !selectedEntry.value) return
    savingEntry.value = true
    try {
      const isCharacter = String(selectedEntry.value?.type || '').trim().toLowerCase() === 'character'
      await worldStore.updateEntry(activeWorldbook.value.id, selectedEntry.value.id, {
        profile,
        ...(isCharacter ? characterVoicePayload(profile?.speech, selectedEntry.value.name) : {}),
        ...(overwrite ? { content } : {})
      })
      await worldStore.loadWorldbooksIndex()
      if (selectedEntry.value) syncEntryForm(selectedEntry.value)
    } finally {
      savingEntry.value = false
    }
  }
  // W3·B3：关系双层保存——links=纯 id 层、relations=富关系层由 entryRelations.
  // applyRelationRows 同一实现派生，两层必然一致；tags 承接旧 relations.tags 桶。

  async function applyLinksSave({ links, relations, tags }) {
    if (!activeWorldbook.value?.id || !selectedEntry.value) return
    savingEntry.value = true
    try {
      await worldStore.updateEntry(activeWorldbook.value.id, selectedEntry.value.id, {
        links,
        relations,
        ...(Array.isArray(tags) ? { tags } : {})
      })
      await worldStore.loadWorldbooksIndex()
    } finally {
      savingEntry.value = false
    }
  }

  function onAdvancedToggle(event) {
    entryAdvancedOpen.value = Boolean(event.target?.open)
  }

  function pickEntry(entryId) {
    if (entryId !== selectedEntryId.value && entryDirty.value) {
      workspaceNotice.value = '当前条目还有未保存的修改，请先保存再切换条目。'
      return false
    }
    selectedEntryId.value = entryId
    return true
  }

  function isEntrySelected(entryId) {
    return selectedEntryIds.value.includes(entryId)
  }

  function toggleEntrySelection(entryId, checked) {
    const selected = new Set(selectedEntryIds.value)
    if (checked) selected.add(entryId)
    else selected.delete(entryId)
    selectedEntryIds.value = Array.from(selected)
  }

  function selectAllFilteredEntries() {
    const selected = new Set(selectedEntryIds.value)
    for (const entry of filteredEntries.value) {
      selected.add(entry.id)
    }
    selectedEntryIds.value = Array.from(selected)
  }

  function invertFilteredSelection() {
    const selected = new Set(selectedEntryIds.value)
    for (const entry of filteredEntries.value) {
      if (selected.has(entry.id)) selected.delete(entry.id)
      else selected.add(entry.id)
    }
    selectedEntryIds.value = Array.from(selected)
  }

  function clearEntrySelection() {
    selectedEntryIds.value = []
  }

  async function updateEntriesByIds(entryIds, updater) {
    if (!activeWorldbook.value?.id || !entryIds.length) return

    for (const entryId of entryIds) {
      const entry = entries.value.find(item => item.id === entryId)
      if (!entry) continue
      const payload = updater(entry)
      if (!payload) continue
      await worldStore.updateEntry(activeWorldbook.value.id, entryId, payload)
    }

    await worldStore.loadWorldbooksIndex()
    await worldStore.setActiveWorldbook(activeWorldbook.value.id)
  }

  async function applyBulkMode() {
    if (!selectedEntryIds.value.length) return
    savingEntry.value = true
    try {
      await updateEntriesByIds(selectedEntryIds.value, (entry) => {
        return {
          injection: {
            ...normalizeInjection(entry.injection),
            mode: bulkModeTarget.value
          }
        }
      })
    } finally {
      savingEntry.value = false
    }
  }

  async function applyBulkGroup() {
    if (!selectedEntryIds.value.length) return
    savingEntry.value = true
    try {
      const groupValue = bulkGroupValue.value.trim()
      await updateEntriesByIds(selectedEntryIds.value, (entry) => {
        return {
          injection: {
            ...normalizeInjection(entry.injection),
            group: groupValue || null
          }
        }
      })
      if (groupValue) {
        await persistWorldbookGroups([groupValue])
      }
    } finally {
      savingEntry.value = false
    }
  }

  async function bulkDeleteEntries() {
    if (!activeWorldbook.value?.id || !selectedEntryIds.value.length) return
    const ok = window.confirm(tr('确认批量删除 {count} 条条目？', { count: selectedEntryIds.value.length }))
    if (!ok) return

    savingEntry.value = true
    try {
      const toDelete = [...selectedEntryIds.value]
      for (const entryId of toDelete) {
        await worldStore.deleteEntry(activeWorldbook.value.id, entryId)
      }
      await worldStore.loadWorldbooksIndex()
      await worldStore.setActiveWorldbook(activeWorldbook.value.id)
      selectedEntryIds.value = []
      selectFirstEntry()
    } finally {
      savingEntry.value = false
    }
  }

  async function persistWorldbookGroups(extraGroups = []) {
    const currentGroups = getCurrentWorldbookGroups()
    const nextGroups = uniqueGroups([...currentGroups, ...extraGroups])
    await replaceWorldbookGroups(nextGroups)
  }

  async function replaceWorldbookGroups(nextGroups = []) {
    if (!activeWorldbook.value?.id) return

    const currentGroups = getCurrentWorldbookGroups()
    const resolvedGroups = uniqueGroups(nextGroups)
    const unchanged = resolvedGroups.length === currentGroups.length
      && resolvedGroups.every(group => currentGroups.includes(group))

    if (unchanged) return

    await worldStore.updateWorldbook(activeWorldbook.value.id, {
      groups: resolvedGroups
    })
    await worldStore.loadWorldbooksIndex()
  }

  async function createGroup() {
    const nextGroup = normalizeGroupName(groupDraftName.value)
    if (!nextGroup) {
      setGroupError('请输入分组名称。')
      return
    }

    const exists = groupStats.value.some(group => group.name === nextGroup)
    if (exists) {
      setGroupError('分组「{name}」已存在。', { name: nextGroup })
      return
    }

    groupWorking.value = true
    clearGroupMessages()

    try {
      await persistWorldbookGroups([nextGroup])
      groupDraftName.value = ''
      groupRenameSource.value = nextGroup
      groupMoveSource.value = nextGroup
      groupDeleteSource.value = nextGroup
      setGroupSuccess('已创建分组「{name}」。', { name: nextGroup })
    } catch (error) {
      setGroupError('创建分组失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      groupWorking.value = false
    }
  }

  async function renameGroup() {
    const source = normalizeGroupName(groupRenameSource.value)
    const target = normalizeGroupName(groupRenameTarget.value)

    if (!source) {
      setGroupError('请选择要重命名的分组。')
      return
    }

    if (!target) {
      setGroupError('请输入新的分组名称。')
      return
    }

    if (source === target) {
      setGroupError('新分组名称不能与原名称相同。')
      return
    }

    const targetExists = groupStats.value.some(group => group.name === target)
    const confirmText = targetExists
      ? tr('目标分组「{target}」已存在，重命名将合并条目，是否继续？', { target })
      : tr('确认将分组「{source}」重命名为「{target}」？', { source, target })

    if (!window.confirm(confirmText)) return

    groupWorking.value = true
    clearGroupMessages()

    try {
      const sourceEntryIds = getEntryIdsByGroup(source)
      if (sourceEntryIds.length) {
        await updateEntriesByIds(sourceEntryIds, (entry) => {
          return {
            injection: {
              ...normalizeInjection(entry.injection),
              group: target
            }
          }
        })
      }

      const nextGroups = uniqueGroups([
        ...getCurrentWorldbookGroups().filter(group => group !== source),
        target
      ])
      await replaceWorldbookGroups(nextGroups)

      if (entryGroupFilter.value === source) {
        entryGroupFilter.value = target
      }
      groupRenameSource.value = target
      groupMoveSource.value = target
      groupDeleteSource.value = target
      groupRenameTarget.value = ''

      setGroupSuccess('已重命名分组「{source}」为「{target}」，同步更新 {count} 条条目。', { source, target, count: sourceEntryIds.length })
    } catch (error) {
      setGroupError('重命名分组失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      groupWorking.value = false
    }
  }

  async function migrateGroupEntries() {
    const source = normalizeGroupName(groupMoveSource.value)
    const target = normalizeGroupName(groupMoveTarget.value)

    if (!source) {
      setGroupError('请选择源分组。')
      return
    }

    if (!target) {
      setGroupError('请输入目标分组名称。')
      return
    }

    if (source === target) {
      setGroupError('目标分组不能与源分组相同。')
      return
    }

    const dropSource = groupDropSourceAfterMove.value
    const confirmText = dropSource
      ? tr('确认将「{source}」的条目迁移到「{target}」，并删除源分组？', { source, target })
      : tr('确认将「{source}」的条目迁移到「{target}」并保留源分组？', { source, target })
    if (!window.confirm(confirmText)) return

    groupWorking.value = true
    clearGroupMessages()

    try {
      const sourceEntryIds = getEntryIdsByGroup(source)
      if (sourceEntryIds.length) {
        await updateEntriesByIds(sourceEntryIds, (entry) => {
          return {
            injection: {
              ...normalizeInjection(entry.injection),
              group: target
            }
          }
        })
      }

      const nextGroups = uniqueGroups([
        ...getCurrentWorldbookGroups().filter(group => !(dropSource && group === source)),
        target
      ])
      await replaceWorldbookGroups(nextGroups)

      if (entryGroupFilter.value === source && dropSource) {
        entryGroupFilter.value = target
      }
      groupMoveSource.value = target
      groupDeleteSource.value = dropSource ? target : groupDeleteSource.value

      setGroupSuccess(dropSource ? '已迁移 {count} 条条目到「{target}」，并删除了源分组。' : '已迁移 {count} 条条目到「{target}」。', { count: sourceEntryIds.length, target })
    } catch (error) {
      setGroupError('迁移分组失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      groupWorking.value = false
    }
  }

  async function deleteGroup() {
    const source = normalizeGroupName(groupDeleteSource.value)
    if (!source) {
      setGroupError('请选择要删除的分组。')
      return
    }

    const sourceEntryIds = getEntryIdsByGroup(source)
    const confirmText = sourceEntryIds.length
      ? tr('确认删除分组「{source}」？其中 {count} 条条目的分组将被清空。', { source, count: sourceEntryIds.length })
      : tr('确认删除空分组「{source}」？', { source })
    if (!window.confirm(confirmText)) return

    groupWorking.value = true
    clearGroupMessages()

    try {
      if (sourceEntryIds.length) {
        await updateEntriesByIds(sourceEntryIds, (entry) => {
          return {
            injection: {
              ...normalizeInjection(entry.injection),
              group: null
            }
          }
        })
      }

      const nextGroups = getCurrentWorldbookGroups().filter(group => group !== source)
      await replaceWorldbookGroups(nextGroups)

      if (entryGroupFilter.value === source) {
        entryGroupFilter.value = 'all'
      }
      setGroupSuccess('已删除分组「{source}」，并清空 {count} 条条目的分组。', { source, count: sourceEntryIds.length })
    } catch (error) {
      setGroupError('删除分组失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      groupWorking.value = false
    }
  }

  async function pruneEmptyGroups() {
    const emptyGroups = groupStats.value
      .filter(group => group.entryCount === 0)
      .map(group => group.name)

    if (!emptyGroups.length) {
      setGroupSuccess('没有可清理的空分组。')
      return
    }

    const ok = window.confirm(tr('确认清理 {count} 个空分组？', { count: emptyGroups.length }))
    if (!ok) return

    groupWorking.value = true
    clearGroupMessages()

    try {
      const keepGroups = groupStats.value
        .filter(group => group.entryCount > 0)
        .map(group => group.name)
      await replaceWorldbookGroups(keepGroups)
      setGroupSuccess('已清理 {count} 个空分组。', { count: emptyGroups.length })
    } catch (error) {
      setGroupError('清理空分组失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      groupWorking.value = false
    }
  }

  function setEntryGroup(group) {
    entryForm.injectionGroup = group
  }

  function toggleMigration() {
    migrationOpen.value = !migrationOpen.value
    if (migrationOpen.value) runMigrationScan()
  }

  function runMigrationScan() {
    migrationError.value = ''
    migrationMessage.value = ''
    migrationWorking.value = true
    try {
      migrationScan.value = scanEntriesForMigration(entries.value)
    } finally {
      migrationWorking.value = false
    }
  }

  function duplicateLabel(entryId) {
    const entry = entries.value.find((item) => item.id === entryId)
    if (!entry) return entryId
    const marked = entry.metadata?.duplicateOf ? tr('已标记') : ''
    return marked ? `${entry.name || tr('未命名条目')}（${marked}）` : (entry.name || tr('未命名条目'))
  }

  function duplicateGroupLabel(group) {
    const keep = tr('保留：{name}', { name: entryName(group.keepId) })
    const dupes = tr('重复：{names}', { names: group.duplicateIds.map((id) => duplicateLabel(id)).join(uiLocale === 'en' ? ', ' : '、') })
    return `${keep}；${dupes}`
  }
  // 逐条回填：profileFromEntry 负责【标签】反解 + 顶层旧声口合并；正文与触发词不动

  async function applyMigrationBackfill() {
    if (!activeWorldbook.value?.id || !migrationScan.value?.needsMigration?.length) return
    const ok = window.confirm(tr('对 {count} 个条目执行档案回填？条目正文不会被修改。', { count: migrationScan.value.needsMigration.length }))
    if (!ok) return
    migrationApplying.value = true
    migrationError.value = ''
    try {
      let applied = 0
      for (const entry of migrationScan.value.needsMigration) {
        // 条目可能在确认后被删：逐条复核存在性
        const current = entries.value.find((item) => item.id === entry.id)
        if (!current) continue
        const parsedProfile = profileFromEntry(current, current?.profile?.template || '')
        await worldStore.updateEntry(activeWorldbook.value.id, current.id, { profile: applyMigration(current, parsedProfile).profile })
        applied += 1
      }
      await worldStore.loadWorldbooksIndex()
      runMigrationScan()
      migrationMessage.value = tr('已回填 {count} 个条目的档案。', { count: applied })
    } catch (error) {
      migrationError.value = error?.message || tr('档案回填失败。')
    } finally {
      migrationApplying.value = false
    }
  }
  // 重复条目只打 metadata.duplicateOf 标记（保留方=最早创建）；真删除由用户另行确认

  async function markDuplicateEntries() {
    if (!activeWorldbook.value?.id || !migrationScan.value?.duplicates?.length) return
    migrationApplying.value = true
    migrationError.value = ''
    try {
      const marked = markDuplicates(entries.value)
      const markedById = new Map(marked.map((entry) => [entry.id, entry]))
      let count = 0
      for (const original of entries.value) {
        const next = markedById.get(original.id)
        if (!next || next === original) continue
        if (next.metadata.duplicateOf === original.metadata?.duplicateOf) continue
        await worldStore.updateEntry(activeWorldbook.value.id, original.id, { metadata: { duplicateOf: next.metadata.duplicateOf } })
        count += 1
      }
      await worldStore.loadWorldbooksIndex()
      runMigrationScan()
      migrationMessage.value = tr('已标记 {count} 个重复条目（未删除）。', { count })
    } catch (error) {
      migrationError.value = error?.message || tr('标记重复条目失败。')
    } finally {
      migrationApplying.value = false
    }
  }

  function openImportFilePicker() {
    importError.value = ''
    transferMessage.value = ''
    if (importFileInputRef.value) {
      importFileInputRef.value.value = ''
      importFileInputRef.value.click()
    }
  }

  async function handleImportFileChange(event) {
    const file = event?.target?.files?.[0]
    if (!file) return

    importError.value = ''
    transferMessage.value = ''
    importing.value = true

    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      importPreview.value = normalizePreview(parsed, file.name)
    } catch (error) {
      importPreview.value = null
      setTransferError('导入预览失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      importing.value = false
    }
  }

  function clearImportPreview() {
    importPreview.value = null
    importError.value = ''
  }

  async function confirmImportFromPreview() {
    if (!importPreview.value?.rawData) return

    importing.value = true
    importError.value = ''
    transferMessage.value = ''

    try {
      const created = await worldStore.importFromSillyTavern(importPreview.value.rawData)
      await worldStore.loadWorldbooksIndex()
      if (created?.id) await onWorldbookChange(created.id)
      importPreview.value = null
      setTransferSuccess('导入完成：{name}', { name: created?.name || tr('新建世界书') })
    } catch (error) {
      setTransferError('导入失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      importing.value = false
    }
  }

  function toSafeFilename(input) {
    const cleaned = String(input || '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim()
    return cleaned || 'worldbook'
  }

  async function exportActiveWorldbook() {
    if (!activeWorldbook.value?.id) return

    exporting.value = true
    importError.value = ''
    transferMessage.value = ''

    try {
      const payload = await worldStore.exportToSillyTavern(activeWorldbook.value.id)
      const filename = `${toSafeFilename(activeWorldbook.value.name)}.json`
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(objectUrl)
      setTransferSuccess('导出完成：{name}', { name: filename })
    } catch (error) {
      setTransferError('导出失败：{error}', { error: tr(error?.message || '未知错误') })
    } finally {
      exporting.value = false
    }
  }

  return {
    entrySearch, entryTypeFilter, injectionModeFilter, entryGroupFilter, selectedEntryId,
    selectedEntryIds, bulkModeTarget, bulkGroupValue, importPreview, importError,
    transferMessage, importing, exporting, groupDraftName, groupRenameSource, groupRenameTarget,
    groupMoveSource, groupMoveTarget, groupDeleteSource, groupDropSourceAfterMove, groupWorking,
    groupError, groupSuccess, savingEntry, migrationOpen, migrationScan, migrationWorking,
    migrationApplying, migrationMessage, migrationError, entryAdvancedOpen, onBrowserSelect,
    edgeDialogOpen, edgeDialogFrom, edgeDialogTo, onGraphCreateEdge, onEdgeDialogConfirm,
    requestedEntryMissing, entryForm, entryDirty, entryTypes, entryTypeSuggestions,
    injectionModes, entries, availableGroups, groupStats, filteredEntries, selectedEntry,
    splitKeywords, displayStatus, entryTypeLabel, entryModeLabel, entryName, entryRequest,
    onEntryCreated, createEntry, saveEntry, deleteEntry, applyProfileSave, applyLinksSave,
    onAdvancedToggle, pickEntry, isEntrySelected, toggleEntrySelection, selectAllFilteredEntries,
    invertFilteredSelection, clearEntrySelection, applyBulkMode, applyBulkGroup,
    bulkDeleteEntries, createGroup, renameGroup, migrateGroupEntries, deleteGroup,
    pruneEmptyGroups, setEntryGroup, toggleMigration, runMigrationScan, duplicateGroupLabel,
    applyMigrationBackfill, markDuplicateEntries, openImportFilePicker, handleImportFileChange,
    clearImportPreview, confirmImportFromPreview, exportActiveWorldbook
  }
}
