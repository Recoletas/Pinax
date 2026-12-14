import { entryTypeForObject, categories } from '../../../shared/worldObjectView.js'
import { WORLD_ENTRY_TYPES } from '@pinax/core/domain/worldObjectTypes'
import { activeKernelWritingBookId, kernelRequest, kernelWritingBookTitle } from '../writing/kernelWritingBook.js'
import { mutationFailure, mutationSuccess } from '../storage/durableMutationResult.js'
import { sha256HexOfText } from '../storage/backupHash.js'
import { parseCharacterEntryProfile } from '../characterCard.js'

const list = values => [...new Set((values || []).map(value => String(value).trim()).filter(Boolean))]
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const label = (tags, prefix) => tags.find(tag => tag.startsWith(prefix))?.slice(prefix.length) || ''
function invalid(field, message) {
  throw Object.assign(new Error(message), { code: 'INVALID_OBJECT_SCHEMA', details: { field } })
}

function objectType(entry) {
  if (typeof entry.type !== 'string' || !Object.hasOwn(WORLD_ENTRY_TYPES, entry.type)) {
    invalid('type', '请选择设定类型，必须明确属于实体、事件或概念。')
  }
  const type = WORLD_ENTRY_TYPES[entry.type]
  if (entry.kernelType !== undefined && type !== entry.kernelType) invalid('type', '设定类别与对象类型不一致。')
  return type
}

function projectEntry(object) {
  const { id, title, updatedAt, aliases = [], tags = [], profile = {}, contentHash, canonical_facts, relations = [] } = object
  const type = entryTypeForObject(object)
  const entry = {
    id, name: title, type, content: canonical_facts || '', aliases, keys: list([title, ...aliases]), keysSecondary: [],
    profile: { template: label(tags, '模板:') || 'free', values: profile },
    relations: relations.map(({ target, ...edge }) => ({ to: target, ...edge })),
    links: list(relations.map(row => row.target)),
    injection: { mode: tags.includes('常驻') ? 'constant' : 'selective', group: label(tags, '分组:') },
    metadata: { updatedAt: Date.parse(updatedAt) },
    kernelSourceHash: contentHash, kernelType: object.type, kernelTags: tags, kernelDomains: object.domains || [], kernelStatus: object.status
  }
  if (type === 'character') {
    const parsed = parseCharacterEntryProfile(entry)
    entry.metadata.characterProfile = Object.fromEntries(Object.entries(parsed).filter(([, value]) => value))
  }
  return entry
}

export function authorOnlyEntries(id) {
  return kernelRequest('object.directory', { scope: 'nonCanonical' }, id).map(projectEntry)
}

// The shell compares updatedAt to reject older views. A digest is suitable
// for equality, but has no temporal ordering, especially on deletion.
let lastRevision
export function kernelWorldbook(id = activeKernelWritingBookId()) {
  const rows = kernelRequest('object.directory', {}, id)
  const entries = rows.map(projectEntry)
  const revision = sha256HexOfText(JSON.stringify(rows.map(row => [row.id, row.contentHash])))
  if (lastRevision?.id !== id || lastRevision.digest !== revision) {
    lastRevision = { id, digest: revision, updatedAt: Math.max(Date.now(), (lastRevision?.updatedAt || 0) + 1) }
  }
  return { id, name: kernelWritingBookTitle(), entries, groups: [], sourceDocuments: [],
    kernelRevision: revision, updatedAt: lastRevision.updatedAt, storage: 'data-kernel' }
}

export function kernelWorldbookItem(key) {
  const id = activeKernelWritingBookId()
  if (key === 'active_worldbook_id') return id
  if (key === 'worldbook_' + id) return kernelWorldbook(id)
  if (key === 'worldbooks_index') {
    const { name, entries, updatedAt } = kernelWorldbook(id)
    return [{ id, name, entryCount: entries.length, updatedAt }]
  }
  return null
}

function objectFields(before, next) {
  const fields = {}
  const changed = key => !before || !same(before[key], next[key])
  if (changed('name')) {
    if (typeof next.name !== 'string' || !next.name.trim()) invalid('title', '请填写设定名称。')
    fields.title = next.name.trim()
  }
  if (changed('content')) {
    if (typeof next.content !== 'string') invalid('canonical_facts', '设定正文须为文本。')
    fields.canonical_facts = next.content.replace(/\r\n?/gu, '\n')
  }
  if (changed('type')) fields.type = objectType(next)
  if (changed('aliases') || changed('keys')) {
    const aliases = !before ? [...(next.aliases || []), ...(next.keys || [])] : changed('aliases') ? next.aliases : next.keys
    fields.aliases = list(aliases).filter(value => value !== next.name)
  }
  const beforeTemplate = before?.profile?.template || 'free'
  const template = next.profile?.template || 'free'
  if (!same(before?.profile?.values, next.profile?.values)) fields.profile = next.profile?.values || {}
  if (changed('type') || beforeTemplate !== template || changed('injection') || next.kernelUserTags) {
    let tags = before?.kernelTags || []
    if (next.kernelUserTags) tags = [...next.kernelUserTags, ...tags.filter(tag => /^(分组:|模板:|常驻$)/u.test(tag))]
    if (changed('type')) tags = [categories[next.type], ...tags.filter(tag => tag !== categories[before?.type])]
    if (beforeTemplate !== template) {
      tags = tags.filter(tag => !tag.startsWith('模板:'))
      if (template !== 'free') tags.push('模板:' + template)
    }
    if (changed('injection')) {
      tags = tags.filter(tag => !tag.startsWith('分组:') && tag !== '常驻')
      if (next.injection?.group) tags.push('分组:' + next.injection.group.trim())
      if (next.injection?.mode === 'constant') tags.push('常驻')
    }
    if (next.kernelUserTags && !tags.includes(categories[next.type])) tags.unshift(categories[next.type])
    fields.tags = list(tags)
  }
  if (!same(before?.relations || [], next.relations || [])) {
    if (!Array.isArray(next.relations)) throw new Error('关系需要使用目标条目和关系类型。')
    fields.relations = next.relations.map(({ to, ...edge }) => {
      if (edge.src || edge.weight != null || !/^[a-z][a-z0-9_]{1,47}$/u.test(edge.type)) throw new Error('关系类型须为英文小写标识，暂不支持权重或来源。')
      return { ...edge, target: to }
    })
  }
  if (next.kernelSections) {
    for (const field of ['in_universe_notes', 'open_questions', 'author_notes', 'status', 'domains', 'tags']) {
      if (Object.hasOwn(next.kernelSections, field)) fields[field] = next.kernelSections[field]
    }
  }
  if (!same(before?.sourceRefs || [], next.sourceRefs || [])) throw new Error('请在资料页管理原文引用。')
  return fields
}

export function kernelObjectEdit(before, next, expectedHash = before?.kernelSourceHash) {
  if (!next) return { action: 'delete', id: before.id, expectedHash }
  const fields = objectFields(before, next)
  if (!before) return { action: 'create', expectedHash: null, object: { id: next.id, status: 'canon', updatedAt: new Date().toISOString(), ...fields } }
  if (!Object.keys(fields).length) return null
  return { action: 'save', id: before.id, expectedHash, fields, publicRelations: true }
}

const commands = { create: 'object.upsert', save: 'object.patch', delete: 'object.delete' }

export function createKernelEntryWriter(readSnapshot) {
  async function write(store, id, operation, entryId, updates, options) {
    try {
      if (id !== activeKernelWritingBookId()) {
        throw Object.assign(new Error('作品已切换，请重新打开设定。'), { code: 'PROJECT_CHANGED' })
      }
      let current = null
      if (operation !== 'create') {
        const source = store.activeWorldbook?.id === id ? store.activeWorldbook : readSnapshot(id)
        current = source.entries.find(row => row.id === entryId) || authorOnlyEntries(id).find(row => row.id === entryId)
        if (!current) throw Object.assign(new Error('未找到该设定。'), { code: 'NOT_FOUND' })
      }
      const next = operation === 'delete' ? null : { ...current, ...updates, id: entryId }
      if (current && next && current.type !== next.type && !Object.hasOwn(updates, 'kernelType')) delete next.kernelType
      const edit = kernelObjectEdit(current, next, options.expectedHash)
      if (!edit) return mutationSuccess({ entry: current })
      const result = kernelRequest(commands[operation], edit, id)
      const snapshot = readSnapshot(id)
      store.activeWorldbook = snapshot
      store.worldbooksIndex = [{ id, name: snapshot.name, entryCount: snapshot.entries.length, updatedAt: snapshot.updatedAt }]
      store.lastError = ''
      const saved = { indexUpdated: result.indexUpdated }
      if (operation === 'delete') return mutationSuccess({ ...saved, deleted: true })
      const entry = snapshot.entries.find(row => row.id === entryId) || authorOnlyEntries(id).find(row => row.id === entryId)
      return mutationSuccess({ ...saved, entry })
    } catch (error) {
      store.lastError = error.code === 'CONFLICT' ? '设定文件已在外部修改，请先重新载入。' : error.message
      return mutationFailure(error.code || 'worldbook-mutation-failed', { message: store.lastError, details: error.details })
    }
  }
  return {
    create: (store, id, data, options) => write(store, id, 'create', crypto.randomUUID(), data, options),
    update: (store, id, entryId, updates, options) => write(store, id, 'save', entryId, updates, options),
    delete: (store, id, entryId, options) => write(store, id, 'delete', entryId, null, options)
  }
}
