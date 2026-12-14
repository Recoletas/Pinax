<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { tr } from '../../i18n/index.js'
import { workspaceBinding } from '../../services/storage/workspaceBinding.js'
import { marked } from 'marked'
import { sanitizeHtml } from '../../utils/sanitize'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import DocumentFileList from './DocumentFileList.vue'
import ScriptDocumentView from './ScriptDocumentView.vue'
import OutlineStructureView from './OutlineStructureView.vue'
import LexiconStructureView from './LexiconStructureView.vue'
import { analyzeScriptDocument, detectScriptFormat } from '../../services/documents/scriptFormat.js'
import { parseOutlineJsonText } from '../../services/documents/outlineView.js'
import {
  entriesFromFileList, projectDocumentFiles,
  isFileSystemAccessAvailable, parseLexiconJsonText, pickProjectDirectory, walkDocumentFiles
} from '../../services/documents/documentReader.js'

const props = defineProps({ bookId: { type: String, default: '' } })
const owner = computed(() => {
  const binding = workspaceBinding()
  return binding.storage === 'data-kernel' && binding.projectId === props.bookId ? binding : null
})
const source = ref('')
const files = shallowRef([])
const loading = ref(false)
const notice = ref('')
const selectedKey = ref('')
const preview = shallowRef(null)
const previewTitle = computed(() => preview.value?.title || '')
const previewError = ref('')
const folderInput = ref(null)
const fsAccessAvailable = isFileSystemAccessAvailable()
let sourceSequence = 0
let previewSequence = 0

onBeforeUnmount(() => { sourceSequence++; previewSequence++ })

function folderTitle(path) {
  const labels = { manuscript: '正文', narrative: '大纲', documents: '资料', 'documents/rules': '写作约束' }
  if (source.value === owner.value?.directory && Object.hasOwn(labels, path)) return tr(labels[path])
  return path || tr('根目录')
}

const fileGroups = computed(() => {
  const groups = new Map()
  for (const entry of files.value) {
    const key = entry.path.split('/').slice(0, -1).join('/')
    if (!groups.has(key)) groups.set(key, { key, label: folderTitle(key), entries: [] })
    groups.get(key).entries.push({
      key: entry.path, label: entry.name, kind: entry.ext, sub: entry.ext.toUpperCase(), read: entry.read
    })
  }
  return [...groups.values()]
})

function reportError(error) {
  if (error.code === 'CONFLICT') return tr('文件已修改，请刷新本书文件后再读。')
  return tr('读取失败：{message}', { message: error.message })
}

async function loadFiles(name, list) {
  const ticket = ++sourceSequence
  previewSequence++
  files.value = []
  source.value = name
  notice.value = ''
  selectedKey.value = ''
  preview.value = null
  previewError.value = ''
  loading.value = true
  try {
    const { entries, truncated } = await list()
    if (ticket !== sourceSequence) return
    files.value = entries
    if (truncated) notice.value = tr('目录过深或文件过多，仅显示部分文件。')
    const first = fileGroups.value[0]?.entries[0]
    if (first) void selectEntry(first)
  } catch (error) {
    if (ticket === sourceSequence) notice.value = reportError(error)
  } finally {
    if (ticket === sourceSequence) loading.value = false
  }
}

function openProject() {
  const project = owner.value
  if (project) return loadFiles(project.directory, () => projectDocumentFiles(project))
  return loadFiles('', () => ({ entries: [] }))
}

async function openLocalFolder() {
  if (!fsAccessAvailable) return folderInput.value.click()
  const ticket = sourceSequence
  try {
    const handle = await pickProjectDirectory()
    if (handle && ticket === sourceSequence) await loadFiles(handle.name, () => walkDocumentFiles(handle))
  } catch (error) {
    if (ticket === sourceSequence) notice.value = reportError(error)
  }
}

function handleFolderInput(event) {
  const selected = Array.from(event.target.files)
  event.target.value = ''
  if (!selected.length) return
  const name = (selected[0].webkitRelativePath || selected[0].name).split('/')[0]
  return loadFiles(name, () => entriesFromFileList(selected))
}

function previewDocument(kind, text) {
  if (!text.trim()) return { view: 'empty' }
  if (kind === 'json') {
    const dictionary = parseLexiconJsonText(text)
    if (dictionary.ok) return { view: 'lexicon', lexicon: dictionary.lexicon, warning: dictionary.warning }
    const outline = parseOutlineJsonText(text)
    if (outline.ok) return { view: 'outline', outline: outline.view }
    return { view: 'json', text, warning: outline.warning }
  }
  if (detectScriptFormat(text).isScript) return { view: 'script', lines: analyzeScriptDocument(text) }
  if (kind === 'txt') return { view: 'text', text }
  return { view: 'markdown', html: sanitizeHtml(marked.parse(text, { async: false })) }
}

async function selectEntry(entry) {
  const ticket = ++previewSequence
  selectedKey.value = entry.key
  previewError.value = ''
  preview.value = { view: 'loading' }
  try {
    const text = await entry.read()
    if (ticket !== previewSequence) return
    preview.value = { title: entry.label, ...previewDocument(entry.kind, text) }
  } catch (error) {
    if (ticket !== previewSequence) return
    preview.value = null
    previewError.value = reportError(error)
  }
}

watch(() => props.bookId, openProject, { immediate: true })
</script>

<template>
  <div class="doc-reader" data-test="doc-reader">
    <div class="doc-reader__source-bar">
      <button v-if="owner" type="button" class="doc-reader__open-folder" @click="openProject">
        {{ source === owner.directory ? tr('刷新本书文件') : tr('返回本书文件') }}
      </button>
      <button type="button" class="doc-reader__open-folder" data-test="doc-open-folder" @click="openLocalFolder">
        <WorkbenchIcon name="folder" :size="15" />
        <span>{{ tr('打开本地文件夹') }}</span>
      </button>
      <input
        ref="folderInput"
        type="file"
        class="doc-reader__folder-input"
        webkitdirectory
        :aria-label="tr('打开本地文件夹')"
        @change="handleFolderInput"
      >
      <p v-if="source" class="doc-reader__source-caption" data-test="doc-source-caption">
        {{ source }}
      </p>
      <p class="doc-reader__mode" data-test="doc-mode-readonly">{{ tr('项目文件 · 只读') }}</p>
    </div>

    <p v-if="!fsAccessAvailable" class="doc-reader__env-hint">{{ tr('当前浏览器不支持文件夹直读，将使用文件列表选择。') }}</p>

    <div class="doc-reader__layout">
      <aside class="doc-reader__pane-list">
        <DocumentFileList
          :groups="fileGroups"
          :active-key="selectedKey"
          :loading="loading"
          @select="selectEntry"
        />
        <p v-if="notice" class="doc-reader__pane-hint doc-reader__pane-hint--warn" role="status">{{ notice }}</p>
      </aside>

      <main class="doc-reader__pane-preview" data-test="doc-preview">
        <template v-if="preview?.view === 'loading'">
          <p class="doc-reader__preview-hint" role="status">{{ tr('正在读取…') }}</p>
        </template>
        <template v-else-if="previewError">
          <p class="doc-reader__preview-hint doc-reader__preview-hint--warn" role="alert">{{ previewError }}</p>
        </template>
        <template v-else-if="preview?.view === 'script'">
          <ScriptDocumentView :lines="preview.lines" :title="previewTitle" />
        </template>
        <template v-else-if="preview?.view === 'outline'">
          <OutlineStructureView :view="preview.outline" :warning="preview.warning" :title="previewTitle" />
        </template>
        <template v-else-if="preview?.view === 'lexicon'">
          <LexiconStructureView :lexicon="preview.lexicon" :warning="preview.warning" :title="previewTitle" />
        </template>
        <template v-else-if="preview?.view === 'markdown' || preview?.view === 'text'">
          <article class="doc-reader__markdown" data-test="doc-markdown">
            <h1 v-if="previewTitle" class="doc-reader__md-title">{{ previewTitle }}</h1>
            <div v-if="preview.view === 'text'" class="doc-reader__text">{{ preview.text }}</div>
            <div v-else v-html="preview.html" />
          </article>
        </template>
        <template v-else-if="preview?.view === 'json'">
          <article class="doc-reader__json" data-test="doc-json">
            <h1 v-if="previewTitle" class="doc-reader__md-title">{{ previewTitle }}</h1>
            <p v-if="preview.warning" class="doc-reader__preview-hint doc-reader__preview-hint--warn">{{ preview.warning }}</p>
            <pre>{{ preview.text }}</pre>
          </article>
        </template>
        <template v-else-if="preview?.view === 'empty'">
          <p class="doc-reader__preview-hint" data-test="doc-empty">{{ tr('空文件。') }}</p>
        </template>
        <template v-else>
          <div class="doc-reader__placeholder" data-test="doc-placeholder">
            <WorkbenchIcon name="document" :size="30" />
            <h2>{{ tr('文档阅读器') }}</h2>
            <p>{{ tr('选择章节、大纲或资料，在这里阅读。') }}</p>
          </div>
        </template>
      </main>
    </div>
  </div>
</template>

<style scoped>
.doc-reader {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--bg-secondary);
  color: var(--text-primary);
}
.doc-reader__source-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex: 0 0 auto;
  padding: 10px 16px;
  border-bottom: 1px solid var(--hairline-soft);
  background: var(--surface-raised);
}
.doc-reader__open-folder {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 13px;
  transition: background 140ms ease;
}
.doc-reader__open-folder:hover,
.doc-reader__open-folder:focus-visible {
  background: var(--bg-hover);
  outline: none;
}
.doc-reader__folder-input {
  display: none;
}
.doc-reader__source-caption {
  margin: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 只读声明贴着来源栏右端：本页零写入，读者需要一眼确认这一点。 */
.doc-reader__mode {
  margin-inline: auto 0;
  flex: none;
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}
.doc-reader__env-hint {
  margin: 0;
  padding: 6px 16px;
  border-bottom: 1px solid var(--hairline-soft);
  color: var(--text-muted);
  font-size: 12px;
}
.doc-reader__layout {
  display: flex;
  flex: 1;
  width: 100%;
  min-height: 0;
}
.doc-reader__pane-list {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 0 0 264px;
  min-width: 0;
  border-right: 1px solid var(--hairline-soft);
}
.doc-reader__pane-list > :first-child {
  flex: 1;
}
.doc-reader__pane-hint {
  margin: 0;
  padding: 10px 14px;
  border-top: 1px solid var(--hairline-soft);
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.6;
}
.doc-reader__pane-hint--warn {
  color: var(--warning);
}
.doc-reader__pane-preview {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 26px 32px 56px;
}
.doc-reader__preview-hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
}
.doc-reader__preview-hint--warn {
  color: var(--warning);
}
.doc-reader__markdown,
.doc-reader__json {
  max-width: 720px;
  margin-inline: auto;
  font-size: 14px;
  line-height: 1.85;
}
.doc-reader__md-title {
  margin: 0 0 14px;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.35;
}
.doc-reader__markdown :deep(h2) {
  margin: 1.6em 0 0.5em;
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--hairline-soft);
  font-size: 16px;
}
.doc-reader__markdown :deep(h3) {
  margin: 1.4em 0 0.4em;
  font-size: 15px;
}
.doc-reader__markdown :deep(p) {
  margin: 0.6em 0;
}
.doc-reader__markdown :deep(ul),
.doc-reader__markdown :deep(ol) {
  margin: 0.6em 0;
  padding-left: 1.6em;
}
.doc-reader__markdown :deep(blockquote) {
  margin: 0.8em 0;
  padding: 6px 14px;
  border-left: 3px solid var(--accent);
  background: var(--accent-light);
}
.doc-reader__markdown :deep(code) {
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--bg-tertiary);
  font-family: var(--font-mono);
  font-size: 0.9em;
}
.doc-reader__markdown :deep(pre) {
  overflow-x: auto;
  padding: 12px 14px;
  border-radius: 4px;
  background: var(--bg-tertiary);
  font-family: var(--font-mono);
  font-size: 12.5px;
}
.doc-reader__markdown :deep(pre code) {
  padding: 0;
  background: transparent;
}
.doc-reader__markdown :deep(table) {
  width: 100%;
  margin: 1em 0;
  border-collapse: collapse;
  font-size: 12.5px;
}
.doc-reader__markdown :deep(th),
.doc-reader__markdown :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--hairline-soft);
  text-align: left;
}
.doc-reader__markdown :deep(a) {
  color: var(--accent);
}
.doc-reader__text { white-space: pre-wrap; overflow-wrap: anywhere; }
.doc-reader__json pre {
  overflow-x: auto;
  padding: 14px 16px;
  border: 1px solid var(--hairline-soft);
  border-radius: 6px;
  background: var(--bg-primary);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
}
.doc-reader__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 380px;
  margin: 12vh auto 0;
  color: var(--text-muted);
  text-align: center;
}
.doc-reader__placeholder h2 {
  margin: 0;
  color: var(--text-secondary);
  font-size: 15px;
  font-weight: 600;
}
.doc-reader__placeholder p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
}

/* 390 单列堆叠：来源栏换行、文件列表压到预览上方 */
@media (max-width: 720px) {
  .doc-reader__source-bar {
    padding: 8px 12px;
  }
  .doc-reader__layout {
    flex-direction: column;
    overflow-y: auto;
  }
  .doc-reader__pane-list {
    flex: none;
    max-height: 42vh;
    border-right: 0;
    border-bottom: 1px solid var(--hairline-soft);
    overflow-y: visible;
  }
  .doc-reader__pane-preview {
    flex: none;
    padding: 18px 16px 48px;
    overflow: visible;
  }
}
@media (prefers-reduced-motion: reduce) {
  .doc-reader * { transition: none; }
}
@container workspace-sources (max-width: 720px) {
  .doc-reader__source-field { flex: 1 1 100%; }
  .doc-reader__layout { flex-direction: column; }
  .doc-reader__pane-list { flex: none; max-height: 240px; overflow-y: auto; border-right: 0; border-bottom: 1px solid var(--hairline-soft); }
  .doc-reader__pane-preview { flex: none; padding: 18px 12px 32px; }
}
</style>
