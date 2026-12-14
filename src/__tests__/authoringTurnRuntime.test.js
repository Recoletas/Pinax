import { describe, expect, it, vi } from 'vitest'
import { validateAgentContextEnvelope } from '../../shared/agentContextContract.js'
import { createNarrativeSceneWorkflow } from '../services/agents/authoring/narrativeSceneWorkflow.js'
import {
  AUTHORING_NARRATIVE_RUN_ERROR_CODES,
  createAuthoringNarrativeRun
} from '../services/agents/authoring/authoringNarrativeRun.js'
import { createAuthoringCommandRuntime } from '../services/agents/authoring/authoringRuntime.js'
import { applyAgentResultTransaction } from '../services/agents/agentResultTransaction.js'
import { shouldDispatchAuthoringObservers } from '../services/agents/authoring/authoringObserverDispatch.js'
import {
  AUTHORING_TURN_TASK_IDS,
  buildAuthoringTurnIntent,
  proseContainsControlIntent
} from '../services/agents/authoring/authoringTurnContract.js'
import { buildDocumentRevision } from '../services/agents/authoring/authoringTextTransaction.js'
import { useAuthoringTask } from '../composables/useAuthoringTask.js'
import { createWritingDocument, getWritingDocumentMarkdown, validateWritingDocument } from '../services/writing/writingDocumentSchema.js'
import {
  buildAuthoringTurnOriginRef,
  insertAuthoringTurnAfterUnit
} from '../services/writing/writingAuthoringTurnImport.js'

const DOC_TEXT = '潮水漫过台阶，林昭站在岸边。'

function makeTurn(overrides = {}) {
  const result = buildAuthoringTurnIntent({
    kind: 'action',
    actorId: 'char_lina',
    instruction: '让守卫拦住她',
    ...overrides
  })
  expect(result.ok).toBe(true)
  return result.turn
}

describe('narrative turn execution', () => {
  it('keeps control instructions out of prose and passes through the selected direction', async () => {
    const turn = makeTurn()
    const receipt = { kind: 'authoring-selected-direction-receipt', title: '正面核对', fingerprint: 'selection-1' }
    const runTurn = vi.fn().mockResolvedValueOnce({
      text: ':::action\n莉娜推开档案室的门。\n:::thought|莉娜\n她意识到总册被人动过。',
      selectedDirectionReceipt: receipt
    }).mockResolvedValueOnce({ text: '潮水又涨了一截。' }).mockResolvedValueOnce({ text: turn.controlIntent.text })
    const workflow = createNarrativeSceneWorkflow({ runTurn })
    const run = (id, intent) => workflow.run({
      task: { id }, request: { target: { revision: 'doc-r1' }, intent, options: {} }, context: { envelope: {}, ledger: {} }
    })
    const result = await run(AUTHORING_TURN_TASK_IDS.action, { turn })
    expect(runTurn.mock.calls[0][0]).toMatchObject({ intentMode: 'advance', turn: { kind: 'action' } })
    expect(result).toMatchObject({
      effectPolicy: 'direct-text',
      actions: [{ type: 'text-insert', content: '莉娜推开档案室的门。\n\n她意识到总册被人动过。' }],
      boundaryHints: [{ split: true, reason: 'rhetorical-shift', source: 'response-transport' }],
      selectedDirectionReceipt: receipt
    })
    await run('authoring.continue', {})
    expect(runTurn.mock.lastCall[0]).toMatchObject({ turn: null, intentMode: 'continue' })
    await expect(run(AUTHORING_TURN_TASK_IDS.action, { turn })).rejects.toMatchObject({ code: 'AGENT_CONTROL_TEXT_LEAK' })
    const event = makeTurn({ instruction: '守卫拦住她' })
    expect(proseContainsControlIntent('守卫拦住她的去路，她被迫停下。', event)).toBe(false)
    expect(proseContainsControlIntent('用户指令：守卫拦住她', event)).toBe(true)
  })

  it('uses the frozen scene, retains required blocks and rejects stale or unauthorized results', async () => {
    const deepFreeze = (value) => {
      if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
      for (const child of Object.values(value)) deepFreeze(child)
      return Object.freeze(value)
    }
    const sceneProjection = {
      schemaVersion: 1,
      projectId: 'book-1',
      chapterId: 'ch-9',
      activeUnitId: 'unit-1',
      projectionFingerprint: 'scene-fp-1',
      location: { id: 'dock' }
    }
    const includedText = '只允许光标前的正文。'
    const contextCallReceipts = [{ kind: 'model-call-receipt', callIndex: 0, manifestFingerprint: 'manifest-run-1' }]
    const session = deepFreeze({
      schemaVersion: 1,
      kind: 'authoring-run-session',
      status: 'prepared',
      runId: 'run-1',
      taskId: 'authoring.advance',
      taskKind: 'manuscript',
      profile: 'narrative-long',
      target: {
        projectId: 'book-1', chapterId: 'ch-9', documentId: 'ch-9',
        unitId: 'unit-1', nodeId: 'node-1', documentRevision: 'doc-r1'
      },
      sceneProjection,
      manifest: {
        schemaVersion: 1,
        kind: 'compiled-context-manifest',
        fingerprint: 'manifest-run-1',
        profile: 'narrative-long',
        taskKind: 'manuscript',
        target: { projectId: 'book-1', chapterId: 'ch-9', unitId: 'unit-1' },
        totalChars: includedText.length,
        budget: { totalChars: 12800, maxItems: 24 },
        blocks: [{
          candidateId: 'unit-before-caret',
          kind: 'manuscript-unit',
          text: includedText,
          chars: includedText.length,
          sourceRefs: ['unit:chapter-9:unit-1'],
          sourceAuthority: 'canonical-manuscript',
          revision: 'unit-r1'
        }],
        excluded: [{
          candidateId: 'unit-after-caret',
          kind: 'manuscript-unit',
          reason: 'after-target-excluded',
          sourceRefs: ['unit:chapter-9:unit-2']
        }]
      }
    })
    const prepareSession = vi.fn(async () => ({ ok: true, session }))
    const executeSession = vi.fn(async () => ({ text: '冻结上下文生成的正文。', contextCallReceipts }))
    const fallbackResolver = vi.fn(async () => ({ fallback: true }))
    const narrativeRun = createAuthoringNarrativeRun({ prepareSession, executeSession, fallbackResolver })
    const runtime = createAuthoringCommandRuntime({
      projectId: 'book-1',
      projectRevision: 'project-r1',
      facade: { resolve: vi.fn(() => { throw new Error('narrative must not use facade') }) },
      workflows: { narrative: createNarrativeSceneWorkflow({ runTurn: narrativeRun.runTurn }) },
      resolveContext: narrativeRun.resolveContext,
      resolveTarget: () => ({ type: 'chapter', id: 'ch-9', revision: 'doc-r1' }),
      liveRevision: () => 'doc-r1',
      applyActions: async () => ({ applied: 1 })
    })
    const outcome = await runtime.execute({
      taskId: 'authoring.advance',
      intent: { projection: { chapterId: 'wrong-live-projection' } }
    })

    expect(outcome.status).toBe('applied')
    expect(outcome.result.authoringRunSession).toBe(session)
    expect(outcome.result.contextCallReceipts).toBe(contextCallReceipts)
    expect(prepareSession).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'authoring.advance' }))
    expect(fallbackResolver).not.toHaveBeenCalled()
    expect(executeSession).toHaveBeenCalledWith(expect.objectContaining({
      session,
      contextManifest: session.manifest,
      projectId: 'book-1',
      projection: sceneProjection
    }))
    expect(executeSession.mock.calls[0][0].narrativeContext).toBeUndefined()
    expect(executeSession.mock.calls[0][0].intent).toBeUndefined()
    expect(outcome.envelope.blocks.map((block) => block.included)).toEqual([true])
    expect(outcome.envelope.manifestExcluded).toBe(session.manifest.excluded)
    expect(outcome.ledger.parts.map((part) => part.status)).toEqual(['included', 'excluded'])

    prepareSession.mockClear()
    const selectedDirection = Object.freeze({
      kind: 'authoring-scene-direction-selection', version: 1,
      id: 'share', title: '正面核对', action: '摊开缺页核对。',
      immediateGain: '确认线索', cost: '交出主动权',
      evidenceRefs: Object.freeze(['worldbook-entry:char-edgar']), entityRefs: Object.freeze(['worldbook-entry:char-edgar']),
      sessionFingerprint: 'manifest-run-1', directionSetFingerprint: 'directions-1', fingerprint: 'selection-1'
    })
    const selectedOutcome = await runtime.execute({
      taskId: 'authoring.advance',
      intent: {
        turn: makeTurn({ selectedDirection }),
        authoringRunSession: session
      }
    })
    expect(selectedOutcome.status).toBe('applied')
    expect(prepareSession).not.toHaveBeenCalled()
    expect(executeSession).toHaveBeenLastCalledWith(expect.objectContaining({
      session,
      turn: expect.objectContaining({ selectedDirection })
    }))

    const staleReceipt = { kind: 'model-call-receipt', manifestFingerprint: 'manifest-run-1' }
    const dependencyIssues = [{ dependency: 'unit:unit-1', reason: 'revision-changed' }]
    executeSession.mockResolvedValueOnce({
      text: '已生成但不可采纳的正文。',
      adoptable: false,
      contextManifest: session.manifest,
      contextReceipt: staleReceipt,
      contextCallReceipts,
      contextOutcome: { status: 'stale', dependencyIssues },
      dependencyIssues
    })
    await expect(createNarrativeSceneWorkflow({ runTurn: narrativeRun.runTurn }).run({
      task: { id: 'authoring.advance' },
      request: { target: { revision: 'doc-r1' }, intent: {} },
      context: { envelope: outcome.envelope, ledger: outcome.ledger, authoringRunSession: session }
    })).rejects.toMatchObject({
      code: 'AGENT_RESULT_STALE',
      adoptable: false,
      generatedText: '已生成但不可采纳的正文。',
      contextManifest: session.manifest,
      contextReceipt: staleReceipt,
      contextCallReceipts,
      contextOutcome: { status: 'stale' },
      dependencyIssues
    })

    executeSession.mockResolvedValueOnce({
      text: '带有越权工具证据的正文。',
      adoptable: false,
      contextManifest: session.manifest,
      contextReceipt: staleReceipt,
      contextCallReceipts,
      contextOutcome: {
        status: 'invalid-result',
        code: 'AUTHORING_TOOL_EVIDENCE_UNAUTHORIZED'
      },
      dependencyIssues: []
    })
    await expect(narrativeRun.runTurn({ authoringRunSession: session }))
      .rejects.toMatchObject({
        code: 'AUTHORING_TOOL_EVIDENCE_UNAUTHORIZED',
        adoptable: false,
        generatedText: '带有越权工具证据的正文。',
        contextOutcome: { status: 'invalid-result' },
        contextReceipt: staleReceipt,
        contextCallReceipts
      })

    await expect(narrativeRun.resolveContext({
      taskId: 'authoring.rewrite',
      request: { target: { revision: 'doc-r1' } },
      facade: { id: 'legacy-facade' }
    })).resolves.toEqual({ fallback: true })
    expect(fallbackResolver).toHaveBeenCalledTimes(1)

    // Required manuscript/foundation/constraints can exceed the reference budget.
    // The frozen production chain must deliver them intact, including >64 blocks.
    const necessaryBlocks = Array.from({ length: 66 }, (_, index) => {
      const text = index === 0 ? '本章当前正文必须完整保留。'.repeat(2600) : `必要背景与约束${index}。`
      return {
        ...session.manifest.blocks[0], candidateId: `required-${index}`,
        kind: index === 0 ? 'manuscript-unit' : index === 1 ? 'worldbook-foundation' : 'author-constraint',
        text, chars: text.length, sourceRefs: [`required-source:${index}`]
      }
    })
    const necessaryChars = necessaryBlocks.reduce((total, block) => total + block.chars, 0)
    expect(necessaryChars).toBeGreaterThan(32000)
    const longSession = deepFreeze({ ...session, manifest: {
      ...session.manifest, fingerprint: 'manifest-long-required', blocks: necessaryBlocks,
      totalChars: necessaryChars, budget: { totalChars: necessaryChars, maxItems: necessaryBlocks.length }
    } })
    prepareSession.mockResolvedValueOnce({ ok: true, session: longSession })
    executeSession.mockClear()
    const longOutcome = await runtime.execute({ taskId: 'authoring.advance', intent: {} })
    expect(longOutcome.status).toBe('applied')
    expect(executeSession).toHaveBeenCalledTimes(1)
    expect(executeSession.mock.calls[0][0]).toMatchObject({ session: longSession, contextManifest: longSession.manifest })
    expect(executeSession.mock.calls[0][0].envelope.blocks.map(block => block.content)).toEqual(necessaryBlocks.map(block => block.text))
    expect(longOutcome.envelope.budget).toMatchObject({ maxChars: necessaryChars, usedChars: necessaryChars })
    expect(longOutcome.ledger.parts.filter(part => part.status === 'included')).toHaveLength(66)

    // Public/default validation retains its former resource limits.
    const longEnvelope = longOutcome.envelope
    expect(validateAgentContextEnvelope(longEnvelope)).toMatchObject({ valid: false, reason: 'invalid-envelope-shape' })
    const oneBlock = { ...longEnvelope, blocks: longEnvelope.blocks.slice(0, 1) }
    expect(validateAgentContextEnvelope(oneBlock)).toMatchObject({ valid: false, reason: 'invalid-budget' })
    const trustedLimits = { maxChars: Infinity, maxBlocks: Infinity }
    expect(validateAgentContextEnvelope(longEnvelope, null, trustedLimits)).toEqual({ valid: true })
    const overflow = { ...oneBlock, budget: { maxChars: 100, usedChars: 101 } }
    expect(validateAgentContextEnvelope(overflow, null, trustedLimits)).toMatchObject({ valid: false, reason: 'invalid-budget' })
    const taskPolicy = { surfaces: [longEnvelope.surface], requiresRevision: true, targetTypes: ['chapter'] }
    expect(validateAgentContextEnvelope({ ...longEnvelope, target: { ...longEnvelope.target, revision: '' } }, taskPolicy, trustedLimits)).toMatchObject({ valid: false, reason: 'target-revision-required' })
    expect(validateAgentContextEnvelope({ ...longEnvelope, surface: 'settings' }, taskPolicy, trustedLimits)).toMatchObject({ valid: false, reason: 'surface-not-allowed' })
    expect(validateAgentContextEnvelope({ ...longEnvelope, blocks: [{ ...longEnvelope.blocks[0], sourceRefs: ['x'.repeat(201)] }] }, taskPolicy, trustedLimits)).toMatchObject({ valid: false, reason: 'invalid-block' })

    const manySmallBlocks = necessaryBlocks.map(block => ({ ...block, text: '必要项', chars: 3 }))
    for (const [variant, reason] of [
      [{ ...longSession }, 'session-not-deep-frozen'],
      [deepFreeze({ ...longSession, profile: 'narrative-short' }), 'session-manifest-budget-invalid'],
      [deepFreeze({ ...longSession, profile: 'narrative-short', manifest: { ...longSession.manifest, profile: 'narrative-short', blocks: manySmallBlocks, totalChars: manySmallBlocks.length * 3, budget: { totalChars: 12800 } } }), 'invalid-envelope-shape'],
      [deepFreeze({ ...longSession, manifest: { ...longSession.manifest, totalChars: necessaryChars + 1 } }), 'session-manifest-total-invalid']
    ]) {
      const refusedRun = createAuthoringNarrativeRun({ prepareSession: async () => ({ ok: true, session: variant }), executeSession })
      await expect(refusedRun.resolveContext({ taskId: 'authoring.advance', request: { target: { revision: 'doc-r1' } } }))
        .rejects.toMatchObject({ code: AUTHORING_NARRATIVE_RUN_ERROR_CODES.SESSION_INVALID, reason })
    }
  })

  it('rejects malformed results without writing and reports a storage failure on an attempted write', async () => {
    const apply = vi.fn().mockRejectedValue(new Error('quota'))
    const submit = result => applyAgentResultTransaction({
      taskId: 'authoring.advance', result, target: { revision: 'r1' }, currentRevision: 'r1', adapter: { apply }
    })
    expect((await submit({ status: 'failed', actions: [] })).error.code).toBe('AGENT_RESULT_NOT_COMPLETED')
    expect((await submit({ status: 'completed', actions: {} })).error.code).toBe('AGENT_RESULT_ACTIONS_INVALID')
    expect(apply).not.toHaveBeenCalled()
    expect(await submit({ status: 'completed', actions: [{ type: 'text-insert', content: '正文。' }] }))
      .toMatchObject({ status: 'failed', error: { code: 'AGENT_TRANSACTION_APPLY_FAILED', retryable: true } })
  })
})

describe('writing unit insertion', () => {
  function buildChain(duringGeneration) {
    const document = createWritingDocument(DOC_TEXT)
    const { unitId, unitRevision } = document.content[0].attrs
    const editor = { document, selection: { unitId, unitRevision } }
    const text = () => getWritingDocumentMarkdown(editor.document)
    const liveRevision = () => buildDocumentRevision('chapter:ch-9', text())
    const runTurn = vi.fn(async () => {
      duringGeneration(editor)
      return { text: '守卫在门口停下脚步。' }
    })
    const runtime = createAuthoringCommandRuntime({
      projectId: 'book-1',
      projectRevision: 'project:r1',
      facade: { resolve: async kinds => kinds.map(kind => ({ kind, authority: 'derived', text: kind, sourceRefs: [kind + ':ref'] })) },
      workflows: { narrative: createNarrativeSceneWorkflow({ runTurn }) },
      resolveTarget: () => ({ type: 'chapter', id: 'ch-9', revision: liveRevision() }),
      liveRevision,
      applyActions: async () => ({ applied: 1 })
    })
    const applyWritingUnit = vi.fn(({ text, originRefs, afterUnitId, expectedUnitRevision }) => {
      const result = insertAuthoringTurnAfterUnit({
        document: editor.document, targetUnitId: afterUnitId, targetUnitRevision: expectedUnitRevision,
        text, originRef: originRefs[0]
      })
      if (result.ok) editor.document = result.document
      return result
    })
    const task = useAuthoringTask({
      resolveTarget: () => ({
        document: { text: text(), revision: liveRevision() },
        caret: text().length,
        targetUnitId: editor.selection.unitId,
        targetUnitRevision: editor.selection.unitRevision,
        request: { question: '按此推进' }
      }),
      execute: async ({ taskId, request, signal }) => {
        const outcome = await runtime.execute({
          taskId, signal, intent: {
            instruction: request.question, turn: request.turn,
            projection: { schemaVersion: 1, projectId: 'book-1', chapterId: 'ch-9' }
          }
        })
        if (outcome.status === 'stale') throw Object.assign(new Error('文档已更新'), { code: 'AGENT_RESULT_STALE' })
        return {
          text: outcome.result.actions[0].content,
          originRefs: [buildAuthoringTurnOriginRef({ requestId: 'req-turn-1', turnKind: request.turn.kind, taskId })]
        }
      },
      applyWritingUnit,
      restoreFullText: restored => { editor.document = createWritingDocument(restored) },
      getLiveRevision: liveRevision
    })
    const run = () => task.run(AUTHORING_TURN_TASK_IDS.action, { turn: makeTurn() })
    return { task, run, runTurn, applyWritingUnit, editor, text, unitId, unitRevision }
  }

  it('inserts a single sourced unit at the captured selection and supports undo', async () => {
    const chain = buildChain(editor => { editor.selection = { unitId: 'other', unitRevision: 99 } })
    const outcome = await chain.run()
    expect(shouldDispatchAuthoringObservers(outcome)).toBe(true)
    expect(chain.runTurn).toHaveBeenCalledOnce()
    expect(chain.runTurn.mock.calls[0][0].projection.chapterId).toBe('ch-9')
    expect(chain.applyWritingUnit.mock.calls[0][0]).toMatchObject({
      afterUnitId: chain.unitId, expectedUnitRevision: chain.unitRevision
    })
    const doc = chain.editor.document
    expect(validateWritingDocument(doc).valid).toBe(true)
    expect(doc.content.map(unit => unit.attrs.unitId)).toEqual([chain.unitId, outcome.insertedUnitId])
    expect(doc.content[1].attrs.originRefs).toMatchObject([{ type: 'authoring-turn', requestId: 'req-turn-1' }])
    expect(chain.task.undoLastRequest()).toBe(true)
    expect(chain.text()).toBe(DOC_TEXT)
  })

  it('rejects a stale chapter before insertion and a stale unit at insertion', async () => {
    const chapter = buildChain(editor => { editor.document = createWritingDocument(DOC_TEXT + '手动编辑。') })
    expect(await chapter.run()).toMatchObject({ ok: false, phase: 'stale' })
    expect(chapter.applyWritingUnit).not.toHaveBeenCalled()
    expect(chapter.text()).toBe(DOC_TEXT + '手动编辑。')

    const unit = buildChain(editor => { editor.document.content[0].attrs.unitRevision += 1 })
    const outcome = await unit.run()
    expect(outcome).toMatchObject({ ok: false, phase: 'stale' })
    expect(unit.applyWritingUnit).toHaveBeenCalledOnce()
    expect(unit.text()).toBe(DOC_TEXT)
    expect(shouldDispatchAuthoringObservers(outcome)).toBe(false)
  })
})

describe('writing task delivery', () => {
  const text = '守卫在门口停下脚步。'
  const unit = { text, originRefs: [{ type: 'authoring-turn', requestId: 'req-1', turnKind: 'action' }] }

  function editor() {
    const state = { chapter: 'chapter-1', revision: 'doc-r1' }
    const actions = {
      execute: vi.fn().mockResolvedValue(unit),
      applyWritingUnit: vi.fn(() => ({ ok: true, unitId: 'unit-generated' })),
      applyPatchToEditor: vi.fn(() => true),
      persist: vi.fn(() => true),
      restoreFullText: vi.fn(),
      emitDiagnostic: vi.fn(),
      onResultAccepted: vi.fn()
    }
    const task = useAuthoringTask({
      ...actions,
      resolveTarget: () => ({
        document: { text: DOC_TEXT, revision: state.revision },
        caret: DOC_TEXT.length,
        request: { question: '按此推进' }
      }),
      getLiveRevision: () => state.revision,
      getScopeKey: () => state.chapter
    })
    return { task, state, ...actions }
  }

  it('retries the save without regenerating or inserting twice, until the author edits', async () => {
    const { task, execute, applyWritingUnit, applyPatchToEditor, persist, restoreFullText } = editor()
    persist.mockReturnValueOnce(false).mockReturnValueOnce(false)
    const failure = await task.run('authoring.advance')
    expect(failure).toMatchObject({ ok: false, phase: 'persist', retryable: false })
    expect(task.pendingPersist.value).toMatchObject({ insertedUnitId: 'unit-generated', text })
    expect(task.retryPersist().ok).toBe(false)
    expect(task.appliedCount.value).toBe(0)
    expect(task.undoLastRequest()).toBe(false)

    expect(task.retryPersist()).toMatchObject({ ok: true, text })
    expect(execute).toHaveBeenCalledOnce()
    expect(applyWritingUnit).toHaveBeenCalledOnce()
    expect(applyPatchToEditor).not.toHaveBeenCalled()
    expect(task.appliedCount.value).toBe(1)
    expect(task.pendingPersist.value).toBeNull()
    expect(task.undoLastRequest()).toBe(true)
    expect(restoreFullText).toHaveBeenCalledWith(DOC_TEXT)

    persist.mockReturnValueOnce(false)
    await task.run('authoring.advance')
    task.invalidateReceipt()
    expect(task.retryPersist()).toMatchObject({ ok: false, reason: 'nothing-to-save' })
  })

  it('retains failed drafts for the author without sending prose to diagnostics', async () => {
    const { task, state, execute, applyWritingUnit, persist, emitDiagnostic } = editor()
    execute.mockResolvedValueOnce({ text: '' })
    expect(await task.run('authoring.advance')).toMatchObject({ phase: 'protocol', reason: 'empty-result' })
    applyWritingUnit.mockReturnValueOnce(false)
    expect(await task.run('authoring.advance')).toMatchObject({ phase: 'editor-write', text, generatedTextAvailable: true })
    expect(task.undoLastRequest()).toBe(false)
    const context = {
      contextManifest: { fingerprint: 'manifest-1' },
      contextReceipt: { kind: 'model-call-receipt', manifestFingerprint: 'manifest-1' },
      contextCallReceipts: [{ kind: 'model-call-receipt', callIndex: 0 }]
    }
    const code = 'AUTHORING_TOOL_EVIDENCE_UNAUTHORIZED'
    execute.mockRejectedValueOnce(Object.assign(new Error('工具证据未获授权'), {
      ...context, generatedText: text, code, contextOutcome: { status: 'invalid-result' }
    }))
    expect(await task.run('authoring.advance')).toMatchObject({
      ...context, code, adoptable: false, generatedText: text, contextOutcome: { status: 'invalid-result' }
    })
    execute.mockResolvedValueOnce({ ...context, text })
    const pending = task.run('authoring.advance')
    state.revision = 'doc-r2'
    expect(await pending).toMatchObject({
      phase: 'stale', adoptable: false, generatedText: text, contextOutcome: { status: 'stale' },
      contextReceipt: {
        manifestFingerprint: 'manifest-1',
        dependencyIssues: [{ dependency: 'document:current', reason: 'revision-changed', expected: 'doc-r1', actual: 'doc-r2' }]
      }
    })
    expect(persist).not.toHaveBeenCalled()
    expect(emitDiagnostic).toHaveBeenCalled()
    for (const [metric] of emitDiagnostic.mock.calls) {
      expect(Object.keys(metric).sort()).toEqual(['code', 'durationMs', 'phase', 'requestId', 'retryable', 'taskId'])
      expect(JSON.stringify(metric)).not.toContain(text)
    }
  })

  it('keeps suggestions and undo in their original chapter', async () => {
    const { task, state, execute, restoreFullText, applyPatchToEditor } = editor()
    const suggestions = [{ type: 'option', content: '追向码头尽头。' }]
    execute.mockResolvedValueOnce({ suggestions }).mockResolvedValueOnce({ suggestions })
    const pending = task.run('authoring.options')
    state.chapter = 'chapter-2'
    expect(await pending).toMatchObject({ ok: false, staleScope: true })
    expect(task.auxiliary.value).toBeNull()
    expect(task.notice.value).toBeNull()
    await task.run('authoring.options')
    expect(task.auxiliary.value).toMatchObject({ kind: 'options', items: [{ content: '追向码头尽头。' }] })
    expect(applyPatchToEditor).not.toHaveBeenCalled()

    execute.mockResolvedValue({ text })
    await task.run('authoring.continue')
    expect(applyPatchToEditor).toHaveBeenCalledOnce()
    expect(task.undoLastRequest()).toBe(true)
    await task.run('authoring.continue')
    state.chapter = 'chapter-1'
    expect(task.undoLastRequest()).toBe(false)
    state.chapter = 'chapter-2'
    expect(task.undoLastRequest()).toBe(false)
    expect(restoreFullText.mock.calls).toEqual([[DOC_TEXT]])
  })

  it('keeps the stopped text only for the current request and never applies it', async () => {
    const { task, state, execute, onResultAccepted, applyWritingUnit, applyPatchToEditor, persist, emitDiagnostic } = editor()
    const pending = task.run('authoring.continue')
    task.cancel()
    expect(await pending).toMatchObject({ ok: false, code: 'AUTHORING_ABORTED' })

    execute.mockRejectedValueOnce(new DOMException('stopped', 'AbortError'))
    expect(await task.run('authoring.continue')).toMatchObject({ reason: 'aborted' })
    function stopWithTail(generatedText) {
      execute.mockRejectedValueOnce(Object.assign(new Error('stopped'), { generatedText }))
      const request = task.run('authoring.continue')
      task.cancel()
      return request
    }
    expect(await stopWithTail(text)).toMatchObject({ reason: 'aborted', text, adoptable: false })
    const changedScope = stopWithTail('前一章的尾字。')
    state.chapter = 'chapter-2'
    expect(await changedScope).toMatchObject({ reason: 'aborted', text: '' })

    const replaced = stopWithTail('旧请求的尾字。')
    let stop
    execute.mockImplementationOnce(() => new Promise((_, reject) => { stop = reject }))
    const replacement = task.run('authoring.continue')
    expect(await replaced).toMatchObject({ reason: 'aborted', text: '' })
    expect(task.busy.value).toBe(true)
    task.cancel()
    stop(Object.assign(new Error('stopped'), { generatedText: '新请求的尾字。' }))
    expect(await replacement).toMatchObject({ reason: 'aborted', text: '新请求的尾字。' })
    for (const callback of [onResultAccepted, applyWritingUnit, applyPatchToEditor, persist, emitDiagnostic]) {
      expect(callback).not.toHaveBeenCalled()
    }
  })
})
