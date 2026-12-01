<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { loadWritingBooks } from '../../services/writing/writingBooksRepository.js'
import { tr } from '../../i18n/index.js'
import { useComposableWorkspace } from '../../composables/useComposableWorkspace.js'
import { createDirectory, readDirectory, saveDirectory, directoryRows, directoryResourceKey, moveDirectoryRow, DIRECTORY_PREFIX } from '../../services/workspace/projectDirectory.js'
import { listNarrativeAssets, subscribeNarrativeAssets } from '../../services/media/narrativeAssets.js'
import { writingChapterRowLabel, chapterTitleOrdinal } from '../../services/writing/writingChapterLabels.js'
// 章节行拆成“序号 | 标题”两列，统一作者标题里全角空格/无空格的混用。
const CHAPTER_ORDINAL_PATTERN = /^(第\s*[零〇一二三四五六七八九十百千万两0-9０-９]+\s*[章回节卷]|chapter\s+(?:\d+|[ivxlcdm]+)\b)[\s\u3000:：·.、-]*/iu
function chapterNameParts(title) {
  const text = String(title || '')
  const match = text.match(CHAPTER_ORDINAL_PATTERN)
  if (!match || match[0].length >= text.length) return { ordinal: '', name: text }
  return { ordinal: match[1].replace(/\s+/gu, ''), name: text.slice(match[0].length) }
}
import { isMachineLedgerEntry } from '../../services/worldbook/entryTableColumns.js'
import WorkbenchIcon from './WorkbenchIcon.vue'
import { listComicPages, createComicPage, saveComicPage } from '../../services/media/comicPageStore.js'

const props = defineProps({ bookId: { type: String, required: true }, chapters: { type: Array, default: () => [] }, ideas: { type: Array, default: () => [] }, worldbook: { type: Object, default: null }, activeChapterId: { type: String, default: '' }, activeChapterTitle: { type: String, default: '' }, deleteChapters: { type: Function, default: null }, reorderChapters: { type: Function, default: null }, activeIdeaId: { type: String, default: '' }, beforeOpen: { type: Function, default: null }, createResource: { type: Function, default: null }, refreshWorldbook: { type: Function, default: null } })
const emit = defineEmits(['manage-worldbook', 'import-chapter'])
const DirectoryCreateDialog = defineAsyncComponent(() => import('./DirectoryCreateDialog.vue'))
const creation = ref(null)
const router = useRouter()
const projects = ref([])
const host = useComposableWorkspace()
const directory = ref(createDirectory())
const error = ref('')
const loadFailed = ref(false)
const query = ref('')
const filter = ref('')
const filterOpen = ref(false)
const selectedKey = ref('')
const focusedKey = ref('')
const batchKeys = ref(new Set())
const batchMode = ref(false)
let batchAnchor = ''
const batchChapters = computed(() => rows.value.filter(row => batchKeys.value.has(row.key) && row.resource?.type === 'chapter'))
const closed = ref(new Set())
let knownCategories = new Set()
const tree = ref(null)
const opening = ref(false)
const toolsOpen = ref(false)
const folderDraft = ref(null)
const renameKey = ref('')
const toolsMode = ref('menu')
const newMenuOpen = ref(false)
const submenuLeft = ref(false)
const dragged = ref(null)
const dropHint = ref(null)
let expandTimer = null
const newName = ref('')
const rename = ref('')
const destination = ref('')
const linkTarget = ref('')
const linkQuery = ref('')
const toolsPanel = ref(null)
const toolsPosition = ref({})
let toolsTrigger = null
const viewStorageKey = () => `pinax-directory-view:v1:${props.bookId}`
const comics = ref([])
const assets = ref([])
const reloadAssets = () => { comics.value = listComicPages({ projectId: props.bookId }); assets.value = listNarrativeAssets({ projectId: props.bookId }) }
const unsubscribe = subscribeNarrativeAssets(reloadAssets)
const resource = (type, id, extra = {}) => ({ type, id: String(id), bookId: props.bookId, worldbookId: ['entry', 'source'].includes(type) ? String(props.worldbook?.id || '') : '', ...extra })
const sourceMirror = source => (props.worldbook?.entries || []).find(entry => entry.type === 'source' && String(entry.metadata?.sourceDocumentId || entry.id) === String(source.id))
const catalog = computed(() => [
  ...(props.worldbook?.id ? [{ title: '世界地图', label: '地图', icon: 'map', folder: 'settings', order: -1, resource: resource('map-editor', '', { worldbookId: String(props.worldbook.id) }) }] : []),
  { title: '项目文档', label: '文档', icon: 'sources', folder: 'sources', readonly: true, resource: resource('sources', 'project-documents', { sourcesView: 'files' }) },
  ...props.chapters.map((item, index) => ({ title: writingChapterRowLabel(index, String(item.id) === props.activeChapterId ? props.activeChapterTitle : item.title), label: '章节', icon: 'chapter', folder: 'manuscript', resource: resource('chapter', item.id) })),
  ...props.ideas.map(item => ({ title: item.title || '未命名构思', label: '构思', icon: 'idea', folder: 'ideas', resource: resource('exploration', item.id) })),
  ...(props.worldbook?.entries || []).filter(item => !isMachineLedgerEntry(item) && !(item.type === 'source' && (props.worldbook?.sourceDocuments || []).some(source => String(source.id) === String(item.metadata?.sourceDocumentId || item.id)))).map(item => ({ title: item.name || item.title || '未命名设定', settingType: item.type, label: ({ character: '人物', location: '地点', organization: '组织', event: '事件', rule: '规则', item: '物品', lore: '背景', style: '文风', source: '来源' })[item.type] || '设定', icon: ({ character: 'character-file', location: 'location-file', organization: 'organization-file', event: 'event-file', source: 'source-file' })[item.type] || 'setting-file', folder: item.type === 'source' ? 'sources' : 'settings', readonly: item.type === 'source', resource: resource('entry', item.id) })),
  ...(props.worldbook?.sourceDocuments || []).map(item => ({ aliases: sourceMirror(item) ? [directoryResourceKey(resource('entry', sourceMirror(item).id))] : [], title: sourceMirror(item)?.name || item.title || '未命名资料', label: '资料', icon: 'source-file', folder: 'sources', readonly: true, resource: resource('source', item.id, { contentHash: item.contentHash || '' }) })),
  ...comics.value.map(item => ({ title: item.title, label: '漫画', icon: 'comics', folder: 'comics', resource: resource('comic', item.id) })),
  ...assets.value.map(item => ({ title: item.title || '未命名素材', label: item.kind === 'reference-image' || item.mediaAssetId ? '图片' : '素材', icon: 'image', folder: 'assets', readonly: true, resource: resource('asset', item.id) }))
])
const rows = computed(() => directoryRows(directory.value, catalog.value, { worldbook: props.worldbook }))
const chosen = computed(() => rows.value.find(row => row.key === selectedKey.value))
const filtering = computed(() => Boolean(query.value.trim() || filter.value))
const visible = computed(() => {
  const all = rows.value
  if (filtering.value) return all.filter(row => !row.folder && (!filter.value || (filter.value === 'source' ? row.readonly && ['source', 'entry'].includes(row.resource.type) : filter.value === 'entry' ? row.resource.type === 'entry' && !row.readonly : row.resource.type === filter.value)) && `${row.title} ${row.label} ${row.path}`.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).map(row => ({ ...row, depth: 0 }))
  const result = []
  function walk(parentId, depth) {
    for (const row of all.filter(item => item.parentId === parentId).sort((a, b) => a.order - b.order || Number(b.folder || false) - Number(a.folder || false))) {
      result.push({ ...row, depth })
      if (row.folder && !closed.value.has(row.id)) walk(row.id, depth + 1)
    }
  }
  walk('', 0); return result
})
const treeRows = computed(() => {
  const list = [...visible.value]
  if (!folderDraft.value) return list
  const parentIndex = list.findIndex(row => row.folder && row.id === folderDraft.value.parentId)
  const parent = list[parentIndex]
  list.splice(parent ? parentIndex + 1 : list.length, 0, { key: 'pending-folder', pending: true, depth: parent ? parent.depth + 1 : 0 })
  return list
})
const selectedKeys = computed(() => new Set([selectedKey.value, ...(chosen.value?.aliases || [])]))
const links = computed(() => directory.value.links.filter(link => selectedKeys.value.has(link.from) || selectedKeys.value.has(link.to)).map(link => {
  const incoming = selectedKeys.value.has(link.to)
  const key = incoming ? link.from : link.to
  return { link, incoming, row: rows.value.find(row => row.key === key || row.aliases?.includes(key)) }
}))
const linkOptions = computed(() => rows.value.filter(row => !row.folder && row.key !== selectedKey.value && `${row.title} ${row.label} ${row.path}`.toLocaleLowerCase().includes(linkQuery.value.trim().toLocaleLowerCase())))
const destinations = computed(() => rows.value.filter(row => {
  if (!row.folder || row.virtual) return false
  let current = row
  while (current) {
    if (current.key === selectedKey.value) return false
    current = rows.value.find(item => item.folder && item.id === current.parentId)
  }
  return true
}))
const activeKey = computed(() => {
  const active = host?.state.hidden ? null : host?.state.views.find(view => view.id === host.state.mainModuleId)
  if (active?.resource?.type === 'settings-editor' && active.resource.entryId) return directoryResourceKey(resource('entry', active.resource.entryId))
  if (active?.resource.type === 'comic-editor' && active.resource.pageId) return directoryResourceKey(resource('comic', active.resource.pageId))
  if (active?.resource.type === 'home') return ''
  if (active && !['chapter', 'exploration'].includes(active.resource.type)) return directoryResourceKey(active.resource)
  return directoryResourceKey(resource(props.activeIdeaId ? 'exploration' : 'chapter', props.activeIdeaId || props.activeChapterId))
})
watch([activeKey, rows], ([key, items]) => {
  let parent = items.find(row => row.key === key || row.aliases?.includes(key))?.parentId
  while (parent) { closed.value.delete(parent); parent = items.find(folder => folder.folder && folder.id === parent)?.parentId }
}, { flush: 'post' })
function isActiveRow(row) { return row.key === activeKey.value || row.aliases?.includes(activeKey.value) }
function reload() {
  projects.value = loadWritingBooks()
  try { directory.value = readDirectory(props.bookId); loadFailed.value = false; error.value = '' } catch (cause) { loadFailed.value = true; error.value = cause.message || '目录无法读取，原记录已保留。' }
  reloadAssets()
}
watch(() => props.bookId, () => { query.value = ''; filter.value = ''; filterOpen.value = false; selectedKey.value = ''; focusedKey.value = ''; batchKeys.value = new Set(); batchMode.value = false; batchAnchor = '';  toolsOpen.value = false; folderDraft.value = null; renameKey.value = ''; endDrag(); directory.value = createDirectory(); reload(); restoreView() }, { immediate: true })
watch(chosen, row => { rename.value = row?.title || ''; destination.value = ownerParent(row?.parentId || ''); linkTarget.value = ''; linkQuery.value = '' })
function restoreView() {
  try {
    const value = JSON.parse(localStorage.getItem(viewStorageKey()))
    knownCategories = new Set(Array.isArray(value?.categoryGroups) ? value.categoryGroups : [])
    const saved = Array.isArray(value?.closed) ? value.closed.filter(id => typeof id === 'string' && (id.startsWith('worldbook-category:') || rows.value.some(folder => folder.folder && folder.id === id))) : []
    closed.value = new Set([...saved, ...(!value?.groupedDefault ? rows.value.filter(folder => folder.folder && folder.id !== 'manuscript').map(folder => folder.id) : [])])
  } catch { knownCategories = new Set(); closed.value = new Set() /* Display preferences never block access to original content. */ }
  initializeCategories(rows.value)
}
function initializeCategories(items) {
  const added = items.filter(row => row.virtual && !knownCategories.has(row.id))
  if (!added.length) return
  added.forEach(row => knownCategories.add(row.id))
  closed.value = new Set([...closed.value, ...added.map(row => row.id)])
}
watch(rows, initializeCategories, { flush: 'sync' })
watch(closed, value => {
  try { localStorage.setItem(viewStorageKey(), JSON.stringify({ groupedDefault: true, closed: [...value], categoryGroups: [...knownCategories] })) } catch { /* Directory content uses its own explicit save errors. */ }
}, { deep: true, flush: 'sync' })
async function showTools(row, event) {
  if (opening.value) return
  if (!batchKeys.value.has(row.key)) batchKeys.value = new Set(row.resource?.type === 'chapter' ? [row.key] : [])
  select(row); toolsTrigger = event.currentTarget
  toolsMode.value = 'menu'; newMenuOpen.value = false
  const rect = toolsTrigger.getBoundingClientRect()
  const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY)
  const left = Math.max(8, Math.min(pointer ? event.clientX : rect.left, window.innerWidth - 248))
  const top = Math.max(8, Math.min(pointer ? event.clientY : rect.bottom + 4, window.innerHeight - 290))
  submenuLeft.value = left + 240 + 172 > window.innerWidth
  toolsPosition.value = { zoom: 1 / (Number(getComputedStyle(document.body).zoom) || 1), left: `${left}px`, top: `${top}px`, maxHeight: `${window.innerHeight - top - 8}px` }
  toolsOpen.value = true
  await nextTick(); toolsPanel.value?.querySelector('[role="menuitem"]')?.focus()
}
function closeTools(restoreFocus = false) {
  toolsOpen.value = false; newMenuOpen.value = false
  if (restoreFocus && toolsTrigger?.isConnected) toolsTrigger.focus()
}
function previewNewMenu() { if (window.matchMedia('(hover: hover) and (min-width: 601px)').matches) void openNewMenu() }
async function openNewMenu(focus = false) {
  newMenuOpen.value = true
  if (focus) { await nextTick(); toolsPanel.value?.querySelector('.directory-new-menu button:not(.directory-menu-back):not(:disabled)')?.focus() }
}
function menuKeys(event) {
  if (event.key === 'ArrowLeft' && newMenuOpen.value) {
    event.preventDefault(); newMenuOpen.value = false; toolsPanel.value?.querySelector('[aria-haspopup="menu"]')?.focus(); return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const scope = event.target.closest('[role="menu"]')
  if (!scope) return
  const items = [...scope.querySelectorAll('[role="menuitem"]')].filter(item => !item.disabled && item.getClientRects().length && item.closest('[role="menu"]') === scope)
  if (!items.length) return
  event.preventDefault()
  const index = items.indexOf(document.activeElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
  items[next]?.focus()
}
async function showDetail(mode) {
  toolsMode.value = mode; newMenuOpen.value = false
  toolsPosition.value = { ...toolsPosition.value, left: `${Math.max(8, Math.min(parseFloat(toolsPosition.value.left), window.innerWidth - 316))}px` }
  await nextTick(); toolsPanel.value?.querySelector('input, select')?.focus()
}
function outsideTools(event) { if (toolsOpen.value && !toolsPanel.value?.contains(event.target) && !toolsTrigger?.contains(event.target)) closeTools() }
function scrollTools(event) { if (toolsOpen.value && !toolsPanel.value?.contains(event.target)) closeTools() }
function dismissTools(event) { if (event.key === 'Escape' && toolsOpen.value) { event.preventDefault(); closeTools(true) } }
window.addEventListener('pointerdown', outsideTools)
window.addEventListener('keydown', dismissTools)
window.addEventListener('resize', closeTools)
window.addEventListener('scroll', scrollTools, true)
onBeforeUnmount(() => { window.removeEventListener('pointerdown', outsideTools); window.removeEventListener('keydown', dismissTools); window.removeEventListener('resize', closeTools); window.removeEventListener('scroll', scrollTools, true); endDrag() })
function changed(event) { if (event.detail?.bookId === props.bookId || event.key === DIRECTORY_PREFIX + props.bookId || event.type === 'pinax-comic-pages-changed' || event.key === 'comic_pages_v1') reload() }
window.addEventListener('pinax-comic-pages-changed', changed)
window.addEventListener('pinax-project-directory-changed', changed)
window.addEventListener('storage', changed)
onBeforeUnmount(() => { unsubscribe(); window.removeEventListener('pinax-comic-pages-changed', changed); window.removeEventListener('pinax-project-directory-changed', changed); window.removeEventListener('storage', changed) })
function mutate(next) {
  if (loadFailed.value) return false
  const previous = directory.value
  try {
    directory.value = saveDirectory(props.bookId, previous, next)
    const all = directoryRows(directory.value, catalog.value, { worldbook: props.worldbook })
    const chapterIds = []
    function walk(parentId) {
      for (const row of all.filter(item => item.parentId === parentId).sort((a, b) => a.order - b.order)) {
        if (row.folder) walk(row.id)
        else if (row.resource?.type === 'chapter') chapterIds.push(row.resource.id)
      }
    }
    walk('')
    if (props.reorderChapters && props.reorderChapters(chapterIds) === false) {
      directory.value = saveDirectory(props.bookId, directory.value, previous)
      throw new Error('章节顺序未能保存，已恢复目录顺序。')
    }
    error.value = ''; return true
  } catch (cause) { error.value = cause.message || '目录未能保存，请重试。'; return false }
}
async function selectProject(event) {
  const bookId = event.target.value
  event.target.value = props.bookId
  if (opening.value || bookId === props.bookId) return
  const book = projects.value.find(item => String(item.id) === bookId)
  if (!book) return
  opening.value = true
  try {
    if (props.beforeOpen && await props.beforeOpen() === false) { error.value = host.state.notice || '请先保存当前修改。'; return }
    await router.push({ name: 'authoring', query: { bookId, ...(book.chapters?.[0]?.id ? { chapterId: String(book.chapters[0].id) } : {}) } })
  } catch (cause) { error.value = cause.message || '未能切换作品。' }
  finally { opening.value = false }
}
function toggle(row) { const next = new Set(closed.value); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); closed.value = next }
function select(row) { selectedKey.value = row.key; focusedKey.value = row.key }
function leaveBatchMode() {
  batchMode.value = false
  batchKeys.value = new Set()
  batchAnchor = ''
}
function enterBatchMode() {
  batchMode.value = true
  batchKeys.value = new Set(chosen.value?.resource?.type === 'chapter' ? [chosen.value.key] : [])
  batchAnchor = chosen.value?.key || ''
  closeTools()
}
function pickChapter(row, event) {
  if (row.resource?.type !== 'chapter') return open(row)
  const modifier = event.ctrlKey || event.metaKey || event.shiftKey
  if (!batchMode.value && !modifier) {
    batchKeys.value = new Set()
    batchAnchor = row.key
    return open(row)
  }
  const next = new Set(batchKeys.value)
  if (!batchMode.value && chosen.value?.resource?.type === 'chapter') next.add(chosen.value.key)
  batchMode.value = true
  if (event.shiftKey && batchAnchor) {
    const list = visible.value
    const a = list.findIndex(item => item.key === batchAnchor), b = list.findIndex(item => item.key === row.key)
    if (a >= 0 && b >= 0) for (const item of list.slice(Math.min(a, b), Math.max(a, b) + 1)) if (item.resource?.type === 'chapter') next.add(item.key)
  } else {
    if (next.has(row.key)) next.delete(row.key); else next.add(row.key)
    batchAnchor = row.key
  }
  batchKeys.value = next
  select(row)
}
async function removeSelectedChapters() {
  const targets = batchChapters.value.map(row => row.resource.id)
  if (opening.value || !targets.length || !props.deleteChapters) return
  if (!window.confirm(tr('删除选中的 {count} 个章节？此操作会删除正文。', { count: targets.length }))) return
  opening.value = true
  try {
    if (await props.deleteChapters(targets) === false) error.value = tr('部分章节未能删除，请检查当前文稿及存储状态')
    batchKeys.value = new Set([...batchKeys.value].filter(key => rows.value.some(row => row.key === key)))
    if (!batchKeys.value.size) leaveBatchMode()
    closeTools()
  } catch (cause) { error.value = cause.message }
  finally { opening.value = false }
}
async function open(row, group = 'main') {
  select(row)
  if (row.folder) { toggle(row); return }
  if (opening.value) return
  const bookId = props.bookId
  opening.value = true; error.value = ''
  try {
    if (props.beforeOpen && await props.beforeOpen() === false || !await host.prepareOpen(group)) { error.value = host.state.notice || '请先处理当前文稿的保存或待确认内容。'; return }
    if (props.bookId !== bookId || !rows.value.some(item => item.key === row.key)) return
    const ref = row.resource.type === 'comic' ? { type: 'comic-editor', bookId, pageId: row.resource.id } : row.resource.type === 'entry' && !row.readonly ? { ...row.resource, type: 'settings-editor', id: '', entryId: row.resource.id, settingsView: 'detail', settingsCategory: '', focusEntry: true, entryRequestId: crypto.randomUUID() } : row.resource
    if (!await host.openAt(ref, group)) error.value = host.state.notice || '未能打开，请先处理当前修改。'
    else { host.state.directoryOpen = false; closeTools() }
  } catch (cause) { error.value = cause.message || '未能打开，当前内容已保留。' }
  finally { opening.value = false }
}
function creationParent(folderId) {
  if (chosen.value) { const parent = chosen.value.folder ? chosen.value.id : chosen.value.parentId; return rows.value.find(row => row.folder && row.id === parent)?.virtual ? 'settings' : parent }
  return directory.value.folders.some(folder => folder.id === folderId) ? folderId : ''
}
/** 导入章节：与「导入资料」同一套选文件逻辑，换成往当前作品建章节的出口。 */
async function requestChapterImport() {
  if (opening.value) return
  closeTools()
  emit('import-chapter')
}

async function createContent(type) {
  if (opening.value || (type !== 'comic' && !props.createResource)) return
  const bookId = props.bookId
  const parentId = creationParent(type === 'comic' ? 'comics' : type === 'chapter' ? 'manuscript' : 'ideas')
  closeTools()
  opening.value = true
  try {
    if (props.beforeOpen && await props.beforeOpen() === false || !await host.prepareOpen('main')) { error.value = host.state.notice || '请先保存当前修改。'; return }
    if (props.bookId !== bookId) return
    const page = type === 'comic' ? saveComicPage(createComicPage({ projectId: bookId, title: '新漫画页', panels: Array.from({ length: 4 }, (_, index) => ({ order: index + 1, visual: '' })) })) : null
    if (page) reloadAssets()
    const ref = page ? resource('comic', page.id) : await props.createResource(type)
    if (props.bookId !== bookId) return
    if (!ref) { error.value = '未能新建，请先处理当前文稿。'; return }
    await nextTick()
    const row = rows.value.find(item => item.key === directoryResourceKey(ref))
    if (row) {
      const saved = move(row, parentId, rows.value.length + 1)
      select(row); reveal(rows.value.find(item => item.key === row.key) || row)
      if (!saved) error.value = `内容已新建，但归档未成功。${error.value}`
    }
    if (type === 'comic') { if (!await host.openAt({ type: 'comic-editor', bookId, pageId: ref.id }, 'main')) error.value = '漫画页已保存，可从目录重新打开。' }
    else host.showPrimary()
    host.state.directoryOpen = false
  } catch (cause) { error.value = cause.message || '未能新建，请重试。' } finally { opening.value = false }
}
async function openCollection(type) {
  if (opening.value) return
  const bookId = props.bookId
  const worldbookId = String(props.worldbook?.id || '')
  opening.value = true; error.value = ''
  try {
    if (props.beforeOpen && await props.beforeOpen() === false || !await host.prepareOpen('main')) { error.value = host.state.notice || '请先保存当前修改。'; return }
    if (bookId !== props.bookId) return
    if (!await host.openAt({ type, bookId, worldbookId }, 'main')) error.value = host.state.notice || '未能打开，当前内容已保留。'
    else { host.state.directoryOpen = false; closeTools() }
  } catch (cause) { error.value = cause.message || '未能打开，请重试。' }
  finally { opening.value = false }
}
async function startCreation(type) {
  if (opening.value || creation.value) return
  const bookId = props.bookId
  const parentId = creationParent(type === 'entry' ? 'settings' : 'sources')
  const parent = rows.value.find(item => item.folder && item.id === parentId)
  const path = parent ? [parent.path, parent.title].filter(Boolean).join(' / ') : ''
  const initialType = chosen.value?.virtual ? chosen.value.id.split(':').at(-1) : 'general'
  opening.value = true
  try {
    if (props.beforeOpen && await props.beforeOpen() === false || !await host.prepareOpen('main')) { error.value = host.state.notice || '请先保存当前修改。'; return }
    if (props.bookId !== bookId) return
    closeTools(); creation.value = { type, bookId, parentId, path, initialType }
  } catch (cause) { error.value = cause.message || '未能打开，请重试。' }
  finally { opening.value = false }
}
async function createdResources(resources) {
  const target = creation.value
  if (!target || props.bookId !== target.bookId || !resources.length) { creation.value = null; return }
  opening.value = true
  try {
    if (props.refreshWorldbook && await props.refreshWorldbook(target.bookId, resources[0].worldbookId) === false) return
    if (props.bookId !== target.bookId) return
    const previous = readDirectory(target.bookId)
    let next = previous
    const parentId = previous.folders.some(folder => folder.id === target.parentId) ? target.parentId : ''
    let order = Math.max(0, ...previous.placements.map(item => item.order), ...previous.folders.map(item => item.order), rows.value.length) + 1
    for (const ref of resources) {
      if (ref.bookId !== target.bookId) continue
      next = moveDirectoryRow(next, { folder: false, key: directoryResourceKey(ref) }, parentId, order++)
    }
    directory.value = saveDirectory(target.bookId, previous, next)
    query.value = ''; filter.value = ''
    let ancestor = parentId
    while (ancestor) { closed.value.delete(ancestor); ancestor = directory.value.folders.find(folder => folder.id === ancestor)?.parentId }
    selectedKey.value = directoryResourceKey(resources[0])
    if (target.type === 'entry') {
      const ref = resources[0]
      const opened = await host.openAt({ ...ref, type: 'settings-editor', id: '', entryId: ref.id, focusEntry: true, settingsView: 'detail', entryRequestId: crypto.randomUUID() }, 'main')
      if (opened) host.state.directoryOpen = false
      else error.value = '设定已保存，可从目录打开；当前工作台暂时无法切换。'
    }
  } catch (cause) { error.value = `内容已保存，但目录归档未完成。${cause.message || '请刷新目录后重新移动。'}` }
  finally { creation.value = null; opening.value = false }
}
function ownerParent(id) { return rows.value.find(row => row.folder && row.id === id)?.virtual ? 'settings' : id }
async function beginFolder() {
  const parentId = creationParent('')
  folderDraft.value = { bookId: props.bookId, parentId }
  newName.value = ''; renameKey.value = ''; query.value = ''; filter.value = ''
  if (parentId) closed.value.delete(parentId)
  closeTools()
  await nextTick(); tree.value?.querySelector('[data-directory-edit]')?.focus()
}
function cancelFolderEdit() { folderDraft.value = null; renameKey.value = ''; void focusRow(selectedKey.value) }
function folder() {
  const draft = folderDraft.value
  if (!draft || draft.bookId !== props.bookId || !newName.value.trim()) return
  if (draft.parentId && !directory.value.folders.some(row => row.id === draft.parentId)) { error.value = '目标文件夹已不存在，请重新选择。'; return }
  const parentId = draft.parentId
  const next = JSON.parse(JSON.stringify(directory.value))
  const id = `folder-${crypto.randomUUID()}`
  next.folders.push({ id, name: newName.value.trim(), parentId, order: rows.value.filter(row => row.parentId === parentId).reduce((max, row) => Math.max(max, row.order), -1) + 1 })
  if (mutate(next)) { newName.value = ''; folderDraft.value = null; selectedKey.value = `folder:${id}`; reveal(rows.value.find(row => row.key === selectedKey.value)) }
}
async function beginRename() {
  if (!chosen.value?.folder || chosen.value.virtual) return
  renameKey.value = chosen.value.key; folderDraft.value = null; rename.value = chosen.value.title
  closeTools(); await nextTick()
  const input = tree.value?.querySelector('[data-directory-edit]'); input?.focus(); input?.select()
}
function move(row, parentId, order) {
  try {
    if (!mutate(moveDirectoryRow(directory.value, row, ownerParent(parentId), order))) return false
    closed.value.delete(parentId); return true
  } catch (cause) { error.value = cause.message; return false }
}
function moveChosen() { if (chosen.value && move(chosen.value, destination.value, rows.value.filter(row => row.parentId === destination.value).reduce((max, row) => Math.max(max, row.order), -1) + 1)) closeTools(true) }
function reorder(delta) {
  const row = chosen.value
  if (!row || row.virtual) return
  const siblings = rows.value.filter(item => !item.virtual && item.parentId === row.parentId).sort((a, b) => a.order - b.order)
  const index = siblings.findIndex(item => item.key === row.key), target = index + delta
  if (target < 0 || target >= siblings.length) return
  ;[siblings[index], siblings[target]] = [siblings[target], siblings[index]]
  let next = directory.value
  siblings.forEach((item, order) => { next = moveDirectoryRow(next, item, ownerParent(item.parentId), order) })
  mutate(next)
}
function sortFolder(mode) {
  if (!chosen.value?.folder || chosen.value.virtual) return
  const siblings = rows.value.filter(item => !item.virtual && item.parentId === chosen.value.id)
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  siblings.sort((a, b) => {
    if (a.folder !== b.folder) return Number(b.folder) - Number(a.folder)
    if (mode === 'chapter') {
      const aTitle = props.chapters.find(item => String(item.id) === a.resource?.id)?.title || a.title
      const bTitle = props.chapters.find(item => String(item.id) === b.resource?.id)?.title || b.title
      const ai = chapterTitleOrdinal(aTitle), bi = chapterTitleOrdinal(bTitle)
      if (ai !== null || bi !== null) return (ai ?? Infinity) - (bi ?? Infinity) || collator.compare(aTitle, bTitle)
    }
    return collator.compare(a.title, b.title)
  })
  let next = directory.value
  siblings.forEach((item, order) => { next = moveDirectoryRow(next, item, chosen.value.id, order) })
  if (mutate(next)) closeTools(true)
}
function renameFolder() {
  const row = rows.value.find(item => item.key === renameKey.value)
  if (!row?.folder || !rename.value.trim()) return
  const next = JSON.parse(JSON.stringify(directory.value))
  const target = next.folders.find(item => item.id === row.id)
  if (!target) { error.value = '文件夹已不存在。'; return }
  target.name = rename.value.trim()
  if (mutate(next)) { renameKey.value = ''; void focusRow(row.key) }
}
function removeFolder() {
  const row = chosen.value
  if (!row?.folder || !window.confirm(tr('移除此文件夹？其中的内容将移到上一级，不会删除原件。'))) return
  let next = directory.value
  rows.value.filter(item => item.parentId === row.id).forEach((item, index) => { next = moveDirectoryRow(next, item, row.parentId, index + rows.value.length) })
  // Retain placements for temporarily unavailable resources, too.
  next = JSON.parse(JSON.stringify(next))
  next.placements.forEach(item => { if (item.parentId === row.id) item.parentId = row.parentId })
  next.folders = next.folders.filter(item => item.id !== row.id)
  if (mutate(next)) { selectedKey.value = ''; toolsOpen.value = false }
}
function addLink() {
  if (!chosen.value || chosen.value.folder || !linkTarget.value || linkTarget.value === selectedKey.value) return
  const next = JSON.parse(JSON.stringify(directory.value))
  if (!next.links.some(link => link.from === selectedKey.value && link.to === linkTarget.value)) next.links.push({ from: selectedKey.value, to: linkTarget.value })
  if (mutate(next)) linkTarget.value = ''
}
function removeLink(link) { mutate({ ...directory.value, links: directory.value.links.filter(item => item.from !== link.from || item.to !== link.to) }) }
function reveal(row) {
  query.value = ''; filter.value = ''; let parent = row.parentId
  while (parent) { closed.value.delete(parent); parent = rows.value.find(item => item.folder && item.id === parent)?.parentId }
  closeTools(); focusRow(row.key)
}
async function focusRow(key) { focusedKey.value = key; await nextTick(); [...tree.value?.querySelectorAll('[role="treeitem"]') || []].find(node => node.dataset.key === key)?.focus() }
function keydown(event, row) {
  if (event.isComposing || event.target !== event.currentTarget) return
  if (event.key === 'Escape' && batchMode.value) { event.preventDefault(); leaveBatchMode(); return }
  if (event.key === ' ' && batchMode.value) { event.preventDefault(); pickChapter(row, event); return }
  if ((event.key === 'Delete' || event.key === 'Backspace') && batchChapters.value.length) { event.preventDefault(); void removeSelectedChapters(); return }
  if (event.key === ' ' && (event.ctrlKey || event.metaKey || event.shiftKey)) { event.preventDefault(); pickChapter(row, event); return }
  if (event.key === 'F10' && event.shiftKey || event.key === 'ContextMenu') { event.preventDefault(); void showTools(row, event); return }
  if (event.key === 'F2' && row.folder && !row.virtual && !(row.id === 'settings' && props.worldbook)) { event.preventDefault(); select(row); void beginRename(); return }
  if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key) && !row.virtual && !filtering.value) { event.preventDefault(); select(row); reorder(event.key === 'ArrowUp' ? -1 : 1); return }
  const index = visible.value.findIndex(item => item.key === row.key)
  let next
  if (event.key === 'ArrowDown') next = visible.value[Math.min(index + 1, visible.value.length - 1)]
  else if (event.key === 'ArrowUp') next = visible.value[Math.max(0, index - 1)]
  else if (event.key === 'Home') next = visible.value[0]
  else if (event.key === 'End') next = visible.value.at(-1)
  else if (event.key === 'ArrowRight' && row.folder) { if (closed.value.has(row.id)) toggle(row); else next = visible.value[index + 1] }
  else if (event.key === 'ArrowLeft') { if (row.folder && !closed.value.has(row.id)) toggle(row); else next = rows.value.find(item => item.folder && item.id === row.parentId) }
  else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void open(row); return }
  else return
  event.preventDefault(); if (next) void focusRow(next.key)
}
function endDrag() {
  dragged.value = null; dropHint.value = null
  clearTimeout(expandTimer); expandTimer = null
}
function drag(event, row) {
  if (row.virtual || filtering.value || folderDraft.value || renameKey.value) { event.preventDefault(); return }
  closeTools(); dragged.value = { bookId: props.bookId, key: row.key }
  event.dataTransfer.setData('application/x-pinax-directory', JSON.stringify(dragged.value))
  event.dataTransfer.effectAllowed = 'move'
}
function dropTarget(event, row) {
  const item = rows.value.find(item => item.key === dragged.value?.key)
  if (!item || dragged.value.bookId !== props.bookId || row?.virtual || row?.pending || row?.key === item.key || filtering.value) return null
  const rect = row ? event.currentTarget.getBoundingClientRect() : null
  const fraction = rect ? (event.clientY - rect.top) / rect.height : 0
  const edge = !row ? 'root' : row.folder && fraction >= .25 && fraction <= .75 ? 'inside' : fraction < .5 ? 'before' : 'after'
  const parentId = row ? ownerParent(edge === 'inside' ? row.id : row.parentId) : ''
  if (row && rows.value.some(folder => folder.id === row.parentId && folder.virtual) && item.parentId !== row.parentId) return null
  let ancestor = parentId
  while (ancestor) {
    if (item.folder && ancestor === item.id) return null
    ancestor = directory.value.folders.find(folder => folder.id === ancestor)?.parentId || ''
  }
  return { item, row, parentId, edge, key: row?.key || 'root' }
}
function dragOver(event, row = null) {
  const target = dropTarget(event, row)
  if (!target) { dropHint.value = null; clearTimeout(expandTimer); expandTimer = null; return }
  event.preventDefault(); event.dataTransfer.dropEffect = 'move'
  const changed = dropHint.value?.key !== target.key || dropHint.value?.edge !== target.edge
  dropHint.value = { key: target.key, edge: target.edge }
  if (changed) {
    clearTimeout(expandTimer); expandTimer = null
    if (target.edge === 'inside' && closed.value.has(row.id)) expandTimer = setTimeout(() => { closed.value.delete(row.id); expandTimer = null }, 650)
  }
}
function dragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) { dropHint.value = null; clearTimeout(expandTimer); expandTimer = null }
}
function drop(event, row = null) {
  const target = dropTarget(event, row)
  if (!target) { endDrag(); return }
  event.preventDefault()
  try {
    const value = JSON.parse(event.dataTransfer.getData('application/x-pinax-directory'))
    if (value.bookId !== props.bookId || value.key !== target.item.key) return
    const siblings = rows.value.filter(item => !item.virtual && item.key !== target.item.key && ownerParent(item.parentId) === target.parentId).sort((a, b) => a.order - b.order || Number(b.folder || false) - Number(a.folder || false))
    const index = ['before', 'after'].includes(target.edge) ? siblings.findIndex(item => item.key === row.key) + (target.edge === 'after' ? 1 : 0) : siblings.length
    siblings.splice(Math.max(0, index), 0, target.item)
    let next = directory.value
    siblings.forEach((item, order) => { next = moveDirectoryRow(next, item, target.parentId, order) })
    if (mutate(next)) {
      if (target.edge === 'inside') closed.value.delete(target.parentId)
      select(target.item); void focusRow(target.item.key)
    }
  } catch (cause) { error.value = cause.message || '移动未能保存，原位置已保留。' }
  finally { endDrag() }
}
</script>

<template>
  <section class="project-directory" aria-label="作品文件目录" data-test="project-directory">
    <div class="directory-project"><WorkbenchIcon name="project" :size="15" /><select :value="bookId" :disabled="opening" :aria-label="tr('切换作品')" @change="selectProject"><option v-for="project in projects" :key="project.id" :value="String(project.id)">{{ project.title || tr('未命名作品') }}</option></select><div class="directory-heading-actions">
      <details class="directory-create"><summary :aria-label="tr('新建内容')" :title="tr('新建内容')"><WorkbenchIcon name="plus" :size="17" /></summary><div @click="$event.currentTarget.closest('details').open = false"><button type="button" @click="createContent('chapter')">{{ tr('章节') }}</button><button type="button" @click="requestChapterImport">{{ tr('导入章节…') }}</button><button type="button" @click="createContent('exploration')">{{ tr('构思') }}</button><button type="button" @click="createContent('comic')">{{ tr('漫画页') }}</button><button type="button" @click="startCreation('entry')">{{ tr('设定') }}</button><button type="button" @click="startCreation('import')">{{ tr('导入资料') }}</button><button type="button" @click="beginFolder">{{ tr('文件夹') }}</button></div></details>
      <button type="button" :title="tr('筛选类型')" :aria-label="tr('筛选类型')" :aria-expanded="filterOpen || Boolean(filter)" :class="{ 'is-filtered': filter }" @click="filterOpen = !filterOpen"><WorkbenchIcon name="filter" :size="14" /></button>
      <button type="button" :title="tr('刷新目录')" :aria-label="tr('刷新目录')" @click="reload"><WorkbenchIcon name="refresh" :size="14" /></button>
    </div></div>
    <div v-if="batchMode" class="directory-selection-toggle"><span>{{ tr('已选择 {count} 章', { count: batchChapters.length }) }}</span><button type="button" :disabled="opening" @click="removeSelectedChapters">{{ tr('删除') }}</button><button type="button" @click="leaveBatchMode">{{ tr('取消多选') }}</button></div>
    <div class="directory-search-row">
      <div class="directory-search"><WorkbenchIcon name="search" :size="13" /><input v-model="query" type="search" :placeholder="tr('搜索本书内容')" :aria-label="tr('搜索本书内容')" /></div>
      <button v-if="!batchMode && chapters.length > 1" type="button" class="directory-multi" :title="tr('多选章节')" :aria-label="tr('多选章节')" @click="enterBatchMode"><WorkbenchIcon name="list-checks" :size="15" /></button>
    </div>
    <div v-if="filterOpen || filter" class="directory-controls"><select v-model="filter" :aria-label="tr('按类型筛选')"><option value="">{{ tr('全部类型') }}</option><option value="chapter">{{ tr('章节') }}</option><option value="exploration">{{ tr('构思') }}</option><option value="entry">{{ tr('设定') }}</option><option value="source">{{ tr('资料 · 只读') }}</option><option value="sources">{{ tr('项目文档 · 只读') }}</option><option value="map-editor">{{ tr('地图') }}</option><option value="comic">{{ tr('漫画') }}</option><option value="asset">{{ tr('素材') }}</option></select><button type="button" :aria-label="tr('清除类型筛选')" @click="filter = ''; filterOpen = false"><WorkbenchIcon name="close" :size="14" /></button></div>
    <div v-if="filtering" class="directory-filter-summary"><span>{{ tr('{count} 项', { count: visible.length }) }}</span><button type="button" @click="query = ''; filter = ''">{{ tr('清除筛选') }}</button></div>
    <p v-if="error" class="directory-notice" role="alert">{{ tr(error) }}</p>
    <div ref="tree" role="tree" aria-multiselectable="true" :aria-label="tr('文件目录')" :aria-busy="opening" class="directory-tree" @dragleave="dragLeave">
      <template v-for="(row, index) in treeRows" :key="row.key">
      <form v-if="row.pending" class="directory-row directory-folder-draft" :style="{ paddingInlineStart: `${27 + row.depth * 14}px` }" @submit.prevent="folder" @keydown.esc.stop.prevent="cancelFolderEdit">
        <WorkbenchIcon name="folder" :size="16" /><input data-directory-edit v-model="newName" :aria-label="tr('文件夹名称')" :placeholder="tr('文件夹名称')" maxlength="120" required /><button type="submit" :aria-label="tr('新建文件夹')">↵</button>
      </form>
      <div v-else role="treeitem" :aria-level="row.depth + 1" :aria-expanded="row.folder ? !closed.has(row.id) : undefined" :aria-selected="(batchMode ? batchKeys.has(row.key) : row.key === selectedKey)" :aria-current="isActiveRow(row) ? 'page' : undefined" :aria-label="`${row.title} · ${tr(row.label)}${row.readonly ? ' · 只读' : ''}`" :tabindex="row.key === focusedKey || (!visible.some(item => item.key === focusedKey) && index === 0) ? 0 : -1" :data-key="row.key" :title="`${row.path ? row.path + ' / ' : ''}${row.title} · ${tr(row.label)}${row.readonly ? ' · 只读' : ''}`" class="directory-row" :data-resource-type="row.resource?.type" :data-setting-type="row.settingType" :class="{ 'is-active': isActiveRow(row), 'is-selected': (batchMode ? batchKeys.has(row.key) : row.key === selectedKey), 'is-folder': row.folder, 'is-category': row.virtual, 'drop-before': dropHint?.key === row.key && dropHint.edge === 'before', 'drop-after': dropHint?.key === row.key && dropHint.edge === 'after', 'drop-inside': dropHint?.key === row.key && dropHint.edge === 'inside' }" :style="{ paddingInlineStart: `${8 + row.depth * 14}px` }"  :draggable="!batchMode && !row.virtual && !filtering && !folderDraft && !renameKey" @focus="focusedKey = row.key" @click="pickChapter(row, $event)" @contextmenu.stop.prevent="showTools(row, $event)" @keydown="keydown($event, row)" @dragstart="drag($event, row)" @dragend="endDrag" @dragover.stop="dragOver($event, row)" @drop.stop="drop($event, row)">
        <input v-if="batchMode && row.resource?.type === 'chapter'" type="checkbox" class="directory-chapter-check" :checked="batchKeys.has(row.key)" :aria-label="tr('选择章节')" @click.stop="pickChapter(row, { ctrlKey: true })" @keydown.stop />
        <WorkbenchIcon v-if="row.folder" name="chevron-down" :size="11" class="directory-chevron" :class="{ closed: closed.has(row.id) }" /><span v-else class="directory-indent"></span><WorkbenchIcon :name="row.folder && !closed.has(row.id) && !row.virtual && row.id !== 'settings' ? 'folder-open' : row.icon" :size="16" /><form v-if="renameKey === row.key" class="directory-rename" @click.stop @submit.stop.prevent="renameFolder" @keydown.esc.stop.prevent="cancelFolderEdit"><input data-directory-edit v-model="rename" :aria-label="tr('重命名文件夹')" maxlength="120" required /><button type="submit" :aria-label="tr('保存名称')">↵</button></form><span v-else class="directory-name" :class="{ 'directory-name--chapter': row.resource?.type === 'chapter' && chapterNameParts(row.title).ordinal }"><template v-if="row.resource?.type === 'chapter' && chapterNameParts(row.title).ordinal"><span class="directory-ordinal">{{ chapterNameParts(row.title).ordinal }}</span><span class="directory-title">{{ chapterNameParts(row.title).name }}</span></template><template v-else>{{ row.title }}</template><small v-if="filtering && row.path">{{ row.path }}</small></span><button v-if="!renameKey" type="button" class="directory-row-more" :aria-label="tr('管理 {name}', { name: row.title })" :title="tr('更多操作')" @click.stop="showTools(row, $event)" @dragstart.stop.prevent><WorkbenchIcon name="more" :size="15" /></button>
      </div>
      </template>
      <div class="directory-root-drop" :class="{ 'drop-inside': dropHint?.edge === 'root' }" @dragover="dragOver($event)" @drop="drop($event)"></div>
    </div>
    <p v-if="!visible.length" class="directory-notice">{{ tr('没有匹配的内容') }}</p>
    <Teleport to="body"><div v-if="chosen && toolsOpen" ref="toolsPanel" class="project-directory directory-popover" :class="{ 'directory-popover-detail': toolsMode !== 'menu' }" :style="toolsPosition" :role="toolsMode === 'menu' ? 'menu' : 'dialog'" :aria-label="tr('管理 {name}', { name: chosen.title })" tabindex="-1" @keydown="menuKeys">
      <template v-if="toolsMode === 'menu'">
        <template v-if="chosen.folder">
          <button v-if="chosen.virtual" type="button" role="menuitem" @click="startCreation('entry')">{{ tr('新建设定…') }}</button>
          <div v-else class="directory-new-entry" @mouseenter="previewNewMenu" @mouseleave="newMenuOpen = false">
            <button type="button" role="menuitem" aria-haspopup="menu" :aria-expanded="newMenuOpen" @click="openNewMenu(true)" @keydown.right.stop.prevent="openNewMenu(true)">{{ tr('新建') }}<WorkbenchIcon name="chevron-down" class="directory-submenu-arrow" :size="14" /></button>
            <div v-if="newMenuOpen" role="menu" :aria-label="tr('新建内容')" class="directory-new-menu" :class="{ 'opens-left': submenuLeft }">
              <button type="button" class="directory-menu-back" role="menuitem" @click="newMenuOpen = false">{{ tr('返回') }}</button><button type="button" role="menuitem" :disabled="!createResource || opening" @click="createContent('chapter')">{{ tr('章节') }}</button>
              <button type="button" role="menuitem" :disabled="opening" @click="requestChapterImport">{{ tr('导入章节…') }}</button>
              <button type="button" role="menuitem" :disabled="!createResource || opening" @click="createContent('exploration')">{{ tr('构思') }}</button>
              <button type="button" role="menuitem" :disabled="opening" @click="startCreation('entry')">{{ tr('设定…') }}</button>
              <button type="button" role="menuitem" :disabled="opening" @click="createContent('comic')">{{ tr('漫画页') }}</button>
              <button type="button" role="menuitem" :disabled="opening" @click="startCreation('import')">{{ tr('导入资料…') }}</button>
            </div>
          </div>
          <button v-if="!chosen.virtual" type="button" role="menuitem" @click="beginFolder">{{ tr('新建文件夹') }}</button>
        </template>
        <template v-else><button type="button" role="menuitem" @click="open(chosen)">{{ tr('打开') }}</button><button type="button" role="menuitem" @click="open(chosen, 'side')">{{ tr('在旁边打开') }}</button></template>
        <hr v-if="!chosen.virtual || filtering" role="separator" />
        <button v-if="filtering" type="button" role="menuitem" @click="reveal(chosen)">{{ tr('在文件夹中显示') }}</button>
        <template v-if="chosen.folder && !chosen.virtual"><button type="button" role="menuitem" @click="sortFolder('chapter')">{{ tr('按章号排序') }}</button><button type="button" role="menuitem" @click="sortFolder('name')">{{ tr('按名称排序') }}</button></template>
        <template v-if="!chosen.folder && !chosen.virtual && !filtering"><button type="button" role="menuitem" @click="reorder(-1)">{{ tr('上移') }}<kbd>Alt ↑</kbd></button><button type="button" role="menuitem" @click="reorder(1)">{{ tr('下移') }}<kbd>Alt ↓</kbd></button></template>
        <button v-if="!chosen.virtual" type="button" role="menuitem" @click="showDetail('move')">{{ tr('移到…') }}</button>
        <template v-if="chosen.folder && !chosen.virtual && !(chosen.id === 'settings' && worldbook)">
          <button type="button" role="menuitem" @click="beginRename">{{ tr('重命名') }}<kbd>F2</kbd></button>
          <button type="button" role="menuitem" @click="removeFolder">{{ tr('移除文件夹') }}</button>
        </template>
        <template v-else-if="chosen.id === 'settings' && worldbook"><button type="button" role="menuitem" @click="openCollection('settings-editor')">{{ tr('管理设定') }}</button><button type="button" role="menuitem" @click="closeTools(); emit('manage-worldbook')">{{ tr('更换世界书') }}</button></template>
        <button v-if="chosen.resource?.type === 'chapter' && deleteChapters" type="button" role="menuitem" :disabled="opening" @click="removeSelectedChapters">{{ tr('删除选中章节') }}</button>
        <button v-if="!chosen.folder" type="button" role="menuitem" @click="showDetail('links')">{{ tr('关联内容…') }}</button>
      </template>
      <template v-else>
        <div class="directory-selection-toggle"><span>{{ tr(toolsMode === 'move' ? '移到文件夹' : '关联内容') }}</span><button type="button" :aria-label="tr('关闭操作')" @click="closeTools(true)"><WorkbenchIcon name="close" :size="16" /></button></div>
        <form v-if="toolsMode === 'move'" class="directory-inline-form" @submit.prevent="moveChosen"><select v-model="destination" :aria-label="tr('移到文件夹')"><option value="">{{ tr('根目录') }}</option><option v-for="item in destinations" :key="item.id" :value="item.id">{{ item.path ? item.path + ' / ' : '' }}{{ item.title }}</option></select><button type="submit">{{ tr('移动') }}</button></form>
        <template v-else>
          <div v-for="item in links" :key="JSON.stringify(item.link)" class="directory-link"><button type="button" :disabled="!item.row" @click="open(item.row)">{{ item.incoming ? '← ' : '→ ' }}{{ item.row ? `${item.row.title} · ${tr(item.row.label)}` : tr('原件已删除或不属于当前资料库') }}</button><button type="button" :aria-label="tr('移除关联')" @click="removeLink(item.link)"><WorkbenchIcon name="unlink" :size="13" /></button></div>
          <input v-model="linkQuery" class="directory-link-search" type="search" :aria-label="tr('搜索关联内容')" :placeholder="tr('搜索名称、类型或路径')" @input="linkTarget = ''" /><form class="directory-inline-form" @submit.prevent="addLink"><select v-model="linkTarget" :aria-label="tr('选择关联内容')"><option value="">{{ tr('选择本书内容') }}</option><option v-for="row in linkOptions" :key="row.key" :value="row.key">{{ row.title }} · {{ tr(row.label) }}{{ row.path ? ` / ${row.path}` : '' }}</option></select><button type="submit" :disabled="!linkTarget">{{ tr('关联') }}</button></form>
        </template>
      </template>
      <p v-if="error" class="directory-notice" role="alert">{{ tr(error) }}</p>
    </div></Teleport>
    <DirectoryCreateDialog v-if="creation" :request="creation" @close="creation = null" @created="createdResources" />
  </section>
</template>

<style scoped>
.directory-chapter-check { flex: none; width: 13px; height: 13px; margin: 0; accent-color: var(--text-secondary); }
.project-directory { min-width: 0; font: 13px/1.5 var(--font-sans); color: var(--text-primary); }
.directory-project { display: flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 8px 0 12px; font-weight: 500; }
.directory-project > svg { flex: none; color: var(--text-secondary); }
.directory-heading-actions { display: flex; align-items: center; flex: none; gap: 1px; }
.directory-heading-actions { gap: 2px; }
.directory-heading-actions > button, .directory-create summary { display: grid; place-items: center; width: 28px; height: 28px; padding: 0 !important; border-radius: 7px; color: var(--text-muted); transition: background-color 140ms ease, color 140ms ease; }
.directory-heading-actions > button:hover, .directory-create summary:hover { background: var(--nav-hover); color: var(--text-primary); }
.directory-heading-actions .is-filtered { color: var(--accent); }
.directory-project select { flex: 1; min-width: 0; padding: 0; color: var(--text-primary); text-overflow: ellipsis; font-weight: inherit; }
.directory-search { display: flex; align-items: center; gap: 6px; min-height: 32px; padding: 2px 10px; margin: 8px 12px 10px; background: var(--surface-workbench-input); border: 1px solid transparent; border-radius: 7px; color: var(--text-muted); }
.directory-search:focus-within { border-color: var(--workbench-focus); }
.directory-search input { border: 0; outline: none; width: 100%; min-width: 0; background: transparent; color: var(--text-primary); font: inherit; }
.directory-controls { display: flex; align-items: center; gap: 4px; margin: 0 8px 8px; }
.directory-controls > select { flex: 1; min-width: 0; }
.project-directory button, .project-directory select, .directory-create summary { background: transparent; color: var(--text-secondary); font: inherit; border: 0; padding: 5px 6px; border-radius: 4px; cursor: pointer; }
.project-directory select option { background: var(--surface-workbench); color: var(--text-primary); }
.project-directory button:hover, .directory-create summary:hover { background: var(--nav-hover); color: var(--text-primary); }
.project-directory button:disabled { opacity: .5; cursor: default; }
.project-directory :is(button, select, input, summary, [role='treeitem']):focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: -2px; }
.directory-create { position: relative; }
.directory-create summary { display: flex; list-style: none; }
.directory-create summary::-webkit-details-marker { display: none; }
.directory-create > div { position: absolute; top: 100%; right: 0; z-index: 20; min-width: 110px; padding: 4px; border: 1px solid var(--hairline-soft); background: var(--surface-workbench); box-shadow: var(--shadow-workbench-float); border-radius: var(--radius-control); }
.directory-create button { display: block; width: 100%; text-align: start; }
.directory-row { position: relative; display: flex; align-items: center; gap: 8px; min-height: 35px; padding-block: 5px; padding-inline-end: 6px; margin: 1px 6px; border-radius: 5px; cursor: pointer; box-sizing: border-box; }
.directory-row:hover { background: var(--nav-hover); }
.directory-row.is-active { background: var(--workbench-selected); color: var(--text-primary); font-weight: 500; }
.directory-tree:focus-within .directory-row.is-selected:not(.is-active) { background: var(--nav-hover); }
.directory-row > svg, .directory-indent { flex: none; }
.directory-row > svg:not(.directory-chevron) { color: var(--text-secondary); }
.directory-tree { padding-block: 6px 12px; }
.directory-indent { width: 11px; }
.directory-chevron.closed { transform: rotate(-90deg); }
.directory-name { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.directory-row:has(.directory-name--chapter) > svg:not(.directory-chevron) { display: none; }
.directory-name--chapter { display: flex; align-items: baseline; gap: 0.6em; padding-inline-start: 10px; }
.directory-ordinal { flex: none; min-width: 5em; color: var(--text-muted); font-size: 0.9em; font-variant-numeric: tabular-nums; }
.directory-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.directory-name small { display: block; color: var(--text-muted); font-size: 11px; font-weight: 400; overflow: hidden; text-overflow: ellipsis; }
.is-folder { font-weight: 500; }
.directory-row.is-folder[aria-level="1"] { margin-top: 6px; }
.directory-filter-summary { display: flex; align-items: center; justify-content: space-between; padding: 0 12px; color: var(--text-muted); font-size: 12px; }
.directory-row-more { flex: none; display: none !important; opacity: 0; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; }
.directory-row:hover .directory-row-more, .directory-row:focus-within .directory-row-more { display: flex !important; opacity: 1; }
.directory-popover { zoom: 1; position: fixed; z-index: 1200; width: min(232px, calc(100vw - 16px)); box-sizing: border-box; padding: 5px; overflow: visible; overscroll-behavior: contain; border: 1px solid var(--hairline-soft); border-radius: var(--radius-control); background: var(--surface-workbench); box-shadow: var(--shadow-workbench-float); }
.directory-popover-detail { width: min(300px, calc(100vw - 16px)); overflow-y: auto; }
.directory-popover [role="menuitem"] { display: flex; align-items: center; justify-content: space-between; gap: 20px; width: 100%; min-height: 31px; padding: 5px 10px; text-align: start; color: var(--text-primary); white-space: nowrap; }
.directory-popover kbd { color: var(--text-muted); font: inherit; font-size: 11px; }
.directory-popover hr { margin: 5px 4px; border: 0; border-top: 1px solid var(--hairline-soft); }
.directory-submenu-arrow { transform: rotate(-90deg); }
.directory-new-entry { position: relative; }
.directory-new-menu { position: absolute; top: -6px; left: 100%; width: 164px; padding: 5px; box-sizing: border-box; border: 1px solid var(--hairline-soft); border-radius: var(--radius-control); background: var(--surface-workbench); box-shadow: var(--shadow-workbench-float); z-index: 1; }
.directory-new-menu.opens-left { left: auto; right: 100%; }
.directory-new-menu .directory-menu-back { display: none; }
.directory-row.drop-before::before, .directory-row.drop-after::after { content: ''; position: absolute; left: 6px; right: 6px; height: 2px; background: var(--workbench-focus); pointer-events: none; z-index: 1; }
.directory-row.drop-before::before { top: -2px; }
.directory-row.drop-after::after { bottom: -2px; }
.directory-row.drop-inside, .directory-root-drop.drop-inside { background: var(--workbench-selected); outline: 1px solid var(--workbench-focus); outline-offset: -1px; }
.directory-root-drop { min-height: 32px; margin: 4px 6px 0; border-radius: 4px; }
.directory-folder-draft, .directory-rename { display: flex; align-items: center; gap: 4px; min-width: 0; }
.directory-rename { flex: 1; }
.directory-folder-draft input, .directory-rename input { width: 0; min-width: 0; flex: 1; padding: 3px 5px; border: 1px solid var(--workbench-focus); border-radius: 3px; background: var(--surface-workbench-input); color: var(--text-primary); font: inherit; }
.directory-folder-draft button, .directory-rename button { flex: none; padding: 2px 4px; }
@media (max-width: 600px) {
  .directory-new-entry { position: static; }
  .directory-new-menu, .directory-new-menu.opens-left { top: -1px; left: -1px; right: auto; width: calc(100% + 2px); min-height: calc(100% + 2px); max-height: calc(100dvh - 16px); overflow-y: auto; }
  .directory-new-menu .directory-menu-back { display: flex; color: var(--text-secondary); border-bottom: 1px solid var(--hairline-soft); border-radius: 0; margin-bottom: 4px; }
}
.directory-link-search { width: 100%; box-sizing: border-box; padding: 7px; background: var(--surface-workbench-input); color: var(--text-primary); border: 1px solid var(--hairline-soft); border-radius: 4px; font: inherit; }
@media (hover: none) { .directory-row-more { display: flex !important; opacity: 1; } }
.directory-selection-toggle { display: flex; align-items: center; gap: 8px; width: 100%; }
.directory-selection-toggle span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: start; }
.directory-inline-form { display: flex; gap: 4px; padding: 4px; }
.directory-inline-form input, .directory-inline-form select { flex: 1; min-width: 0; width: 0; border: 1px solid var(--hairline-soft); border-radius: 4px; padding: 5px; background: var(--surface-workbench-input); color: var(--text-primary); font: inherit; }
.directory-inline-form button { flex: none; }
.directory-link { display: flex; align-items: center; }
.directory-link button:first-child { min-width: 0; flex: 1; text-align: start; overflow-wrap: anywhere; }
.directory-notice { padding: 8px 12px; margin: 0; color: var(--text-secondary); font-size: 12px; }
@media (pointer: coarse) { .directory-row, .project-directory button, .directory-create summary { min-height: 44px; } }


.directory-search-row { display: flex; align-items: center; gap: 4px; margin: 3px 10px 9px; }
.directory-search-row .directory-search { flex: 1; min-width: 0; margin: 0; }
.directory-search-row .directory-multi { flex: none; display: grid; place-items: center; width: 30px; height: 32px; padding: 0; color: var(--text-secondary); border-radius: var(--radius-control); }
.directory-search-row .directory-multi:hover { background: var(--nav-hover); }
@media (pointer: coarse) { .directory-search-row .directory-multi { width: 44px; height: 44px; } }
</style>

<style scoped>
.directory-row.is-category .directory-name { font-weight:500; }
.directory-row.is-category { color:var(--text-secondary); }
.directory-row.is-category:hover { color:var(--text-primary); }
.directory-project > svg, .directory-row > svg:not(.directory-chevron) { color: var(--text-secondary); }
.directory-row.is-active > svg:not(.directory-chevron) { color: var(--text-primary); }

</style>
