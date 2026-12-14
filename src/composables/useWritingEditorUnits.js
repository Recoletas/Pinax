import { Fragment, Slice } from '@tiptap/pm/model'
import { resolveEditorBlockSelection } from '../services/writing/writingEditorBlocks.js'
import { coversWritingDocument, isDirectWritingUnitParagraph, crossUnitTextSelection, writingUnitIds } from '../services/writing/writingIntegrityExtensions.js'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { getWritingDocumentMarkdown, writingDocumentToEditorContent } from '../services/writing/writingDocumentSchema.js'
import { createWritingUnitFromAuthoringTurn } from '../services/writing/writingAuthoringTurnImport.js'
import { normalizeParagraphsTransaction } from '../services/writing/writingParagraphNormalize.js'

export function useWritingEditorUnits({
  editor, props, currentDocument, getSelection
}) {
  function protectDestructiveSelection(operation = 'delete-selection') {
    const currentEditor = editor.value
    if (!currentEditor || currentEditor.state.selection.empty || typeof props.beforeDestructiveEdit !== 'function') return true
    const document = currentDocument.value
    return props.beforeDestructiveEdit({
      operation,
      document: document ? JSON.parse(JSON.stringify(document)) : null,
      markdown: getWritingDocumentMarkdown(document),
      selectionText: String(getSelection()?.text || ''),
      wholeDocument: coversWritingDocument(currentEditor.state)
    }) !== false
  }

  function sealEditorHistoryGroup(currentEditor = editor.value) {
    if (!currentEditor) return
    currentEditor.view.dispatch(
      closeHistory(currentEditor.state.tr).setMeta('addToHistory', false)
    )
  }

  function createPlainTextParagraphs(state, value, options = {}) {
    const paragraphType = state.schema.nodes.paragraph
    if (!paragraphType) return []
    const marks = Object.prototype.hasOwnProperty.call(options, 'marks')
      ? options.marks
      : (state.storedMarks || state.selection.$from.marks())
    const normalized = String(value).replace(/\r\n?/g, '\n')
    const lines = options.blankLineParagraphs ? normalized.split(/\n{2,}/) : normalized.split('\n')
    return lines.map((line) => paragraphType.create(
      {
        nodeId: `node-editor-paste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
        nodeRevision: 0,
        nodeKind: 'prose',
        rawMarkdown: null,
        leadingMarkdown: '',
        originalText: null
      },
      line ? state.schema.text(line, marks) : null
    ))
  }

  function replaceWholeWritingDocument(text = '', options = {}) {
    const currentEditor = editor.value
    if (!currentEditor) return false
    const { state } = currentEditor
    const unitType = state.schema.nodes.writingUnit
    const firstUnit = state.doc.firstChild
    if (!unitType || !firstUnit) return false
    const previousUnitIds = writingUnitIds(state.doc)
    const unitId = String(firstUnit.attrs?.unitId || `unit-editor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`)
    const paragraphs = options.blocks || createPlainTextParagraphs(state, text)
    if (!paragraphs.length) return false
    const replacementUnit = unitType.create({
      ...firstUnit.attrs,
      unitId,
      unitRevision: Number(firstUnit.attrs?.unitRevision || 0) + 1,
      unitKind: 'passage',
      sceneId: null,
      originRefs: []
    }, paragraphs)
    const transaction = state.tr
      .replaceWith(0, state.doc.content.size, replacementUnit)
      .setMeta('writingInputOrigin', options.origin === 'writing-agent' ? 'writing-agent' : 'structure')
      .setMeta('writingUnitTransition', {
        transitionId: `transition-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
        type: String(text) ? 'replace-all' : 'clear',
        keptUnitId: unitId,
        removedUnitId: null,
        removedUnitIds: previousUnitIds.filter((id) => id !== unitId),
        affectedUnitIds: previousUnitIds,
        nodeUnitMap: Object.fromEntries(paragraphs.map((node) => [node.attrs.nodeId, unitId]))
      })
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.max(1, transaction.doc.content.size - 1)), -1))
    currentEditor.view.dispatch(closeHistory(transaction))
    sealEditorHistoryGroup(currentEditor)
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return true
  }

  function insertPlainText(text, options = {}) {
    const currentEditor = editor.value
    const value = String(text ?? '')
    if (!currentEditor || !value) return false
    const origin = options.origin === 'writing-agent' ? 'writing-agent' : 'input'
    const normalized = value.replace(/\r\n?/g, '\n')
    const { state } = currentEditor
    if (coversWritingDocument(state)) {
      return replaceWholeWritingDocument(normalized, { origin })
    }
    if (crossUnitTextSelection(state)) {
      const paragraphs = createPlainTextParagraphs(state, normalized)
      return replaceAcrossWritingUnits(Slice.maxOpen(Fragment.fromArray(paragraphs)), paragraphs)
    }
    const transaction = state.tr.setMeta('writingInputOrigin', origin)
    if (normalized.includes('\n')) {
      const paragraphs = createPlainTextParagraphs(state, normalized)
      if (!paragraphs.length) return false
      transaction.replaceSelection(Slice.maxOpen(Fragment.fromArray(paragraphs)))
    } else {
      transaction.insertText(normalized, state.selection.from, state.selection.to)
    }
    currentEditor.view.dispatch(origin === 'writing-agent' ? closeHistory(transaction) : transaction)
    if (origin === 'writing-agent') sealEditorHistoryGroup(currentEditor)
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return true
  }

  function insertDivider() {
    const currentEditor = editor.value
    if (!currentEditor) return false
    const { state } = currentEditor
    const probe = state.selection.empty ? state.selection.from : Math.max(state.selection.from, state.selection.to - 1)
    const target = resolveEditorBlockSelection(currentEditor, probe, state.selection.to)
    const dividerType = state.schema.nodes.horizontalRule
    const paragraphType = state.schema.nodes.paragraph
    if (!target || !dividerType || !paragraphType) return false

    const freshNodeAttrs = (kind) => ({
      nodeId: `node-editor-${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
      nodeRevision: 0,
      nodeKind: kind === 'divider' ? 'divider' : 'prose',
      rawMarkdown: null,
      leadingMarkdown: '',
      originalText: null
    })
    const divider = dividerType.create(freshNodeAttrs('divider'))
    const blockEnd = target.pos + target.node.nodeSize
    const unitContentEnd = target.unitPos + 1 + target.unit.content.size
    const needsTrailingParagraph = blockEnd >= unitContentEnd
    const trailingParagraph = needsTrailingParagraph
      ? paragraphType.create(freshNodeAttrs('paragraph'))
      : null
    const replacement = trailingParagraph ? [divider, trailingParagraph] : [divider]
    const replaceEmptyBlock = state.selection.empty
      && target.node.type.name === 'paragraph'
      && !target.node.textContent
    const transaction = (replaceEmptyBlock
      ? state.tr.replaceWith(target.pos, blockEnd, replacement)
      : state.tr.insert(blockEnd, replacement))
      .setMeta('writingInputOrigin', 'structure')
    const selectionAnchor = replaceEmptyBlock ? target.pos + divider.nodeSize : blockEnd + divider.nodeSize
    transaction.setSelection(TextSelection.near(
      transaction.doc.resolve(Math.min(transaction.doc.content.size, selectionAnchor)),
      1
    ))
    currentEditor.view.dispatch(closeHistory(transaction).scrollIntoView())
    sealEditorHistoryGroup(currentEditor)
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return true
  }
  // 一次 AI 正文 = 一个新 writingUnit（plan Task 2.3 / worldbook scene closure Task 3）：
  // 原子插入 schema-v3 单元（稳定 unitId/nodeId + originRefs）。
  // 目标感知：afterUnitId 指定插入位置（目标单元之后）；目标缺失/revision 过期时
  // 返回 typed 失败，绝不静默回退到文档末尾。

  function insertAsNewWritingUnit({ text, originRefs, afterUnitId, expectedUnitRevision } = {}) {
    const currentEditor = editor.value
    const value = String(text ?? '')
    if (!currentEditor || !value) return { ok: false, reason: 'no-editor' }
    const originRef = Array.isArray(originRefs) ? originRefs[0] : null
    const created = createWritingUnitFromAuthoringTurn({ text: value, originRef })
    if (!created.ok) return { ok: false, reason: 'invalid-turn' }
    const schema = currentEditor.state.schema
    const unitType = schema.nodes.writingUnit
    if (!unitType) return { ok: false, reason: 'no-unit-type' }
    // 定位目标单元（顶层 writingUnit）。
    let target = null
    if (afterUnitId) {
      currentEditor.state.doc.forEach((node, offset) => {
        if (node.type.name === 'writingUnit' && node.attrs.unitId === afterUnitId) {
          target = { node, pos: offset }
        }
      })
      if (!target) return { ok: false, reason: 'target-unit-missing' }
      // 修订比较必须读 canonical 文档（currentDocument）：PM 节点的
      // unitRevision attrs 只在节点创建时写入，页面侧 revision 演进从不回写
      // PM attrs——旧 setContent 风暴掩盖了这一点，同内容守卫后暴露。
      const canonicalUnit = (currentDocument.value?.content || []).find(
        (unit) => unit?.attrs?.unitId === afterUnitId
      )
      const currentRevision = Number(
        (canonicalUnit || target.node).attrs?.unitRevision || 0
      )
      if (
        expectedUnitRevision !== null && expectedUnitRevision !== undefined
        && currentRevision !== Number(expectedUnitRevision || 0)
      ) {
        return { ok: false, reason: 'target-unit-stale' }
      }
    }
    const paragraphType = schema.nodes.paragraph
    const children = created.unit.content.map((node) => {
      const paragraph = paragraphType.create(
        { ...node.attrs, nodeKind: node.attrs.kind },
        node.content.map((inline) => schema.text(inline.text || ''))
      )
      return paragraph
    })
    const unitNode = unitType.create({
      unitId: created.unit.attrs.unitId,
      unitRevision: 0,
      unitKind: 'passage',
      sceneId: null,
      originRefs: [created.originRef]
    }, children)
    const replacedPlaceholder = Boolean(target
      && currentEditor.state.doc.childCount === 1
      && !target.node.textContent.trim())
    const insertPosition = target ? target.pos + target.node.nodeSize : Math.max(1, currentEditor.state.doc.content.size)
    const insertedStart = replacedPlaceholder ? target.pos : insertPosition
    const transaction = (replacedPlaceholder
      ? currentEditor.state.tr.replaceWith(target.pos, target.pos + target.node.nodeSize, unitNode)
      : currentEditor.state.tr.insert(insertPosition, unitNode))
      .setMeta('writingAgentInsert', true)
      .setMeta('writingInputOrigin', 'writing-agent')
      .setMeta('writingUnitTransition', {
        type: 'insert',
        keptUnitId: created.unit.attrs.unitId,
        createdUnitId: created.unit.attrs.unitId,
        removedUnitId: null,
        nodeUnitMap: Object.fromEntries(children.map((child) => [child.attrs.nodeId, created.unit.attrs.unitId]))
      })
    const insertedEnd = Math.min(transaction.doc.content.size, insertedStart + unitNode.nodeSize - 1)
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(insertedEnd), -1)).scrollIntoView()
    // AI 单元及其前后用户输入必须是三个独立 history events；否则 500ms
    // grouping 窗口内的一次 Undo 可能同时删掉用户上一笔或下一笔正文。
    currentEditor.view.dispatch(closeHistory(transaction))
    currentEditor.view.dispatch(closeHistory(currentEditor.state.tr).setMeta('addToHistory', false))
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return { ok: true, unitId: created.unit.attrs.unitId, replacedPlaceholder, focus: { unitId: created.unit.attrs.unitId, edge: 'end' } }
  }
  // 画师结果只以稳定 MediaAsset 引用进入正文。该命令在一次 ProseMirror
  // transaction 中插入独立 writingUnit；目标或 document revision 变化时
  // fail closed，调用方不能退回当前光标或文末。

  function insertMediaReference({
    mediaAssetId,
    alt = '正文插画',
    sourceRefs = [],
    afterUnitId,
    expectedUnitRevision,
    expectedDocumentRevision
  } = {}) {
    const currentEditor = editor.value
    const assetId = String(mediaAssetId || '').trim()
    const targetUnitId = String(afterUnitId || '').trim()
    if (!currentEditor || !assetId || !targetUnitId) return { ok: false, reason: 'invalid-media-reference' }
    if (expectedDocumentRevision !== undefined && expectedDocumentRevision !== null
      && String(currentDocument.value?.revision ?? '') !== String(expectedDocumentRevision)) {
      return { ok: false, reason: 'target-document-stale' }
    }

    let target = null
    currentEditor.state.doc.forEach((node, offset) => {
      if (node.type.name === 'writingUnit' && String(node.attrs?.unitId || '') === targetUnitId) {
        target = { node, pos: offset }
      }
    })
    if (!target) return { ok: false, reason: 'target-unit-missing' }
    const canonicalUnit = (currentDocument.value?.content || []).find((unit) => (
      String(unit?.attrs?.unitId || '') === targetUnitId
    ))
    if (!canonicalUnit) return { ok: false, reason: 'target-unit-missing' }
    if (expectedUnitRevision !== undefined && expectedUnitRevision !== null
      && Number(canonicalUnit.attrs?.unitRevision || 0) !== Number(expectedUnitRevision || 0)) {
      return { ok: false, reason: 'target-unit-stale' }
    }

    const schema = currentEditor.state.schema
    const unitType = schema.nodes.writingUnit
    const mediaType = schema.nodes.mediaReference
    if (!unitType || !mediaType) return { ok: false, reason: 'media-node-unavailable' }
    const createdAt = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
    const nodeId = `node-editor-media-${createdAt}`
    const unitId = `unit-editor-media-${createdAt}`
    const mediaNode = mediaType.create({
      nodeId,
      nodeRevision: 0,
      nodeKind: 'media-reference',
      rawMarkdown: null,
      leadingMarkdown: '\n',
      originalText: null,
      mediaAssetId: assetId,
      alt: String(alt || '正文插画').replace(/[\r\n]+/g, ' ').trim() || '正文插画',
      sourceRefs: Array.isArray(sourceRefs) ? sourceRefs : []
    })
    const unitNode = unitType.create({
      unitId,
      unitRevision: 0,
      unitKind: 'source',
      sceneId: null,
      originRefs: []
    }, [mediaNode])
    const insertPosition = target.pos + target.node.nodeSize
    const transaction = currentEditor.state.tr
      .insert(insertPosition, unitNode)
      .setMeta('authoringMediaInsert', {
        mediaAssetId: assetId,
        unitId,
        nodeId,
        afterUnitId: targetUnitId
      })
      .setMeta('writingInputOrigin', 'media-insert')
      .setMeta('writingUnitTransition', {
        type: 'insert-media',
        keptUnitId: unitId,
        createdUnitId: unitId,
        removedUnitId: null,
        nodeUnitMap: { [nodeId]: unitId }
      })
    transaction.setSelection(NodeSelection.create(transaction.doc, insertPosition + 1)).scrollIntoView()
    currentEditor.view.dispatch(closeHistory(transaction))
    currentEditor.view.dispatch(closeHistory(currentEditor.state.tr).setMeta('addToHistory', false))
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return { ok: true, unitId, nodeId, mediaAssetId: assetId, afterUnitId: targetUnitId }
  }

  function stableBatchId(seed = '') {
    let hash = 2166136261
    const value = String(seed || '')
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index)
      hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0).toString(16).padStart(8, '0')
  }
  // 一个 SceneBeatDraft = 一个编辑器 history event。全部 proposed units 在 dispatch
  // 前完成目标、revision、origin、节点与 ID 校验；中途任何失败都保持正文零写入。

  function insertWritingUnitBatch({ units = [], originRefs, sceneId = null, beatFingerprint = '', afterUnitId, expectedUnitRevision } = {}) {
    const currentEditor = editor.value
    const proposals = Array.isArray(units) ? units : []
    if (!currentEditor || !proposals.length) return { ok: false, reason: 'no-editor' }
    const originRef = Array.isArray(originRefs) ? originRefs[0] : null
    const schema = currentEditor.state.schema
    const unitType = schema.nodes.writingUnit
    const paragraphType = schema.nodes.paragraph
    if (!unitType || !paragraphType) return { ok: false, reason: 'no-unit-type' }

    let target = null
    if (afterUnitId) {
      currentEditor.state.doc.forEach((node, offset) => {
        if (node.type.name === 'writingUnit' && node.attrs.unitId === afterUnitId) target = { node, pos: offset }
      })
      if (!target) return { ok: false, reason: 'target-unit-missing' }
      const canonicalUnit = (currentDocument.value?.content || []).find(
        (unit) => unit?.attrs?.unitId === afterUnitId
      )
      const currentRevision = Number((canonicalUnit || target.node).attrs?.unitRevision || 0)
      if (expectedUnitRevision !== null && expectedUnitRevision !== undefined
        && currentRevision !== Number(expectedUnitRevision || 0)) {
        return { ok: false, reason: 'target-unit-stale' }
      }
    }

    const usedUnitIds = new Set()
    const usedNodeIds = new Set()
    currentEditor.state.doc.descendants((node) => {
      if (node.type.name === 'writingUnit' && node.attrs?.unitId) usedUnitIds.add(node.attrs.unitId)
      if (node.attrs?.nodeId) usedNodeIds.add(node.attrs.nodeId)
    })
    const createdUnits = []
    const unitNodes = []
    for (let index = 0; index < proposals.length; index += 1) {
      const proposal = proposals[index] || {}
      const value = String(proposal.text ?? '').trim()
      const created = createWritingUnitFromAuthoringTurn({ text: value, originRef })
      if (!created.ok) return { ok: false, reason: 'invalid-turn' }
      const stableSeed = `${beatFingerprint || originRef?.requestId || 'beat'}\u0000${proposal.draftUnitId || index}`
      const unitId = `unit-${stableBatchId(stableSeed)}`
      if (usedUnitIds.has(unitId)) return { ok: false, reason: 'duplicate-unit-id' }
      usedUnitIds.add(unitId)
      const children = created.unit.content.map((node, nodeIndex) => {
        const nodeId = `node-${stableBatchId(`${stableSeed}\u0000${nodeIndex}\u0000${node.content?.[0]?.text || ''}`)}`
        if (usedNodeIds.has(nodeId)) return null
        usedNodeIds.add(nodeId)
        return paragraphType.create(
          { ...node.attrs, nodeId, nodeKind: node.attrs.kind },
          node.content.map((inline) => schema.text(inline.text || ''))
        )
      })
      if (children.some((child) => !child)) return { ok: false, reason: 'duplicate-node-id' }
      const unitNode = unitType.create({
        unitId,
        unitRevision: 0,
        unitKind: 'passage',
        sceneId: sceneId || null,
        originRefs: [created.originRef]
      }, children)
      createdUnits.push({ unitId, draftUnitId: proposal.draftUnitId || '', text: value })
      unitNodes.push(unitNode)
    }

    const replacedPlaceholder = Boolean(target
      && currentEditor.state.doc.childCount === 1
      && !target.node.textContent.trim())
    const insertPosition = target ? target.pos + target.node.nodeSize : Math.max(1, currentEditor.state.doc.content.size)
    const insertedStart = replacedPlaceholder ? target.pos : insertPosition
    const fragment = Fragment.fromArray(unitNodes)
    const transaction = (replacedPlaceholder
      ? currentEditor.state.tr.replaceWith(target.pos, target.pos + target.node.nodeSize, fragment)
      : currentEditor.state.tr.insert(insertPosition, fragment))
      .setMeta('writingAgentInsert', true)
      .setMeta('writingInputOrigin', 'writing-agent')
      .setMeta('writingUnitTransition', {
        type: 'insert-batch',
        keptUnitId: createdUnits[0].unitId,
        createdUnitId: createdUnits[0].unitId,
        createdUnitIds: createdUnits.map((unit) => unit.unitId),
        removedUnitId: replacedPlaceholder ? afterUnitId : null,
        nodeUnitMap: Object.fromEntries(unitNodes.flatMap((unitNode, unitIndex) => (
          unitNode.content.content.map((child) => [child.attrs.nodeId, createdUnits[unitIndex].unitId])
        )))
      })
    const insertedSize = unitNodes.reduce((sum, node) => sum + node.nodeSize, 0)
    const insertedEnd = Math.min(transaction.doc.content.size, insertedStart + insertedSize - 1)
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(insertedEnd), -1)).scrollIntoView()
    currentEditor.view.dispatch(closeHistory(transaction))
    currentEditor.view.dispatch(closeHistory(currentEditor.state.tr).setMeta('addToHistory', false))
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return {
      ok: true,
      unitId: createdUnits[0].unitId,
      unitIds: createdUnits.map((unit) => unit.unitId),
      units: createdUnits,
      replacedPlaceholder,
      focus: { unitId: createdUnits.at(-1).unitId, edge: 'end' }
    }
  }
  // “重写当前块”保留稳定 unitId，并把整次替换压成一个 history event。
  // revision 守卫读取 canonical document；失败绝不回退为插入。

  function replaceWritingUnit({ text, originRefs, unitId, expectedUnitRevision } = {}) {
    const currentEditor = editor.value
    const value = String(text ?? '')
    if (!currentEditor || !value || !unitId) return { ok: false, reason: 'no-editor' }
    let target = null
    currentEditor.state.doc.forEach((node, offset) => {
      if (node.type.name === 'writingUnit' && node.attrs.unitId === unitId) target = { node, pos: offset }
    })
    if (!target) return { ok: false, reason: 'target-unit-missing' }
    const canonicalUnit = (currentDocument.value?.content || []).find(
      (unit) => unit?.attrs?.unitId === unitId
    )
    if (!canonicalUnit) return { ok: false, reason: 'target-unit-missing' }
    const currentRevision = Number((canonicalUnit || target.node).attrs?.unitRevision || 0)
    if (expectedUnitRevision !== null && expectedUnitRevision !== undefined
      && currentRevision !== Number(expectedUnitRevision || 0)) {
      return { ok: false, reason: 'target-unit-stale' }
    }
    const originRef = Array.isArray(originRefs) ? originRefs[0] : null
    const created = createWritingUnitFromAuthoringTurn({ text: value, originRef })
    if (!created.ok) return { ok: false, reason: 'invalid-turn' }
    const schema = currentEditor.state.schema
    const paragraphType = schema.nodes.paragraph
    const unitType = schema.nodes.writingUnit
    if (!paragraphType || !unitType) return { ok: false, reason: 'no-unit-type' }
    const children = created.unit.content.map((node) => paragraphType.create(
      { ...node.attrs, nodeKind: node.attrs.kind },
      node.content.map((inline) => schema.text(inline.text || ''))
    ))
    const replacement = unitType.create({
      unitId,
      unitRevision: currentRevision + 1,
      unitKind: target.node.attrs.unitKind || 'passage',
      sceneId: target.node.attrs.sceneId || null,
      originRefs: [...new Set([
        ...(Array.isArray(target.node.attrs.originRefs) ? target.node.attrs.originRefs : []),
        created.originRef
      ].filter(Boolean))]
    }, children)
    const transaction = currentEditor.state.tr
      .replaceWith(target.pos, target.pos + target.node.nodeSize, replacement)
      .setMeta('writingAgentReplace', true)
      .setMeta('writingInputOrigin', 'writing-agent')
    const replacementEnd = Math.min(transaction.doc.content.size, target.pos + replacement.nodeSize - 1)
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(replacementEnd), -1)).scrollIntoView()
    currentEditor.view.dispatch(closeHistory(transaction))
    currentEditor.view.dispatch(closeHistory(currentEditor.state.tr).setMeta('addToHistory', false))
    currentEditor.commands.focus(undefined, { scrollIntoView: false })
    return {
      ok: true,
      unitId,
      replacedUnit: true,
      beforeUnit: JSON.parse(JSON.stringify(canonicalUnit)),
      focus: { unitId, edge: 'end' }
    }
  }
  // 整理段落：一次可撤销事务，把“每行一段”的导入文本拆成真正段落。

  function normalizeParagraphs({ title = '' } = {}) {
    const currentEditor = editor.value
    if (!currentEditor || !props.editable) return { ok: false, reason: 'no-editor' }
    const result = normalizeParagraphsTransaction(currentEditor.state, { title })
    if (!result.tr) return { ok: true, changed: false, ...result, tr: undefined }
    sealEditorHistoryGroup(currentEditor)
    currentEditor.view.dispatch(result.tr.setMeta('writingInputOrigin', 'paragraph-normalize'))
    sealEditorHistoryGroup(currentEditor)
    return { ok: true, changed: true, splitParagraphs: result.splitParagraphs, strippedIndents: result.strippedIndents, removedTitle: result.removedTitle }
  }
  // 重写撤销/重做使用确切 schema-v3 单元快照，避免把目标 unitId 当成一次
  // “插入/删除”历史。事务不进入 PM history；页面 sidecar receipt 负责方向与持久化。

  function restoreWritingUnitSnapshot({ unitId, snapshot } = {}) {
    const currentEditor = editor.value
    if (!currentEditor || !unitId || !snapshot) return { ok: false, reason: 'snapshot-missing' }
    let target = null
    currentEditor.state.doc.forEach((node, offset) => {
      if (node.type.name === 'writingUnit' && node.attrs.unitId === unitId) target = { node, pos: offset }
    })
    if (!target) return { ok: false, reason: 'target-unit-missing' }
    const content = writingDocumentToEditorContent({ schemaVersion: 3, revision: 0, content: [snapshot], meta: {} })
    const json = content?.[0]
    if (!json) return { ok: false, reason: 'snapshot-invalid' }
    let replacement
    try {
      replacement = currentEditor.state.schema.nodeFromJSON(json)
    } catch {
      return { ok: false, reason: 'snapshot-invalid' }
    }
    const transaction = currentEditor.state.tr
      .replaceWith(target.pos, target.pos + target.node.nodeSize, replacement)
      .setMeta('addToHistory', false)
      .setMeta('writingInputOrigin', 'historyRestore')
    currentEditor.view.dispatch(transaction)
    return { ok: true, unitId }
  }

  function splitWritingUnit() {
    const changed = Boolean(editor.value?.chain().focus(undefined, { scrollIntoView: false }).splitWritingUnit().run())
    if (changed) sealEditorHistoryGroup()
    return changed
  }

  function mergeWritingUnit(direction = 'previous') {
    const changed = Boolean(editor.value?.chain().focus(undefined, { scrollIntoView: false }).mergeWritingUnit(direction).run())
    if (changed) sealEditorHistoryGroup()
    return changed
  }

  function moveWritingUnit(direction) {
    const changed = Boolean(editor.value?.chain().focus(undefined, { scrollIntoView: false }).moveWritingUnit(direction).run())
    if (changed) sealEditorHistoryGroup()
    return changed
  }

  function replaceAcrossWritingUnits(replacement = null, replacementBlocks = null) {
    if (!editor.value?.isEditable || !protectDestructiveSelection(replacement ? 'replace-selection' : 'delete-selection')) return false
    const { state, view } = editor.value
    const { selection } = state
    if (!(selection instanceof TextSelection) || selection.empty) return false
    const { $from, $to } = selection
    // A complete paragraph selection includes its surrounding block boundary.
    // Exclude the empty shells that a text-only delete would leave at its ends.
    const from = isDirectWritingUnitParagraph($from) && $from.parentOffset === 0 ? $from.before() : selection.from
    const to = isDirectWritingUnitParagraph($to) && $to.parentOffset === $to.parent.content.size ? $to.after() : selection.to
    const transaction = state.tr
    const selectedUnits = []
    state.doc.forEach((unit, pos) => {
      if (pos < to && pos + unit.nodeSize > from) selectedUnits.push({ unit, pos })
    })
    const removedUnitIds = []
    // Work right to left so unit offsets stay valid. Cutting each unit keeps
    // the identities of surviving paragraphs and the scenes they belong to.
    for (const { unit, pos } of selectedUnits.reverse()) {
      const contentStart = pos + 1
      const start = Math.max(0, from - contentStart)
      const end = Math.min(unit.content.size, to - contentStart)
      const remaining = unit.content.cut(0, start).append(unit.content.cut(end))
      if (remaining.size) transaction.replaceWith(pos, pos + unit.nodeSize, unit.copy(remaining))
      else {
        removedUnitIds.push(unit.attrs.unitId)
        transaction.delete(pos, pos + unit.nodeSize)
      }
    }
    if (!transaction.docChanged) return false
    if (!writingUnitIds(transaction.doc).every(Boolean)) return false
    const cursor = Math.min(from, transaction.doc.content.size)
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(cursor), 1))
    if (replacement) {
      if ($from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size && replacementBlocks) {
        const head = transaction.selection.$head
        const boundary = head.depth >= 2 ? (head.parentOffset ? head.after(2) : head.before(2)) : head.pos
        transaction.insert(boundary, replacementBlocks)
        const end = boundary + Fragment.fromArray(replacementBlocks).size
        transaction.setSelection(TextSelection.near(transaction.doc.resolve(end), -1))
      } else {
        transaction.replaceSelection(replacement)
      }
    }
    const nodeUnitMap = {}
    transaction.doc.forEach(unit => unit.forEach(node => {
      if (node.attrs.nodeId) nodeUnitMap[node.attrs.nodeId] = unit.attrs.unitId
    }))
    transaction.setMeta('writingInputOrigin', 'structure')
    transaction.setMeta('writingUnitTransition', {
      transitionId: crypto.randomUUID(),
      type: 'delete-range',
      removedUnitIds,
      nodeUnitMap
    })
    view.dispatch(closeHistory(transaction).scrollIntoView())
    return true
  }

  function deleteSelection() {
    if (!editor.value?.isEditable) return false
    if (crossUnitTextSelection(editor.value.state) && !coversWritingDocument(editor.value.state)) return replaceAcrossWritingUnits()
    if (!protectDestructiveSelection('delete-selection')) return false
    if (coversWritingDocument(editor.value.state)) return replaceWholeWritingDocument('', { origin: 'structure' })
    return editor.value.chain().focus(undefined, { scrollIntoView: false }).deleteSelection().run()
  }

  return {
    sealEditorHistoryGroup, createPlainTextParagraphs, replaceWholeWritingDocument,
    insertPlainText, insertDivider, insertAsNewWritingUnit, insertMediaReference,
    insertWritingUnitBatch, replaceWritingUnit, normalizeParagraphs, restoreWritingUnitSnapshot,
    splitWritingUnit, mergeWritingUnit, moveWritingUnit, replaceAcrossWritingUnits,
    deleteSelection
  }
}
