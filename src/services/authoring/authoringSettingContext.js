import { buildWritingWorldbookMentions } from '../writing/writingWorldbookMentions.js'
import { resolveWritingAnnotation } from '../writing/writingAnnotations.js'
import { resolveWritingWorldbookReference } from '../writing/writingWorldbookReferences.js'

const GROUPS = [
  ['selection', '选中文字'],
  ['paragraph', '当前文本块'],
  ['references', '本段批注引用'],
  ['nearby', '前文相邻段落'],
  ['scene', '当前场景'],
  ['ambiguous', '同名候选'],
  ['constraints', '常驻约束']
]
const MAX_VISIBLE_OCCURRENCES = 3
const CONSTRAINT_TYPES = new Set(['rule', 'style', 'forbidden'])
const SCENE_HINT_LOOKBACK = 20
const SCENE_TRANSITION = /^\s*(?:次日|翌日|翌晨|第二天|数日后|几天后|当天晚上|另一方面|与此同时)/u

function text(value) { return String(value ?? '').trim() }
function list(value) { return Array.isArray(value) ? value : [] }

function nodeText(node) {
  return typeof node?.text === 'string' ? node.text : list(node?.content).map(nodeText).join('')
}

function flattenDocument(document) {
  return list(document?.content).flatMap(unit => list(unit?.content).map(node => ({
    nodeId: text(node?.attrs?.nodeId || node?.attrs?.blockId),
    unitId: text(unit?.attrs?.unitId),
    text: nodeText(node),
    boundary: ['sceneHeading', 'divider'].includes(node?.type) || ['scene-heading', 'divider'].includes(node?.attrs?.kind)
  })))
}

function blockOffset(block, value) {
  return Math.max(0, Math.min(block.text.length, Number(value) || 0))
}

function sceneTextAt(blocks, startAt, sceneAnchors, previousBlocks) {
  const boundaries = new Set(sceneAnchors.map(anchor => text(anchor.unitId)).filter(Boolean))
  const included = [{ ...blocks[startAt], distance: 0 }]
  for (let index = startAt - 1; index >= 0 && included.length <= previousBlocks; index -= 1) {
    const block = blocks[index]
    const next = blocks[index + 1]
    if (next.boundary || block.boundary || SCENE_TRANSITION.test(next.text)
      || (next.unitId !== block.unitId && boundaries.has(next.unitId))) break
    if (block.nodeId && block.text.trim()) included.push({ ...block, distance: included.length })
  }
  return included
}

export function buildAuthoringCaretContext(document, selection, { previousBlocks = 2, sceneAnchors = [] } = {}) {
  const empty = { key: '', nodeId: '', unitId: '', blocks: [], sceneBlocks: [], sceneAnchors }
  if (selection?.hasExplicitPosition === false) return empty
  if (selection?.documentRevision != null && document?.revision != null &&
      Number(selection.documentRevision) !== Number(document.revision)) return empty
  const blocks = flattenDocument(document)
  const startAt = blocks.findIndex(block => block.nodeId && block.nodeId === text(selection?.startNodeId || selection?.nodeId))
  if (startAt < 0 || (selection.unitId && text(selection.unitId) !== blocks[startAt].unitId)) return empty
  const current = blocks[startAt]
  const start = blockOffset(current, selection.selectionLocalStart ?? selection.cursorLocalOffset)
  const selected = selection.empty === false || Boolean(text(selection.text))
  if (selected) {
    const endAt = blocks.findIndex(block => block.nodeId === text(selection.endNodeId || current.nodeId))
    if (endAt < startAt) return empty
    const ranges = blocks.slice(startAt, endAt + 1).map((block, index) => ({
      ...block,
      start: index === 0 ? start : 0,
      end: index === endAt - startAt
        ? blockOffset(block, selection.selectionLocalEnd ?? (endAt === startAt ? start + String(selection.text || '').length : block.text.length))
        : block.text.length,
      distance: index,
      group: 'selection'
    })).filter(block => block.nodeId && block.end > block.start)
    if (!ranges.length) return empty
    const focusAt = text(selection.focusNodeId) === current.nodeId ? startAt : endAt
    const focus = blocks[focusAt]
    const key = JSON.stringify(['selection', current.nodeId, start, blocks[endAt].nodeId, ranges.at(-1).end, focus.nodeId])
    return { key, nodeId: focus.nodeId, unitId: focus.unitId, blocks: ranges,
      sceneBlocks: sceneTextAt(blocks, focusAt, sceneAnchors, SCENE_HINT_LOOKBACK), sceneAnchors }
  }

  const sceneBlocks = sceneTextAt(blocks, startAt, sceneAnchors, Math.max(SCENE_HINT_LOOKBACK, previousBlocks))
  const ranges = sceneBlocks.slice(0, previousBlocks + 1).map(block => ({ ...block, start: 0, end: block.text.length,
    ...(block.distance ? { group: 'nearby' } : { cursor: start, group: 'paragraph' }) }))
  return { key: current.nodeId, nodeId: current.nodeId, unitId: current.unitId, blocks: ranges, sceneBlocks, sceneAnchors }
}

export function extractAuthoringCaretWindow(selection, { before = 240 } = {}) {
  const node = text(selection?.currentNodeText)
  const offset = Math.max(0, Math.min(node.length, Number(selection?.cursorLocalOffset) || 0))
  return node ? node.slice(Math.max(0, offset - before), offset) : text(selection?.beforeText).slice(-before)
}

function excerpt(source, start, end) {
  const from = Math.max(0, start - 24)
  const to = Math.min(source.length, end + 24)
  return `${from ? '…' : ''}${source.slice(from, to)}${to < source.length ? '…' : ''}`
}

function mentionsForBlocks(blocks, worldbook) {
  const document = { content: [{ content: blocks.map(block => ({ attrs: { nodeId: block.nodeId }, text: block.text })) }] }
  const byId = new Map(blocks.map(block => [block.nodeId, block]))
  return buildWritingWorldbookMentions(document, worldbook, { max: Infinity }).flatMap(mention => {
    const block = byId.get(mention.nodeId)
    if (mention.start < block.start || mention.end > block.end) return []
    const cursorDistance = block.cursor == null ? block.text.length - mention.end
      : Math.max(block.cursor - mention.end, mention.start - block.cursor, 0)
    return [{ ...mention, group: block.group, unitId: block.unitId, distance: block.distance, cursorDistance,
      excerpt: excerpt(block.text, mention.start, mention.end) }]
  }).sort((left, right) => left.distance - right.distance || left.cursorDistance - right.cursorDistance || left.start - right.start)
}

function referenceIds(annotations, document, worldbook, blocks) {
  const current = blocks.filter(block => block.group !== 'nearby')
  if (!document || !current.length) return []
  return list(annotations).flatMap(annotation => {
    if (!annotation?.references?.length) return []
    const resolved = resolveWritingAnnotation(annotation, document)
    if (!resolved || resolved.status === 'orphaned') return []
    const nodeIds = resolved.range?.nodeIds || [resolved.target?.nodeId]
    const overlaps = current.some(block => {
      if (!nodeIds.includes(block.nodeId)) return false
      if (block.group !== 'selection') return true
      const start = resolved.range?.start || { nodeId: resolved.target?.nodeId, offset: resolved.target?.start }
      const end = resolved.range?.end || { nodeId: resolved.target?.nodeId, offset: resolved.target?.end }
      return (block.nodeId !== start.nodeId || block.end > start.offset) &&
        (block.nodeId !== end.nodeId || block.start < end.offset)
    })
    if (!overlaps) return []
    return resolved.references.map(reference => resolveWritingWorldbookReference(reference, worldbook))
      .filter(reference => reference && reference.status !== 'missing').map(reference => reference.entryId)
  })
}

function sceneEntryIds(projection, worldbook, { unitId, sceneAnchors = [] }) {
  if (!unitId || !['explicit', 'inherited'].includes(projection?.anchorStatus)
    || text(projection.worldbookId) !== text(worldbook?.id) || text(projection.activeUnitId) !== unitId) return []
  const anchor = sceneAnchors.find(item => item.id === projection.anchorId)
  const present = list(projection.presentCharacters).map(item => item?.id)
  const events = list(projection.unresolvedEvents).flatMap(event =>
    list(event.sourceRefs).map(reference => String(reference).match(/^worldbook-entry:(.+)$/u)?.[1]))
  return [projection.location?.id, anchor?.viewpointCharacterId, ...present, ...events].map(text).filter(Boolean)
}

function itemFor(entry, label, currentUse = null) {
  return { id: String(entry.id), name: text(entry.name) || '未命名设定', type: text(entry.type) || 'general',
    content: text(entry.content), entry, reasons: [label], currentUse }
}

export function buildAuthoringSettingContext({ worldbook, document = null, caretContext = null,
  sceneProjection = null, annotations = [], includeEntry = () => true, limit = 12 } = {}) {
  const blocks = list(caretContext?.blocks)
  if (!worldbook?.id || !blocks.length) return { groups: [], total: 0 }
  const entries = new Map(list(worldbook.entries).filter(entry => entry?.id && includeEntry(entry)).map(entry => [String(entry.id), entry]))
  const matches = mentionsForBlocks(blocks, worldbook)
  const buckets = new Map(GROUPS.map(([key]) => [key, new Map()]))
  const put = (key, id, mention = null) => {
    const entry = entries.get(id)
    const bucket = buckets.get(key)
    if (entry && !bucket.has(id)) bucket.set(id, { entry, mention })
  }
  for (const match of matches) {
    if (match.ambiguous) match.entryIds.forEach(id => put('ambiguous', id, match))
    else put(match.group, match.entryId, match)
  }
  referenceIds(annotations, document, worldbook, blocks).forEach(id => put('references', id))
  sceneEntryIds(sceneProjection, worldbook, caretContext).forEach(id => put('scene', id))
  for (const entry of entries.values()) {
    if (CONSTRAINT_TYPES.has(entry.type) && entry.injection?.mode === 'constant' && entry.enabled !== false) {
      put('constraints', String(entry.id))
    }
  }
  const seen = new Set()
  const groups = []
  for (const [key, label] of GROUPS) {
    const items = []
    for (const [id, { entry, mention }] of buckets.get(key)) {
      if (seen.size >= limit) break
      if (seen.has(id)) continue
      seen.add(id)
      items.push(itemFor(entry, label, mention))
    }
    if (items.length) groups.push({ key, label, items })
  }
  return { groups, total: seen.size }
}

export function buildAuthoringSettingDetail(entry, document, caretContext) {
  if (!entry?.id) return null
  const worldbook = { id: 'detail', entries: [entry] }
  const blocks = flattenDocument(document).map(block => ({ ...block, start: 0, end: block.text.length })).filter(block => block.nodeId)
  const occurrences = mentionsForBlocks(blocks, worldbook)
  const current = mentionsForBlocks(list(caretContext?.blocks), worldbook)[0] || null
  const label = GROUPS.find(([key]) => key === current?.group)?.[1] || '从设定目录打开'
  return { ...itemFor(entry, label, current), occurrences: occurrences.slice(0, MAX_VISIBLE_OCCURRENCES), occurrenceCount: occurrences.length }
}
