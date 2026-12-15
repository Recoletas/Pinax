<script setup>
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { tr } from '../../i18n/index.js'
import { useTransientLayer } from '../../composables/useTransientLayer.js'
import { readWorldbookSnapshot, useWorldStore } from '../../stores/worldStore'
import {
  buildAuthoringEntityEntry,
  createAuthoringEntityEntryCommand,
  createAuthoringEntitySelection,
  createAuthoringEntitySelectionReceipt,
  findAuthoringEntitySelectionConflicts
} from '../../services/authoring/authoringEntitySelection.js'
import { generateWritingNames } from '../../services/writing/writingNameGenerator.js'

const props = defineProps({ workspace: { type: Object, required: true } })
const showNameGen = defineModel({ type: Boolean, required: true })
const worldStore = useWorldStore()
const {
  selectedBookId, selectedBookWorldbookId, currentBook, boundWorldbook, boundWorldbookSyncing,
  boundWorldbookSyncReady, bookWorldbookStatus, syncBookWorldbook, openWorldbookMentionDetail,
  openBindingSelect, insertNameEntitySelection
} = props.workspace
const closeButton = ref(null)
const nameStyle = ref('chinese')
const nameCategory = ref('person')
const nameLength = ref('three')
const nameGender = ref('neutral')
const fixedSurname = ref('')
const generatedNames = ref([])
const activeNameEntityMenu = ref('')
const pendingNameEntityCommand = shallowRef(null)
const nameEntityConflicts = ref([])
const nameEntityNotice = ref('')
const nameEntityNoticeKind = ref('')
const nameEntityBusy = ref(false)
const lastNameEntityReceipt = shallowRef(null)
const nameCategoryOptions = [{ value: 'person', label: '人物' }, { value: 'place', label: '地点' }, { value: 'organization', label: '组织' }, { value: 'ability', label: '功法/能力' }, { value: 'item', label: '道具' }]
const activeNameCategoryLabel = computed(() => nameCategoryOptions.find((item) => item.value === nameCategory.value)?.label || '人物')
const nameLanguageOptions = [{ value: 'chinese', label: '中文' }, { value: 'western', label: '西式' }, { value: 'japanese', label: '日式' }]
const nameLengthOptions = [{ value: 'two', label: '二字' }, { value: 'three', label: '三字' }, { value: 'multi', label: '多字' }]
const nameGenderOptions = [{ value: 'male', label: '男名' }, { value: 'female', label: '女名' }, { value: 'neutral', label: '中性' }]
const generatedNameBatches = new Map()
watch(showNameGen, open => { if (open) doGenerateName() }, { immediate: true })
useTransientLayer({
  id: 'authoring-name-generator', isOpen: showNameGen, exclusive: false,
  onClose: closeNameGenerator, initialFocus: () => closeButton.value,
  returnFocus: () => document.querySelector('.writing-page .name-trigger')
})
defineExpose({ close: closeNameGenerator })


function currentNameBatchKey() {
  if (nameCategory.value !== 'person') return nameCategory.value
  return [nameCategory.value, nameStyle.value, nameLength.value, nameGender.value, fixedSurname.value.trim()].join(':')
}
function doGenerateName() {
  if (nameEntityBusy.value) return
  activeNameEntityMenu.value = ''
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  lastNameEntityReceipt.value = null
  const batchKey = currentNameBatchKey()
  const recentBatches = generatedNameBatches.get(batchKey) || []
  const recentValues = [...generatedNameBatches.values()].flat(2)
  const existingNames = (boundWorldbook.value?.entries || []).flatMap((entry) => [entry.name, ...(entry.keys || [])]).filter(Boolean)
  let values = generateWritingNames({
    category: nameCategory.value,
    language: nameStyle.value,
    length: nameLength.value,
    gender: nameGender.value,
    surname: fixedSurname.value,
    exclude: [...recentValues, ...existingNames],
    count: 12
  })
  // 当前分类空间用尽后只清除此筛选组合，不影响其他类型最近十批。
  if (!values.length) {
    generatedNameBatches.delete(batchKey)
    values = generateWritingNames({
      category: nameCategory.value,
      language: nameStyle.value,
      length: nameLength.value,
      gender: nameGender.value,
      surname: fixedSurname.value,
      exclude: existingNames,
      count: 12
    })
  }
  generatedNameBatches.set(batchKey, [...recentBatches, values].slice(-10))
  generatedNames.value = values.map((value) => ({
    value,
    note: ''
  }))
}
function closeNameGenerator({ force = false } = {}) {
  if (nameEntityBusy.value && !force) return
  showNameGen.value = false
  activeNameEntityMenu.value = ''
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
}
function nameEntityCategoryLabel(category) {
  return nameCategoryOptions.find((item) => item.value === category)?.label || '设定'
}
function createNameEntitySelection(item) {
  const value = typeof item === 'object' ? item?.value : item
  const rationale = typeof item === 'object' ? item?.note : ''
  return createAuthoringEntitySelection({
    text: value,
    category: nameCategory.value,
    projectId: selectedBookId.value,
    rationale
  })
}
function selectName(item) {
  if (nameEntityBusy.value || !insertNameEntitySelection(createNameEntitySelection(item))) return false
  closeNameGenerator()
  generatedNames.value = []
  return true
}
function toggleNameEntityMenu(item) {
  if (nameEntityBusy.value) return
  const key = String(item?.value || '')
  activeNameEntityMenu.value = activeNameEntityMenu.value === key ? '' : key
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  lastNameEntityReceipt.value = null
}
function currentNameEntityTarget() {
  const projectId = String(selectedBookId.value || '')
  const worldbookId = String(selectedBookWorldbookId.value || '')
  if (
    !projectId
    || !worldbookId
    || boundWorldbookSyncing.value
    || !boundWorldbookSyncReady()
    || bookWorldbookStatus.value.status !== 'bound'
    || String(currentBook.value?.id || '') !== projectId
    || String(boundWorldbook.value?.id || '') !== worldbookId
  ) return null
  return { projectId, worldbookId, book: currentBook.value, worldbook: boundWorldbook.value }
}
async function requestNameEntityCreation(item) {
  if (nameEntityBusy.value) return false
  const selection = createNameEntitySelection(item)
  const target = currentNameEntityTarget()
  if (!selection || !target) {
    activeNameEntityMenu.value = ''
    nameEntityNoticeKind.value = 'needs-binding'
    nameEntityNotice.value = boundWorldbookSyncing.value ? tr('正在读取当前书的世界书，请稍后再试') : tr('请先为当前书关联世界书')
    return false
  }
  const command = createAuthoringEntityEntryCommand(selection, target)
  if (!command) {
    nameEntityNoticeKind.value = 'error'
    nameEntityNotice.value = tr('当前书或世界书已经变化，请重新选择名称')
    return false
  }
  const conflicts = findAuthoringEntitySelectionConflicts(selection, target.worldbook)
  if (conflicts.length) {
    activeNameEntityMenu.value = ''
    pendingNameEntityCommand.value = command
    nameEntityConflicts.value = conflicts
    nameEntityNotice.value = ''
    nameEntityNoticeKind.value = ''
    nextTick(() => document.querySelector('.quick-name-conflict')?.scrollIntoView({ block: 'nearest' }))
    return false
  }
  return persistNameEntityCommand(command)
}
async function persistNameEntityCommand(command) {
  if (nameEntityBusy.value || command?.kind !== 'create-worldbook-entry') return false
  const target = currentNameEntityTarget()
  if (!target || target.projectId !== command.projectId || target.worldbookId !== command.worldbookId) {
    nameEntityNoticeKind.value = 'error'
    nameEntityNotice.value = tr('当前书或世界书已经变化，本次没有写入')
    return false
  }
  if (!command.allowDuplicate) {
    const liveConflicts = findAuthoringEntitySelectionConflicts(command.selection, target.worldbook)
    if (liveConflicts.length) {
      pendingNameEntityCommand.value = command
      nameEntityConflicts.value = liveConflicts
      nextTick(() => document.querySelector('.quick-name-conflict')?.scrollIntoView({ block: 'nearest' }))
      return false
    }
  }
  const entryDraft = buildAuthoringEntityEntry(command)
  if (!entryDraft) return false
  nameEntityBusy.value = true
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  let entry = null
  let recovered = false
  try {
    entry = await worldStore.addEntry(command.worldbookId, entryDraft)
  } catch (error) {
    // 条目正文写成功、索引保存失败时 addEntry 会抛错。按一次性 selection ID
    // 从持久化快照对账，避免作者重试造成第二个同名条目。
    const snapshot = readWorldbookSnapshot(command.worldbookId)
    entry = (snapshot?.entries || []).find((candidate) => (
      String(candidate?.metadata?.authoringSelectionId || '') === String(command.selection.id)
    )) || null
    recovered = Boolean(entry)
    if (!entry) {
      nameEntityNoticeKind.value = 'error'
      nameEntityNotice.value = error?.message || tr('世界书条目创建失败，请稍后重试')
      nameEntityBusy.value = false
      return false
    }
  }
  const receipt = createAuthoringEntitySelectionReceipt(command, { entry })
  lastNameEntityReceipt.value = receipt
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  activeNameEntityMenu.value = ''
  const stillCurrent = (
    String(selectedBookId.value || '') === command.projectId
    && String(selectedBookWorldbookId.value || '') === command.worldbookId
    && String(currentBook.value?.id || '') === command.projectId
  )
  let refreshed = false
  if (stillCurrent) {
    try {
      const synced = await syncBookWorldbook(currentBook.value, selectedBookId.value)
      refreshed = Boolean((synced?.entries || []).some((candidate) => String(candidate?.id || '') === String(entry.id)))
    } catch {
      refreshed = false
    }
  }
  nameEntityNoticeKind.value = 'success'
  nameEntityNotice.value = refreshed
    ? tr('已建为{value0}条目{value1}', { value0: nameEntityCategoryLabel(command.selection.entityKind), value1: recovered ? '，写入已恢复' : '' })
    : tr('条目已创建，将在重新打开世界书后显示')
  nameEntityBusy.value = false
  return true
}
function cancelNameEntityConflict() {
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
}
function confirmDuplicateNameEntity() {
  const pending = pendingNameEntityCommand.value
  if (!pending) return false
  const command = createAuthoringEntityEntryCommand(pending.selection, {
    projectId: pending.projectId,
    worldbookId: pending.worldbookId,
    allowDuplicate: true
  })
  return persistNameEntityCommand(command)
}
function reuseNameEntityConflict(conflict) {
  const command = pendingNameEntityCommand.value
  if (!command || !conflict?.entryId) return false
  lastNameEntityReceipt.value = createAuthoringEntitySelectionReceipt(command, {
    entry: { id: conflict.entryId },
    reused: true
  })
  closeNameGenerator({ force: true })
  nextTick(() => openWorldbookMentionDetail(conflict.entryId))
  return true
}
function openCreatedNameEntityEntry() {
  const entryId = lastNameEntityReceipt.value?.entryId
  if (!entryId) return
  closeNameGenerator({ force: true })
  nextTick(() => openWorldbookMentionDetail(entryId))
}
function openNameWorldbookBinding() {
  closeNameGenerator({ force: true })
  nextTick(openBindingSelect)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="showNameGen" class="quick-name-backdrop" @mousedown.self="closeNameGenerator">
      <section class="quick-name-workbench" :class="{ 'is-compact': nameCategory !== 'person' }" role="dialog" aria-modal="true" aria-labelledby="quick-name-title" @click.stop>
        <header class="quick-name-head">
          <div><h2 id="quick-name-title">{{ tr('快速取名') }}</h2><p>{{ tr('点名称只插入正文；建为条目需要单独确认。') }}</p></div>
          <button type="button" ref="closeButton" class="quick-name-close" :aria-label="tr(&quot;关闭快速取名&quot;)" :disabled="nameEntityBusy" @click="closeNameGenerator">×</button>
        </header>
        <div class="quick-name-body">
          <div class="quick-name-filters">
            <div class="quick-name-filter quick-name-filter--category"><span>{{ tr('类型') }}</span><div role="group" :aria-label="tr(&quot;名称类型&quot;)"><button v-for="item in nameCategoryOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameCategory === item.value }" @click="nameCategory = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
            <template v-if="nameCategory === 'person'">
              <div class="quick-name-filter"><span>{{ tr('语言') }}</span><div role="group" :aria-label="tr(&quot;名字语言&quot;)"><button v-for="item in nameLanguageOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameStyle === item.value }" @click="nameStyle = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
              <div class="quick-name-filter"><span>{{ tr('字数') }}</span><div role="group" :aria-label="tr(&quot;名字字数&quot;)"><button v-for="item in nameLengthOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameLength === item.value }" @click="nameLength = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
              <div class="quick-name-filter"><span>{{ tr('性别') }}</span><div role="group" :aria-label="tr(&quot;名字性别&quot;)"><button v-for="item in nameGenderOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameGender === item.value }" @click="nameGender = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
              <div v-if="nameStyle === 'chinese'" class="quick-name-filter quick-name-filter--surname"><label for="quick-name-surname">{{ tr('指定姓氏') }}</label><input id="quick-name-surname" v-model.trim="fixedSurname" maxlength="2" :placeholder="tr(&quot;可不填&quot;)" :disabled="nameEntityBusy" @input="doGenerateName" /></div>
            </template>
          </div>
          <div class="quick-name-results" aria-live="polite">
            <div v-for="item in generatedNames" :key="item.value" class="quick-name-result" :class="{ 'is-menu-open': activeNameEntityMenu === item.value }">
              <button class="quick-name-result__insert" type="button" :aria-label="tr('插入{value0}', { value0: item.value })" @click="selectName(item)">
                <strong>{{ item.value }}</strong>
              </button>
              <button
                class="quick-name-result__more"
                type="button"
                :aria-label="tr('{value0}更多操作', { value0: item.value })"
                :aria-expanded="(activeNameEntityMenu === item.value).toString()"
                @click.stop="toggleNameEntityMenu(item)"
              >···</button>
              <div v-if="activeNameEntityMenu === item.value" class="quick-name-result__menu" role="menu" @click.stop>
                <button type="button" role="menuitem" data-test="create-name-entity" :aria-label="tr('建为{value0}条目', { value0: activeNameCategoryLabel })" @click="requestNameEntityCreation(item)"><span aria-hidden="true">＋</span>{{ tr('建为{activeNameCategoryLabel}条目', { activeNameCategoryLabel: activeNameCategoryLabel }) }}</button>
              </div>
            </div>
          </div>
          <section v-if="pendingNameEntityCommand && nameEntityConflicts.length" class="quick-name-conflict" :aria-label="tr(&quot;同名条目处理&quot;)">
            <div><strong>{{ tr('“{text}”已有同名条目', { text: pendingNameEntityCommand.selection.text }) }}</strong><span>{{ tr('请选择查看已有，或明确仍然新建。') }}</span></div>
            <div class="quick-name-conflict__matches">
              <button v-for="conflict in nameEntityConflicts" :key="conflict.entryId" type="button" @click="reuseNameEntityConflict(conflict)">{{ tr('查看已有 · {name}', { name: conflict.name }) }}</button>
            </div>
            <div class="quick-name-conflict__actions"><button type="button" @click="cancelNameEntityConflict">{{ tr('取消') }}</button><button type="button" class="is-primary" :disabled="nameEntityBusy" @click="confirmDuplicateNameEntity">{{ tr('仍然新建') }}</button></div>
          </section>
          <div v-if="nameEntityNotice" class="quick-name-notice" :class="`is-${nameEntityNoticeKind}`" role="status">
            <span>{{ nameEntityNotice }}</span>
            <button v-if="nameEntityNoticeKind === 'needs-binding'" type="button" @click="openNameWorldbookBinding">{{ tr('去关联') }}</button>
            <button v-else-if="lastNameEntityReceipt" type="button" @click="openCreatedNameEntityEntry">{{ tr('查看条目') }}</button>
          </div>
        </div>
        <footer class="quick-name-foot"><span>{{ nameEntityBusy ? tr('正在创建条目…') : tr('{value0} · {value1} 个候选', { value0: activeNameCategoryLabel, value1: generatedNames.length }) }}</span><button type="button" :disabled="nameEntityBusy" @click="doGenerateName">{{ tr('换一批') }}</button></footer>
      </section>
    </div>
  </Teleport>
</template>
