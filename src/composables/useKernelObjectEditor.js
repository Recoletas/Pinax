import { computed, reactive, ref, watch } from 'vue'
import { kernelRequest } from '../services/writing/kernelWritingBook.js'
import { authorOnlyEntries } from '../services/worldbook/kernelWorldbook.js'

export const objectTypes = { entity: '实体', event: '事件', concept: '概念' }
export const objectStatuses = { canon: '已确认', provisional: '待确认', deprecated: '已废弃' }
export const objectDomains = {
  foundations: '基础规则', geography: '地理', history: '历史', society: '社会',
  culture: '文化', technology: '技术', economy: '经济'
}
export const objectSections = {
  canonical_facts: { label: '正式事实', placeholder: '写下这项设定…' },
  in_universe_notes: { label: '世界内说法', placeholder: '记录人物或组织的看法、传言和误解…' },
  open_questions: { label: '待定问题', placeholder: '哪些细节还需要决定？' },
  author_notes: { label: '作者笔记', placeholder: '写下创作意图、秘密或后续安排…' }
}

const copy = value => JSON.parse(JSON.stringify(value))
const sectionKeys = ['in_universe_notes', 'open_questions', 'author_notes', 'status', 'domains', 'tags']
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Only this author-facing editor reads the three non-public sections. They
// never become part of a shared worldbook entry or manuscript suggestion.
export function useKernelObjectEditor(props, draft, notice) {
  const enabled = computed(() => props.worldbook?.storage === 'data-kernel')
  const section = ref('canonical_facts')
  const fields = ref({})
  const initial = ref({})
  const expectedHash = ref('')
  const filters = reactive({ type: '', status: '', domain: '', tag: '' })
  const extra = computed(() => enabled.value ? authorOnlyEntries(props.worldbook.id) : [])
  const changed = computed(() => Object.fromEntries(sectionKeys
    .filter(key => !same(fields.value[key], initial.value[key])).map(key => [key, fields.value[key]])))
  const dirty = computed(() => enabled.value && Object.keys(changed.value).length > 0)
  const text = computed({
    get: () => section.value === 'canonical_facts' ? draft.content : fields.value[section.value] || '',
    set: value => {
      if (section.value === 'canonical_facts') draft.content = value
      else fields.value[section.value] = value
    }
  })
  watch(() => props.worldbook.id, () => {
    for (const key of Object.keys(filters)) filters[key] = ''
    section.value = 'canonical_facts'
  })
  function matches(entry, query) {
    if (filters.type && filters.type !== entry.kernelType || filters.status && filters.status !== entry.kernelStatus ||
        filters.domain && !entry.kernelDomains?.includes(filters.domain) || filters.tag && !entry.kernelTags?.includes(filters.tag)) return false
    return !query || [entry.name, ...entry.aliases || [], entry.content].join('\n').toLowerCase().includes(query.toLowerCase())
  }
  function load(entry, retained) {
    initial.value = fields.value = {}
    expectedHash.value = ''
    if (!enabled.value || !entry) return
    try {
      const object = kernelRequest('object.get', { id: entry.id, graphDepth: 0, force: true }, props.worldbook.id)
      if (!object || object.contentHash !== entry.kernelSourceHash) throw new Error('设定文件已在外部修改，请先重新载入。')
      initial.value = Object.fromEntries(sectionKeys.map(key => [key, object[key] ?? []]))
      fields.value = { ...copy(initial.value), ...retained?.changes }
      expectedHash.value = retained?.expectedHash || object.contentHash
      if (expectedHash.value !== object.contentHash) notice.value = '设定文件已在外部修改，请先重新载入。'
    } catch (error) { notice.value = error.message }
  }
  const snapshot = () => enabled.value ? { expectedHash: expectedHash.value, changes: copy(changed.value) } : null
  function saved(entry, captured) {
    if (!enabled.value || !captured) return
    expectedHash.value = entry.kernelSourceHash
    initial.value = { ...initial.value, ...captured.changes }
  }
  return { enabled, section, fields, expectedHash, changed, dirty, text, filters, extra, matches, load, snapshot, saved }
}
