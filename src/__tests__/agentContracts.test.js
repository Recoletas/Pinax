import { describe, expect, it } from 'vitest'
import {
  getTask,
  getTasksBySurface,
  getExecutableTaskTypes,
  validateTaskType,
  isLegacyAlias,
  LEGACY_ALIASES
} from '../services/agents/agentTaskRegistry'
import {
  buildContextEnvelope,
  addBlock,
  clipContextEnvelope,
  toPromptText,
  BLOCK_KINDS
} from '../services/agents/agentContextEnvelope'
import {
  createPendingResult,
  markCompleted,
  markStale,
  markApplied,
  markFailed,
  markDismissed,
  canApply,
  canDismiss,
  isActive,
  validateAgentAction,
  validateAgentResult,
  RESULT_STATUSES
} from '../services/agents/agentResultLifecycle'
import {
  adaptLegacyResultToAgentResult,
  adaptAgentResultToLegacy,
  adaptLegacyContextToEnvelope
} from '../services/agents/legacyAdapter'
import {
  buildAdvisorProviderOptions,
  buildAdvisorRequestPayload
} from '../services/advisorTaskService'
import {
  getServerTaskTypes,
  validateServerTaskType
} from '../../server/services/agentTaskAllowlist'
import { buildAdvisorUserMessage } from '../../server/services/advisorPromptBuilder'
import { runTextModelAgent } from '../../server/services/textModelAgentProvider'
import { runAdvisorAgent } from '../../server/services/advisorAgentRunner'
import {
  agentEnvelopeToPromptText,
  createAgentContextLedger,
  validateAgentContextEnvelope
} from '../../shared/agentContextContract'
import {
  buildCanvasAgentContext,
  buildMaterialsAgentContext
} from '../services/agents/creativeGraphAgentContext'
import { buildAuthoringSceneDirectionEnvelope } from '../services/agents/authoring/authoringSceneDirectionPlanner.js'
import { prepareMaterialAgentTransaction } from '../services/agents/creativeGraphAgentActions'
import {
  canUndoCanvasAgentTransaction,
  prepareCanvasAgentTransaction,
  restoreCanvasAgentTransaction
} from '../services/agents/canvasAgentTransaction'
import { buildExperienceAgentContext } from '../services/agents/experienceAgentContext'
import { validateExperienceAgentResult } from '../services/agents/experienceAgentResults'
import { buildStoryboardAgentContext } from '../services/agents/storyboardAgentContext'
import {
  applyStoryboardShotPatch,
  canUndoStoryboardShotPatch,
  undoStoryboardShotPatch,
  validateStoryboardAgentResult
} from '../services/agents/storyboardAgentResults'
import {
  PASSIVE_HINT_TYPES,
  canRequestPassiveHint,
  getAgentRuntimeMetrics,
  getAgentRuntimePolicy,
  recordAgentRuntimeEvent,
  setAgentRuntimeEnabled
} from '../services/agents/agentRuntimePolicy'
import { createAdvisorTaskResponse } from '../../server/services/advisorTaskService'
import {
  NARRATIVE_READ_TOOL_NAMES,
  createNarrativeCursor,
  getNarrativeToolCatalog,
  parseNarrativeCursor,
  resolveNarrativeActiveToolNames,
  validateNarrativeToolInput,
  validateNarrativeToolCall
} from '../../shared/narrativeAgentContract'
import {
  GENERATION_AGENT_TURN_SCHEMA_VERSION,
  resolveGenerationToolProtocol,
  validateGenerationAgentTurnRequest
} from '../../shared/generationToolContract'
import { buildNarrativeKernel } from '../services/agents/narrativeKernel'
import {
  createNarrativeResourceIndex,
  createNarrativeResourceSnapshotRevision,
  getNarrativeResourceIndex,
  searchNarrativeResources,
  traceNarrativePolitics
} from '../services/agents/narrativeResourceIndex'
import { createNarrativeToolRegistry } from '../services/agents/narrativeToolRegistry'
import {
  pruneNarrativeToolResults,
  runNarrativeAgentGeneration,
  runNarrativeAgentLoop
} from '../services/agents/narrativeAgentOrchestrator'
import {
  flushNarrativeCriticQueue,
  parseNarrativeCriticVerdict,
  scheduleNarrativeCriticShadow
} from '../services/agents/narrativeCritic'
import {
  clearNarrativeCriticMetrics,
  listNarrativeCriticMetrics
} from '../services/agents/narrativeCriticMetrics'
import { validateNarrativeEvidence } from '../services/agents/narrativeEvidenceValidator'
import {
  buildOpenAIToolRequest,
  parseOpenAIToolResponse
} from '../../server/services/providers/openAiToolAdapter'
import {
  buildAnthropicToolRequest,
  parseAnthropicToolResponse
} from '../../server/services/providers/anthropicToolAdapter'
import {
  buildMiniMaxToolRequest,
  parseMiniMaxToolResponse
} from '../../server/services/providers/minimaxToolAdapter'
import {
  resolveToolCallingProvider,
  runToolCallingProviderTurn
} from '../../server/services/toolCallingProviderAdapter'
import {
  buildOpenAIResponsesRequest,
  parseOpenAIResponsesToolResponse
} from '../../server/services/providers/openAiResponsesToolAdapter'
import {
  createNarrativeCapabilityCache,
  downgradeNarrativeProviderCapability,
  getNarrativeCapabilityCacheKey,
  invalidateNarrativeCapability,
  recordNarrativeCapabilityProbe,
  resolveNarrativeProviderCapabilities
} from '../../server/services/providers/providerCapabilityResolver'
import { probeNarrativeProviderCapabilities } from '../../server/services/providers/narrativeCapabilityProbe'
import {
  deriveNarrativeGroundingPolicy,
  hasNarrativeGroundingEvidence
} from '../services/agents/narrativeAgentPolicy'
import { resolveNarrativeSceneSummary } from '../services/agents/narrativeSceneSummary'
import {
  createNarrativeProductionObserver,
  getNarrativeProductionMetrics,
  recordNarrativeProductionRun,
  summarizeNarrativeProductionMetrics
} from '../services/agents/narrativeProductionMetrics'
import {
  buildNarrativeGateScenarioMatrix,
  buildNarrativeGateStorage,
  summarizeScenarioMatrix
} from '../../scripts/lib/narrative-gate-fixture.mjs'
import { NARRATIVE_TOOL_PROTOCOL_FIXTURES } from './fixtures/narrative-tool-transcripts.js'
import {
  NARRATIVE_TRANSCRIPT_SCHEMA_VERSION,
  appendNarrativeTranscriptMessage,
  deserializeNarrativeTranscript,
  normalizeNarrativeTranscript,
  serializeNarrativeTranscript
} from '../../shared/narrativeTranscriptContract.js'
import {
  intentCharRange,
  narrativeExpansionFactor
} from '../../shared/narrativeGenerationIntentContract.js'
import { validateNarrativeBeatPlanInput } from '../../shared/narrativeBeatPlanContract.js'
import {
  STRUCTURED_GENERATION_ERROR_CODES,
  STRUCTURED_GENERATION_SCHEMA_IDS,
  STRUCTURED_GENERATION_TIMEOUTS,
  getStructuredSettingSchema,
  normalizeStructuredDraftPayload,
  validateStructuredDraftPayload,
  validateStructuredGenerationRequest
} from '../../shared/structuredSettingContract.js'
import {
  PLACE_KINDS,
  PLACE_RELATION_TYPES,
  normalizePlacePayload,
  validatePlacePayload
} from '../../shared/placeEntryContract.js'
import { normalizeStructuredPlaceGenerationPayload } from '../../shared/structuredPlaceGenerationContract.js'
import {
  buildSettingRevisionContext,
  hashSettingDraftContent,
  validateSettingDraftRevisionInput
} from '../../shared/settingDraftRevisionContract.js'
import { validateStructuredGenerationRequestEnvelope } from '../../shared/structuredGenerationContract.js'
import {
  buildStructuredProviderRequest,
  runStructuredProviderRequest
} from '../../server/services/providers/structuredOutputAdapter.js'
import {
  createStructuredCapabilityCache,
  getStructuredCapabilityCacheKey
} from '../../server/services/providers/structuredCapabilityResolver.js'
import {
  probeStructuredProviderCapabilities,
  runStructuredGeneration
} from '../../server/services/structuredGenerationRunner.js'
import { createModelRoundGuard } from '../../shared/modelLoopGuard.js'

describe('agentContracts', function () {
  it('covers task registry, context budget, result lifecycle, and legacy compatibility', async function () {
    {
    const { assessRevisionProposal } = await import('../../shared/revisionModeContract.js')
    const editChapter = { kind: 'chapter', field: 'content', operation: 'replace', targetId: 'one', before: '旧名', after: '新名', baseline: '旧名', anchor: { from: 0, to: 2 } }
    const proposalFor = change => ({ changes: [change] })
    expect(() => assessRevisionProposal(proposalFor(editChapter), 'invalid')).toThrow(RangeError)
    expect(assessRevisionProposal(proposalFor({ ...editChapter, after: '新名\n另一段' }), 'polish').scopeWarning.code).toBe('scope-exceeded')
    expect(assessRevisionProposal(proposalFor(editChapter), 'rewrite').scopeWarning).toBeTruthy()
    expect(assessRevisionProposal(proposalFor(editChapter), 'spot-fix', [{ sourceDocumentId: 'one', sourceLocator: '0-2', text: '旧名' }]).scopeWarning).toBeUndefined()
    const { mentionedWritingMethods } = await import('../../shared/writingSkillMethodContract.js')
    expect(mentionedWritingMethods('@技法/铺垫与兑现 查一查')[0]).toMatchObject({ id: 'setup-payoff', oneTurnOnly: true, grantsWritePermission: false })
    expect(() => mentionedWritingMethods('@技法/missing')).toThrow()
    expect(mentionedWritingMethods('继续')).toEqual([])
    const { SUMMARY_HEADINGS, verifyAssistantSummary } = await import('../../shared/assistantSummaryPolicy.js')
    const summary = SUMMARY_HEADINGS.map(heading => heading + '\n无').join('\n')
    expect(verifyAssistantSummary(summary)).toBe(summary)
    expect(() => verifyAssistantSummary(summary.replace('无', '薄雾没过钟楼。'), '> 薄雾没过钟楼。')).toThrow()
    const { draftStyleProfile, formatStyleProfile } = await import('../services/writing/authorStyleProfile.js')
    const styleBook = { chapters: [{ id: 'first', content: '我踩过覆霜的青石。\n“渡船还没来。”' }] }
    styleBook.styleProfile = draftStyleProfile(styleBook)
    expect(formatStyleProfile(styleBook, true)).toContain('我踩过覆霜的青石。')
    styleBook.chapters[0].content = '新的原稿。'
    expect(formatStyleProfile(styleBook)).not.toContain('我踩过覆霜的青石。')
    expect(() => formatStyleProfile(styleBook, true)).toThrow()
    const notes = { id: 'style-book', authorIntent: 'a'.repeat(800), currentFocus: 'b'.repeat(800),
      styleProfile: { dialogue: '对白克制', forbiddenWords: ['不禁'] }, chapters: [] }
    expect(formatStyleProfile(notes)).toContain('对白风格：对白克制')
    expect(formatStyleProfile(notes)).toContain('禁用词：不禁')
    expect(() => formatStyleProfile(notes, true)).toThrow()
    const { buildProjectWritingContext, formatProjectWritingContext } = await import('../services/writing/projectWritingContext.js')
    const { readPersonalizationRequest, forbiddenWordFromSelection } = await import('../services/writing/assistantPersonalization.js')
    const { stripTransientWritingContext } = await import('../../shared/assistantSummaryPolicy.js')
    const direction = formatProjectWritingContext(buildProjectWritingContext({ book: notes, authorPreferences: ['少写情绪总结', '长'.repeat(400)] }))
    expect(direction.length).toBeLessThanOrEqual(2800)
    expect(direction).toContain('少写情绪总结')
    expect(direction).toContain('对白克制')
    expect(readPersonalizationRequest('以后不要替人物总结心理。')).toMatchObject({ kind: 'preference' })
    expect(readPersonalizationRequest('接下来三章重点写主角和工会的暗中博弈')).toMatchObject({ kind: 'focus' })
    expect(readPersonalizationRequest('这段不要用总结来收尾')).toBeNull()
    expect(forbiddenWordFromSelection('  不禁  ')).toBe('不禁')
    expect(stripTransientWritingContext('本轮明确约束<pinax-writing-context>旧作者档案</pinax-writing-context>')).toBe('本轮明确约束')
    const { prepareAssistantProposal, applyAssistantProposal } = await import('../services/agents/storyagent/assistantEditTransaction.js')
    const baseBook = { id: 'book-proposal', worldbookId: 'world-proposal', chapters: [{ id: 'chapter-proposal', title: '第一章', content: '甲推开门。' }], outlineNodes: [{ id: 'outline-proposal', title: '相遇', intent: '在码头见面' }] }
    const baseWorld = { id: 'world-proposal', entries: [{ id: 'person-proposal', name: '甲', type: 'character', content: '甲是船员。', injection: { constant: true }, metadata: { reviewed: true } }] }
    const edit = prepareAssistantProposal({ changes: [
      { kind: 'chapter', targetId: 'chapter-proposal', operation: 'replace', field: 'content', before: '甲推开门。', after: '甲敲了敲门。', reason: '符合人物谨慎的性格' },
      { kind: 'worldbook', targetId: 'person-proposal', operation: 'append', field: 'content', before: '', after: '行动谨慎。', reason: '补充性格' },
      { kind: 'outline', targetId: 'outline-proposal', operation: 'replace', field: 'intent', before: '在码头见面', after: '在船舱见面', reason: '统一场景' }
    ] }, { book: baseBook, worldbook: baseWorld, runId: 'run-proposal' })
    const applied = applyAssistantProposal(edit, { book: baseBook, worldbook: baseWorld })
    expect(applied.book.chapters[0].content).toBe('甲敲了敲门。')
    expect(applied.worldbook.entries[0].metadata.reviewed).toBe(true)
    expect(applied.book.outlineNodes[0].intent).toBe('在船舱见面')
    expect(baseBook.chapters[0].content).toBe('甲推开门。')
    const receipt = { ...edit, receipt: { changes: applied.changes } }
    const reversed = applyAssistantProposal(receipt, { book: applied.book, worldbook: applied.worldbook, undo: true })
    expect(reversed.book.chapters[0].content).toBe('甲推开门。')
    expect(reversed.worldbook.entries[0].content).toBe('甲是船员。')
    expect(() => applyAssistantProposal(edit, { book: { ...baseBook, id: 'other-book' }, worldbook: baseWorld })).toThrow('作品')
    const edited = JSON.parse(JSON.stringify(applied.book)); edited.chapters[0].content = '作者继续写了新句。'; delete edited.chapters[0].editorDocument
    expect(() => applyAssistantProposal(receipt, { book: edited, worldbook: applied.worldbook, undo: true })).toThrow('目标内容已修改')
    expect(() => prepareAssistantProposal({ changes: [{ ...edit.changes[0], before: '不存在的原文' }] }, { book: baseBook, worldbook: baseWorld, runId: 'bad' })).toThrow('原文')
    const blankBook = { id: 'blank-book', worldbookId: '', title: '新书', chapters: [], outlineNodes: [] }
    const create = prepareAssistantProposal({ changes: [{ kind: 'worldbook', targetId: 'new-person', operation: 'create', field: 'content', before: '', after: '她在码头工作。', title: '乙', entryType: 'character', reason: '创建主角' }] }, { book: blankBook, worldbook: null, runId: 'blank-run' })
    const created = applyAssistantProposal(create, { book: blankBook, worldbook: null })
    expect(created.worldbook.entries[0].name).toBe('乙')
    expect(created.book.worldbookId).toBe(created.worldbook.id)
    const restoredBlank = applyAssistantProposal({ ...create, receipt: { changes: created.changes, createdWorldbook: true, worldbookId: created.worldbook.id } }, { book: created.book, worldbook: created.worldbook, undo: true })
    expect(restoredBlank.book.worldbookId).toBe('')
    expect(restoredBlank.worldbook).toBeNull()

    const { normalizeAssistantPermission, assistantChangeAllowed, evaluateAssistantPermission } = await import('../../shared/assistantPermission.js')
    const { createAssistantPolicyStore } = await import('../../server/services/assistantPolicyStore.js')
    const { preserveStoryAgentJournals } = await import('../../server/services/storyAgentJournals.js')
    const filesystem = await import('node:fs'); const os = await import('node:os'); const paths = await import('node:path')
    const journals = filesystem.mkdtempSync(paths.join(os.tmpdir(), 'pinax-journal-test-'))
    try {
      const legacy = paths.join(journals, 'legacy'); const durable = paths.join(journals, 'durable')
      filesystem.mkdirSync(legacy)
      filesystem.writeFileSync(paths.join(legacy, 'task-synthetic.jsonl'), '{"status":"completed"}\n')
      expect(preserveStoryAgentJournals(legacy, durable)).toBe(1)
      expect(preserveStoryAgentJournals(legacy, durable)).toBe(0)
      expect(filesystem.existsSync(paths.join(legacy, 'task-synthetic.jsonl'))).toBe(true)
      filesystem.writeFileSync(paths.join(durable, 'task-synthetic.jsonl'), '{"status":"other"}\n')
      expect(() => preserveStoryAgentJournals(legacy, durable)).toThrow('conflict')
      expect(filesystem.readFileSync(paths.join(durable, 'task-synthetic.jsonl'), 'utf8')).toBe('{"status":"other"}\n')
    } finally { filesystem.rmSync(journals, { recursive: true, force: true }) }
    const permission = normalizeAssistantPermission({ mode: 'review', scope: 'current' }, { bookId: baseBook.id, sessionId: 'session', chapterId: 'chapter-proposal' })
    expect(evaluateAssistantPermission(permission, [edit.changes[0]], baseBook.id).reasons).toContain('high-impact-write')
    expect(assistantChangeAllowed(permission, edit.changes[1])).toBe(false)
    expect(assistantChangeAllowed({ ...permission, mode: 'read' }, edit.changes[0])).toBe(false)
    let time = 1000
    const policies = createAssistantPolicyStore({ now: () => time })
    const grant = policies.set('browser-one', { ...permission, chapterId: 'chapter-proposal' })
    expect(policies.get('browser-two', grant)).toBeNull()
    expect(policies.get('browser-one', grant)?.revision).toBe(1)
    const replacement = policies.set('browser-one', { ...permission, chapterId: 'chapter-proposal', mode: 'read' })
    expect(policies.get('browser-one', grant)).toBeNull()
    policies.revoke('browser-one', replacement)
    expect(policies.get('browser-one', replacement)).toBeNull()
    const expired = policies.set('browser-one', { ...permission, chapterId: 'chapter-proposal' }); time += 3600001
    expect(policies.get('browser-one', expired)).toBeNull()
    const longBook = { id: 'multi', chapters: [{ id: 'multi-chapter', content: '甲推门。乙关窗。丙离开。' }] }
    const multi = prepareAssistantProposal({ changes: [
      { ...edit.changes[0], targetId: 'multi-chapter', groupId: 'one', before: '甲推门。', after: '甲敲门。' },
      { ...edit.changes[0], targetId: 'multi-chapter', groupId: 'two', before: '乙关窗。', after: '乙打开窗。' },
      { ...edit.changes[0], targetId: 'multi-chapter', groupId: 'three', operation: 'delete', before: '丙离开。', after: '' }
    ] }, { book: longBook, worldbook: null, runId: 'multi' })
    const first = applyAssistantProposal(multi, { book: longBook, worldbook: null, changeIds: ['change-1'] })
    expect(first.status).toBe('partial')
    expect(first.book.chapters[0].content).toBe('甲敲门。乙关窗。丙离开。')
    const second = applyAssistantProposal({ ...multi, changes: first.proposalChanges }, { book: first.book, worldbook: null, changeIds: ['change-2'] })
    expect(second.book.chapters[0].content.trimEnd()).toBe('甲敲门。乙打开窗。丙离开。')
    const all = applyAssistantProposal(multi, { book: longBook, worldbook: null })
    expect(all.book.chapters[0].content.trimEnd()).toBe('甲敲门。乙打开窗。')
    const undoMulti = applyAssistantProposal({ ...multi, changes: second.proposalChanges, receipt: { changes: [...first.changes, ...second.changes] } }, { book: second.book, worldbook: null, undo: true })
    expect(undoMulti.book.chapters[0].content).toBe(longBook.chapters[0].content)
    const insert = prepareAssistantProposal({ changes: [{ ...multi.changes[0], groupId: 'insert', operation: 'insert', before: '乙关窗。', after: '丁走进来。' }] }, { book: longBook, worldbook: null, runId: 'insert' })
    expect(applyAssistantProposal(insert, { book: longBook, worldbook: null }).book.chapters[0].content).toBe('甲推门。乙关窗。丁走进来。丙离开。')
    const shiftedBook = { id: 'shift', chapters: [{ id: 'shift-chapter', content: '旧前文。'.repeat(20) + '目标句。' + '后文。'.repeat(20) }] }
    const shift = prepareAssistantProposal({ changes: [{ ...edit.changes[0], targetId: 'shift-chapter', before: '目标句。', after: '新目标句。' }] }, { book: shiftedBook, worldbook: null, runId: 'shift' })
    const unrelated = JSON.parse(JSON.stringify(shiftedBook)); unrelated.chapters[0].content = '新前文。' + unrelated.chapters[0].content
    expect(applyAssistantProposal(shift, { book: unrelated, worldbook: null }).book.chapters[0].content).toContain('新目标句。')
    const conflicting = JSON.parse(JSON.stringify(shiftedBook)); conflicting.chapters[0].content = conflicting.chapters[0].content.replace('目标句。', '作者改动。')
    expect(() => applyAssistantProposal(shift, { book: conflicting, worldbook: null })).toThrow('修改原文已变化')
    const adjacent = JSON.parse(JSON.stringify(shiftedBook)); adjacent.chapters[0].content = adjacent.chapters[0].content.replace('旧前文。', '新前文。')
    expect(applyAssistantProposal(shift, { book: adjacent, worldbook: null }).book.chapters[0].content).toContain('新目标句。')
    const repeated = applyAssistantProposal(create, { book: created.book, worldbook: created.worldbook })
    expect(repeated.changes).toEqual([])
    const { previewAssistantConflict, resolveAssistantConflicts, reconsiderDiscardedAssistantChanges } = await import('../services/agents/storyagent/assistantEditConflict.js')
    const ignored = { ...create, status: 'discarded', changes: create.changes.map(change => ({ ...change, status: 'discarded' })) }
    const current = JSON.parse(JSON.stringify(created.worldbook)); current.entries[0].content = '作者已补充的船员资料。'
    const conflictContext = { book: created.book, worldbook: current }
    const preview = previewAssistantConflict(ignored.changes[0], conflictContext)
    const ids = [ignored.changes[0].changeId]
    const reopened = reconsiderDiscardedAssistantChanges(ignored, ids)
    const resolutions = [{ changeId: ids[0], expected: preview.expected, after: '作者确认的合并资料。' }]
    const resolved = resolveAssistantConflicts(reopened, resolutions, conflictContext, ids)
    const committed = applyAssistantProposal(resolved, { ...conflictContext, changeIds: ids })
    expect(committed.worldbook.entries[0].content).toBe('作者确认的合并资料。')
    expect(committed.changes[0].baseline).toBe('作者已补充的船员资料。')
    current.entries[0].content = '对比后又改了。'
    expect(() => resolveAssistantConflicts(reopened, resolutions, conflictContext, ids)).toThrow('又发生了变化')
    const { assistantConversationWorkingSet } = await import('../services/agents/authoring/assistantEditReviewState.js')
    const messages = [{ id: 'saved', proposal: { ...create, status: 'adopted', changes: created.proposalChanges } }, { id: 'ignored', proposal: { ...ignored, id: 'ignored-proposal' } }]
    expect(assistantConversationWorkingSet(messages)).toEqual([])
    expect(assistantConversationWorkingSet([{ id: 'completed', proposal: { ...create, reviewStatus: 'completed' } }])).toEqual([])
    const grouped = { ...multi, changes: multi.changes.map(change => ({ ...change, groupId: 'atomic' })) }
    const singleSelection = applyAssistantProposal(grouped, { book: longBook, worldbook: null, changeIds: ['change-1'] })
    expect(singleSelection.status).toBe('partial')
    expect(singleSelection.proposalChanges.map(change => change.status)).toEqual(['adopted', 'pending', 'pending'])
    expect(applyAssistantProposal(multi, { book: longBook, worldbook: null, discard: true, changeIds: ['change-2'] }).proposalChanges[1].status).toBe('discarded')

    }

    const policyValues = new Map()
    const policyStorage = {
      getItem: (key) => policyValues.get(key) || null,
      setItem: (key, value) => policyValues.set(key, value)
    }
    expect(getAgentRuntimePolicy(policyStorage).enabled).toBe(true)
    setAgentRuntimeEnabled(false, policyStorage)
    expect(canRequestPassiveHint(
      PASSIVE_HINT_TYPES.WRITING_INLINE,
      100000,
      policyStorage
    )).toMatchObject({ allowed: false, reason: 'agent-disabled' })
    setAgentRuntimeEnabled(true, policyStorage)
    recordAgentRuntimeEvent(
      PASSIVE_HINT_TYPES.WRITING_INLINE,
      'requested',
      { at: 100000, chars: 900 },
      policyStorage
    )
    expect(canRequestPassiveHint(
      PASSIVE_HINT_TYPES.WRITING_INLINE,
      110000,
      policyStorage
    )).toMatchObject({ allowed: false, reason: 'frequency-limit', retryAfterMs: 35000 })
    expect(canRequestPassiveHint(
      PASSIVE_HINT_TYPES.WRITING_INLINE,
      145000,
      policyStorage
    )).toMatchObject({ allowed: true })
    recordAgentRuntimeEvent(
      PASSIVE_HINT_TYPES.CONSISTENCY_CONFLICT,
      'shown',
      { at: 150000, reason: 'revision-changed' },
      policyStorage
    )
    recordAgentRuntimeEvent(
      PASSIVE_HINT_TYPES.PENDING_RESULT,
      'requested',
      { at: 150000 },
      policyStorage
    )
    expect(canRequestPassiveHint(
      PASSIVE_HINT_TYPES.PENDING_RESULT,
      200000,
      policyStorage
    )).toMatchObject({ allowed: false, reason: 'frequency-limit', retryAfterMs: 70000 })
    expect(getAgentRuntimeMetrics(policyStorage)).toMatchObject({
      totals: {
        'writing-inline:requested': 1,
        'consistency-conflict:shown': 1,
        'pending-result:requested': 1
      },
      lastRequestedAt: { 'writing-inline': 100000 }
    })

    const productionValues = new Map()
    const productionStorage = {
      getItem: (key) => productionValues.get(key) || null,
      setItem: (key, value) => productionValues.set(key, value),
      removeItem: (key) => productionValues.delete(key)
    }
    const productionObserver = createNarrativeProductionObserver(1000)
    productionObserver.observeStatus({
      phase: 'executing-tools',
      at: 1200,
      toolRounds: 1,
      callCount: 2
    })
    productionObserver.observeStatus({
      phase: 'streaming',
      at: 1500,
      toolRounds: 1,
      totalCalls: 2,
      evidenceCount: 2
    })
    productionObserver.observeChunk({ content: '正文' }, 1700)
    expect(productionObserver.snapshot(2100)).toMatchObject({
      totalMs: 1100,
      decisionMs: 500,
      firstTokenMs: 700,
      streamMs: 600,
      outputChars: 2,
      toolRounds: 1,
      totalCalls: 2,
      evidenceCount: 2
    })
    for (let index = 0; index < 60; index += 1) {
      const isProviderFailure = index === 58
      const isTimeoutFailure = index === 59
      const outcome = isProviderFailure || isTimeoutFailure ? 'error' : 'success'
      recordNarrativeProductionRun({
        runId: `production-${index}`,
        provider: index % 2 ? 'anthropic' : 'openai',
        model: index % 2 ? 'MiniMax-M2.7' : 'gpt-compatible',
        mode: index === 0 ? 'init' : 'continue',
        outcome,
        errorCode: isProviderFailure
          ? 'NARRATIVE_PROVIDER_PROTOCOL_INVALID'
          : (isTimeoutFailure ? 'NARRATIVE_AGENT_DECISION_TIMEOUT' : ''),
        protocolOk: isProviderFailure ? false : (isTimeoutFailure ? null : true),
        timing: {
          totalMs: 1200 + index,
          decisionMs: 300,
          firstTokenMs: outcome === 'success' ? 600 + index : 0,
          streamMs: 600
        },
        tools: {
          rounds: index < 2 ? 3 : 1,
          calls: 2,
          evidenceCount: 1,
          errorCount: isProviderFailure ? 1 : 0
        },
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          totalTokens: 140,
          estimatedFinalTokens: 50
        },
        cleanup: {
          renderSettled: true,
          requestReleased: true,
          loadingOwnerSettled: true,
          failureVisible: true
        },
        quality: {
          evidenceUsed: true,
          unsupportedFacts: 1,
          baselineUnsupportedFacts: 2,
          retried: isTimeoutFailure
        },
        content: 'must not be stored',
        apiKey: 'secret-provider-key',
        baseUrl: 'https://private.example'
      }, productionStorage)
    }
    const productionMetrics = getNarrativeProductionMetrics(productionStorage)
    expect(productionMetrics.events).toHaveLength(60)
    expect(productionMetrics.events[0]).not.toHaveProperty('content')
    expect(productionMetrics.events[0]).not.toHaveProperty('apiKey')
    expect(productionMetrics.events[0]).not.toHaveProperty('baseUrl')
    expect(summarizeNarrativeProductionMetrics(productionMetrics)).toMatchObject({
      sample: { total: 60, success: 58, error: 2, qualityLabeled: 60 },
      rates: {
        toolRoundCompliance: 0.9667,
        protocolSuccess: 0.9831,
        typedFailureCleanup: 1,
        unsupportedFactReduction: 0.5
      },
      releaseReady: true
    })

    const gateScenarios = buildNarrativeGateScenarioMatrix()
    const gateScenarioSummary = summarizeScenarioMatrix(gateScenarios)
    expect(gateScenarios).toHaveLength(60)
    expect(new Set(gateScenarios.map(function (scenario) { return scenario.runId })).size).toBe(60)
    expect(gateScenarioSummary).toMatchObject({
      total: 60,
      categories: {
        'no-tool': 5,
        world: 10,
        geo: 10,
        history: 10,
        memory: 10,
        'multi-hop': 5,
        empty: 4,
        continuity: 4,
        'typed-failure': 2
      },
      controlledFaults: {
        'rate-limit': 1,
        timeout: 1
      },
      qualityReviewRequired: 58
    })
    expect(gateScenarios.slice(-2).map(function (scenario) {
      return scenario.controlledFault
    })).toEqual(['rate-limit', 'timeout'])
    expect(gateScenarios.slice(0, -2).every(function (scenario) {
      return scenario.controlledFault === ''
        && scenario.action.length > 0
        && scenario.canonicalFacts.length > 0
    })).toBe(true)

    const gateFixture = buildNarrativeGateStorage(null, { nickname: 'GateMember' })
    const gateWorldbook = gateFixture.storage['worldbook_wb-narrative-gate']
    const gateSession = gateFixture.storage.writing_sessions[0]
    expect(gateWorldbook.entries).toHaveLength(5)
    expect(gateWorldbook.geoHistory).toMatchObject({
      placeRefs: expect.arrayContaining([
        expect.objectContaining({ placeId: 'place-observation' }),
        expect.objectContaining({ placeId: 'place-bridge' }),
        expect.objectContaining({ placeId: 'place-navigation' })
      ]),
      routes: expect.arrayContaining([
        expect.objectContaining({
          fromPlaceId: 'place-observation',
          toPlaceId: 'place-bridge'
        })
      ]),
      nodes: expect.arrayContaining([
        expect.objectContaining({
          id: 'history-return-echo',
          sourceNodeId: 'history-course-change'
        })
      ])
    })
    expect(gateSession.runtimeState.worldMapState.placeId).toBe('place-observation')
    expect(gateFixture.storage.memory_candidates_v1).toEqual(expect.arrayContaining([
      expect.objectContaining({ scope: 'session', scopeId: gateSession.id }),
      expect.objectContaining({ scope: 'project', scopeId: gateWorldbook.id })
    ]))
    expect(gateFixture.sessionStorage).toEqual({
      'pinax.online.nickname': 'GateMember'
    })
    expect(JSON.stringify(gateFixture)).not.toContain('apiKey')
    const configuredGateFixture = buildNarrativeGateStorage({
      provider: 'fixture-provider',
      baseUrl: 'https://provider.invalid',
      apiKey: 'fixture-secret',
      model: 'fixture-model'
    })
    expect(configuredGateFixture.storage.apiSettings.apiKey).toBe('fixture-secret')
    expect(JSON.stringify({
      ...configuredGateFixture.storage,
      apiSettings: undefined
    })).not.toContain('fixture-secret')

    expect(getTask('worldbook.import.structure').id).toBe('settings.import.extract')

    for (var i = 0; i < Object.keys(LEGACY_ALIASES).length; i++) {
      var legacy = Object.keys(LEGACY_ALIASES)[i]
      var canonical = LEGACY_ALIASES[legacy]
      expect(getTask(legacy).id).toBe(canonical)
      expect(isLegacyAlias(legacy)).toBe(true)
    }

    expect(validateTaskType('advisor.fix.paragraph')).toEqual({
      valid: true,
      canonical: 'authoring.rewrite'
    })
    expect(validateTaskType('unknown.task')).toEqual({
      valid: false,
      reason: 'unknown-task-type'
    })
    expect(validateServerTaskType('unknown.task')).toMatchObject({
      valid: false,
      code: 'AGENT_TASK_UNKNOWN',
      reason: 'unknown-task-type'
    })
    expect(validateTaskType('canvas.organize')).toEqual({
      valid: true,
      canonical: 'canvas.organize'
    })
    expect(getExecutableTaskTypes()).toEqual(getServerTaskTypes())
    expect(validateServerTaskType('advisor.fix.selection')).toMatchObject({
      valid: true,
      taskType: 'authoring.rewrite',
      wasLegacyAlias: true
    })
    expect(validateServerTaskType('canvas.organize')).toMatchObject({
      valid: true,
      taskType: 'canvas.organize'
    })
    expect(getTask('canvas.organize')).toMatchObject({
      id: 'canvas.organize',
      owner: 'canvas',
      workflowKind: 'structured-one-shot',
      contextProfile: 'canvas-neighborhood',
      inputSchema: 'canvas-selection.v1',
      resultSchema: 'canvas-actions.v1',
      effectPolicy: 'review-draft'
    })
    expect(getTask('canvas.relate').effectPolicy).toBe('review-draft')
    expect(getTask('canvas.transition').resultSchema).toBe('canvas-actions.v1')
    expect(getTask('experience.next-actions').id).toBe('authoring.next-actions')
    expect(getTask('experience.next-actions').effectPolicy).toBe('ephemeral')
    expect(getTask('authoring.scene.directions')).toMatchObject({
      owner: 'authoring',
      workflowKind: 'structured-one-shot',
      contextProfile: 'scene-direction',
      inputSchema: 'scene-pressure.v1',
      resultSchema: 'scene-directions.v1',
      effectPolicy: 'ephemeral'
    })
    expect(getTask('authoring.knowledge.query')).toMatchObject({
      owner: 'authoring',
      workflowKind: 'validated-chain',
      contextProfile: 'authoring-knowledge',
      inputSchema: 'authoring-knowledge-query.v1',
      resultSchema: 'authoring-knowledge-answer.v1',
      effectPolicy: 'review-only',
      maxContextChars: 28000
    })
    expect(getTask('experience.emergence').id).toBe('authoring.emergence')
    expect(getTask('storyboard.review')).toMatchObject({
      id: 'storyboard.review',
      owner: 'storyboard',
      effectPolicy: 'review-draft'
    })
    expect(getTask('storyboard.video.prompt').resultSchema).toBe('generation-request.v1')
    expect(getTask('advisor.fix.selection')).toMatchObject({
      id: 'authoring.rewrite',
      owner: 'authoring',
      resultSchema: 'text-patch.v1'
    })

    expect(getTasksBySurface('settings').length).toBe(13)
    expect(getTasksBySurface('authoring').length).toBe(20)
    expect(getTask('authoring.rehearsal.step')).toMatchObject({ resultSchema: 'rehearsal-response.v1', effectPolicy: 'ephemeral' })
    const rehearsalResponse = createAdvisorTaskResponse({ taskType: 'authoring.rehearsal.step', advice: JSON.stringify({
      response: '他收回伸向信封的手。', change: '信封仍在桌上。', choices: ['问他在担心什么'], evidenceRefs: [],
      actions: [{ type: 'text-insert', content: '不能写入' }], replacement: '不能写入'
    }) })
    expect(rehearsalResponse.result).toMatchObject({ rehearsal: { response: '他收回伸向信封的手。' }, typedActions: [], action: [], replacement: '' })
    // NC07：memory.extraction 追加入目录（结构化记忆提取，review-draft）。
    expect(getTasksBySurface('observer').length).toBe(7)
    expect(getTask('memory.extraction')).toMatchObject({ owner: 'observer', resultSchema: 'memory-extraction-proposals.v1', effectPolicy: 'review-draft' })
    const memoryPrompt = buildAdvisorUserMessage({ sourceText: '林岚把信交给周渡。' }, '提取事实', { taskType: 'memory.extraction' })
    expect(memoryPrompt).toContain('proposals')
    expect(memoryPrompt).toContain('不得改写')
    expect(memoryPrompt).toContain('不得拆成已经完成的事实')
    const proposals = [{ subject: '林岚', predicate: '交信给', object: '周渡', quote: '林岚把信交给周渡。', polarity: 'positive', confidence: 0.9 }]
    const memoryResponse = createAdvisorTaskResponse({ taskType: 'memory.extraction', advice: JSON.stringify({ proposals, actions: [{ type: 'write' }], action: ['write'], replacement: '禁止写入' }) })
    expect(memoryResponse.result).toMatchObject({ proposals, mode: 'review', typedActions: [], action: [], replacement: '', unextractable: { reason: '' } })
    {
      const { handleGenerateRequest } = await import('../../server/routes/chat.js')
      const { invalidateKitFunnelCache } = await import('../../server/services/kitModelGateway.js')
      const { EventEmitter } = await import('node:events')
      const request = Object.assign(new EventEmitter(), { body: { messages: [{ role: 'user', content: '分页' }], provider: 'kernel', baseUrl: 'https://kernel.invalid/v1', apiKey: 'kernel-managed', model: 'kernel' } })
      const response = Object.assign(new EventEmitter(), { json: vi.fn(), status: vi.fn().mockReturnThis() })
      const fetchBefore = globalThis.fetch
      const probeResponse = { ok: true, status: 200, json: async () => ({ ok: true }) }
      let upstreamSignal
      invalidateKitFunnelCache()
      globalThis.fetch = vi.fn(async (url, options) => {
        if (!String(url).endsWith('/v1/pinax/complete')) return probeResponse
        upstreamSignal = options.signal
        return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
      })
      try {
        const pending = handleGenerateRequest(request, response)
        await vi.waitFor(() => expect(upstreamSignal).toBeDefined())
        response.emit('close')
        await pending
        expect(upstreamSignal.aborted).toBe(true)
        expect(response.json).not.toHaveBeenCalled()
        expect(response.listenerCount('close')).toBe(0)
        expect(request.listenerCount('aborted')).toBe(0)
        let completedSignal
        globalThis.fetch = vi.fn(async (url, options) => {
          if (!String(url).endsWith('/v1/pinax/complete')) return probeResponse
          completedSignal = options.signal
          return { ok: true, status: 200, json: async () => ({ ok: true, content: '完成', finishReason: 'stop', model: 'kit-test' }) }
        })
        response.json.mockImplementation(() => { response.writableEnded = true; response.emit('close') })
        await handleGenerateRequest(request, response)
        expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ content: '完成', meta: expect.objectContaining({ viaKit: true }) }))
        expect(completedSignal.aborted).toBe(false)

      } finally { globalThis.fetch = fetchBefore; invalidateKitFunnelCache() }
    }


    expect(getTasksBySurface('materials').map(function (item) { return item.id })).toEqual(
      expect.arrayContaining(['materials.refine', 'materials.classify', 'materials.split', 'materials.relate'])
    )
    expect(getTask('materials.classify').resultSchema).toBe('material-actions.v1')
    expect(getTask('materials.split').resultSchema).toBe('material-actions.v1')
    expect(getTask('materials.relate').resultSchema).toBe('material-actions.v1')

    var directionEnvelope = buildAuthoringSceneDirectionEnvelope({
      kind: 'authoring-scene-direction-planning-request',
      sessionFingerprint: 'manifest-f1',
      pressureProjection: {
        availability: 'ready',
        participants: [{ ref: 'worldbook-entry:lina', name: '莉娜', roles: ['viewpoint'] }],
        location: null,
        pressureSeeds: [{ kind: 'information-gap', evidenceRefs: ['worldbook-entry:lina'], summary: '莉娜必须决定是否公开线索。' }],
        evidence: [{ ref: 'worldbook-entry:lina', sourceRefs: ['worldbook-entry:lina'] }]
      },
      contextManifest: {
        target: { projectId: 'book-f1', unitId: 'unit-f1' },
        blocks: [{ kind: 'worldbook-entry', text: '莉娜掌握一条未公开线索。', sourceRefs: ['worldbook-entry:lina'] }]
      }
    })
    expect(validateAgentContextEnvelope(directionEnvelope, getTask('authoring.scene.directions'))).toMatchObject({ valid: true })
    expect(directionEnvelope.blocks.map((item) => item.kind)).toEqual(expect.arrayContaining(['scene', 'worldbook']))
    // 20261008 直连退役：按任务的 max_tokens 限额随直连档一起退役，预算统一交内核缺省（4096）兜底。
    var directionPrompt = buildAdvisorUserMessage(directionEnvelope, '规划本场方向', {
      taskType: 'authoring.scene.directions', options: { toolChoice: 'none' }
    })
    expect(directionPrompt).toContain('immediateGain')
    expect(directionPrompt).toContain('insufficient-evidence')
    expect(directionPrompt).toContain('不得创造未知人物')
    var knowledgePrompt = buildAdvisorUserMessage(directionEnvelope, '艾德加此前在哪几章出现？', {
      taskType: 'authoring.knowledge.query', options: { toolChoice: 'none' }
    })
    expect(knowledgePrompt).toContain('evidenceRefs')
    expect(knowledgePrompt).toContain('不得自行返回 excerpt、locator 或 revision')

    var materialContext = buildMaterialsAgentContext({
      selectedAsset: { id: 'selected', title: '当前素材', content: 'VISIBLE MATERIAL' },
      selectedAssets: [{ id: 'selected', title: '当前素材', content: 'VISIBLE MATERIAL' }]
    })
    expect(JSON.stringify(materialContext.context)).toContain('VISIBLE MATERIAL')
    expect(JSON.stringify(materialContext.context)).not.toContain('UNSELECTED SECRET')
    var materialAssets = [
      { id: 'selected', title: '当前素材', content: 'VISIBLE MATERIAL', kind: 'inspiration', status: 'accepted', sourceRefs: [] },
      { id: 'related', title: '关联素材', content: 'RELATED MATERIAL', kind: 'event', status: 'accepted', sourceRefs: [] }
    ]
    var classificationTransaction = prepareMaterialAgentTransaction([{
      type: 'material-classification',
      payload: { changes: [{ assetId: 'selected', kind: 'event' }] }
    }], materialAssets)
    expect(classificationTransaction).toMatchObject({
      ok: true,
      operations: [{ type: 'update', assetId: 'selected', patch: { kind: 'event' } }]
    })
    expect(prepareMaterialAgentTransaction([{
      type: 'material-relations',
      payload: { links: [{ sourceId: 'selected', targetId: 'outside', relation: 'place' }] }
    }], materialAssets)).toMatchObject({ ok: false, reason: 'invalid-relation-target' })
    expect(prepareMaterialAgentTransaction([{
      type: 'material-split',
      payload: {
        sourceAssetId: 'selected',
        parts: [
          { title: '发现信号', content: '发现异常信号。', kind: 'event' },
          { title: '人物判断', content: '陆晨曦确认信号异常。', kind: 'character-fact' }
        ]
      }
    }], materialAssets)).toMatchObject({
      ok: true,
      operations: [
        { type: 'create', asset: { title: '发现信号', kind: 'event' } },
        { type: 'create', asset: { title: '人物判断', kind: 'character-fact' } },
        { type: 'update', assetId: 'selected', patch: { status: 'archived' } }
      ]
    })
    expect(prepareMaterialAgentTransaction([{
      type: 'material-relations',
      payload: {
        links: [{
          sourceId: 'selected',
          targetId: 'related',
          relation: 'place',
          reason: '都发生在雾港'
        }]
      }
    }], materialAssets)).toMatchObject({
      ok: true,
      operations: expect.arrayContaining([
        expect.objectContaining({ type: 'update', assetId: 'selected' }),
        expect.objectContaining({ type: 'update', assetId: 'related' })
      ])
    })
    var materialResponse = createAdvisorTaskResponse({
      taskType: 'materials.classify',
      advice: JSON.stringify({
        summary: '归入剧情事件',
        actions: [{
          type: 'material-classification',
          payload: { changes: [{ assetId: 'selected', kind: 'event' }] }
        }]
      }),
      target: { type: 'asset-selection', id: 'selected', revision: 'rev-material' }
    })
    var materialAgentResult = adaptLegacyResultToAgentResult(materialResponse.result, 'materials.classify')
    expect(materialAgentResult.actions[0]).toMatchObject({
      type: 'material-classification',
      payload: { changes: [{ assetId: 'selected', kind: 'event' }] }
    })
    var knowledgeResponse = createAdvisorTaskResponse({
      taskType: 'authoring.knowledge.query',
      advice: JSON.stringify({
        answer: '艾德加在第一章出现。',
        claims: [{ text: '艾德加在第一章出现。', confidence: 'supported', evidenceRefs: ['node:chapter-1:node-1'] }],
        missingInformation: [],
        calculations: []
      }),
      target: { type: 'project', id: 'book-knowledge', revision: 'knowledge-r1' }
    })
    expect(knowledgeResponse.result).toMatchObject({
      mode: 'review',
      knowledgeAnswer: {
        answer: '艾德加在第一章出现。',
        claims: [expect.objectContaining({ evidenceRefs: ['node:chapter-1:node-1'] })],
        missingInformation: [],
        calculations: []
      },
      typedActions: [],
      action: []
    })
    expect(buildAdvisorUserMessage(
      buildMaterialsAgentContext({ selectedAssets: materialAssets }).context,
      '分类',
      { taskType: 'materials.classify' }
    )).toContain('material-classification')

    var narrativeWorldbook = {
      id: 'wb-narrative',
      updatedAt: 1700000000000,
      worldDescription: '这一段很长的世界简介不应常驻叙事内核。',
      writingStyle: '克制、清晰，以感官细节推动场景。',
      forbidden: '不得替玩家决定行动。',
      entries: [
        {
          id: 'entry-chu',
          name: '褚岩',
          type: 'character',
          keys: ['舰长', '褚岩'],
          content: '蓝色空间号舰长，沉着且重视证据。',
          speechStyle: '短句，先确认事实，不使用感叹句',
          samples: ['先报坐标。', '结论之后再谈责任。', '我需要能复核的记录。'],
          relations: { locations: ['place-belt'], events: ['history-signal'] }
        },
        {
          id: 'entry-lu',
          name: '陆晨曦',
          type: 'character',
          content: '工程师，负责校验异常信号。',
          speechStyle: '语速快，常用反问',
          samples: ['你真觉得这是巧合？'],
          injection: { probability: 0 }
        },
        {
          id: 'entry-rule',
          name: '玩家控制权',
          type: 'rule',
          keys: ['玩家'],
          content: '不得替玩家声明未输入的决定。',
          injection: { mode: 'constant' }
        }
      ],
      geoHistory: {
        mapId: 'map-blue-space',
        placeRefs: [{
          placeId: 'place-belt',
          siteId: 'site-belt',
          name: '异常小行星带',
          semanticType: 'region',
          routeIds: ['route-main']
        }],
        nodes: [{
          id: 'history-signal',
          title: '伪装信号回荡',
          summary: '舰载 AI 在三天前发现经过伪装的引力波信号。',
          participants: ['褚岩', '陆晨曦'],
          entryIds: ['entry-chu'],
          placeRef: { placeId: 'place-belt', name: '异常小行星带' },
          mapBinding: { siteId: 'site-belt', scene: '异常小行星带' }
        }],
        playerNodes: [{
          id: 'player-history-1',
          kind: 'player-history-v1',
          summary: '玩家确认信号并非自然形成。',
          participants: ['陆晨曦'],
          placeId: 'place-belt',
          sourceNodeId: 'history-signal',
          capturedAt: 1700000000100
        }]
      }
    }
    var narrativeMemories = [{
      id: 'memory-diary',
      status: 'active',
      scope: 'session',
      scopeId: 'session-1',
      kind: 'fact',
      content: '陆晨曦保存着一本泛黄的纸质日记。',
      confidence: 0.9,
      updatedAt: 1700000000200
    }]
    var narrativeRuntime = {
      worldMapState: {
        placeId: 'place-belt',
        currentScene: '生态区观测舱'
      },
      writingTime: { eraName: '危机纪元', year: '227' },
      placeStates: {
        'place-belt': { status: '航行警戒', controllerId: 'ship:blue-space', danger: 78 }
      },
      characterStates: {
        'character-chu': {
          status: '指挥中',
          alive: true,
          placeId: 'place-belt',
          goal: '确认信号来源'
        }
      },
      characterRelations: {
        'relation:chu-lu': {
          subjectId: 'character-chu',
          objectId: 'character-player',
          kind: 'guardian',
          status: 'confirmed'
        }
      },
      canonicalFacts: {
        'fact:signal-origin': {
          subjectId: 'signal',
          predicate: 'origin',
          value: 'non-natural',
          status: 'confirmed'
        }
      },
      encounteredCharacters: [
        { id: 'character-chu', name: '褚岩' },
        { id: 'character-lu', name: '陆晨曦' }
      ],
      goals: [{ id: 'goal-signal', title: '确认信号来源', status: 'active' }],
      keyChoices: [{ id: 'choice-report', label: '向舰长报告异常' }],
      playerCharacter: { id: 'character-player', name: '陆晨曦' },
      dialogueCharacter: { id: 'entry-chu', name: '褚岩' },
      runtimeEvents: [{
        id: 'evt-signal-state',
        type: 'state_delta',
        ts: 1,
        payload: {
          kind: 'signal-alert',
          placeId: 'place-belt',
          after: {
            placeStates: {
              'place-belt': { status: '航行警戒', controllerId: 'ship:blue-space', danger: 78 }
            }
          }
        }
      }]
    }
    var narrativeKernel = buildNarrativeKernel({
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      messages: [
        { id: 'msg-1', role: 'assistant', content: '信号再次回荡。' },
        { id: 'msg-2', role: 'user', content: '我去找褚岩核对信号。' }
      ],
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(narrativeKernel.revision).toMatch(/^nar-/)
    expect(narrativeKernel.blocks.map(function (block) { return block.kind })).toEqual([
      'rules',
      'turn',
      'scene',
      'cast',
      'lore',
      'recent',
      'continuity',
      'style'
    ])
    // P2：activatedLore —— 关键词命中的普通世界书条目进入 Kernel（rule/forbidden 不进 lore）。
    var loreBlock = narrativeKernel.blocks.find(function (block) { return block.kind === 'lore' })
    expect(loreBlock).toBeTruthy()
    expect(loreBlock.content.entries.map(function (entry) { return entry.entryId }))
      .toEqual(expect.arrayContaining(['entry-chu']))
    // A4 关系修复（2026-10-08）：store 侧 relations.locations/characters 命名此前被注入端
    // （旧读 placeIds/characterIds）无视，条目只能靠 keyword 命中；修复后绑定优先于 keyword，
    // 本 fixture 的 entry-chu 经绑定命中（matchReason 'bound'）——旧断言锁定的是 bug 行为。
    expect(loreBlock.content.entries[0]).toMatchObject({
      matchReason: 'bound'
    })
    expect(narrativeKernel.activatedLore.reasons).toMatchObject({ bound: 1 })
    expect(JSON.stringify(narrativeKernel)).toContain('不得替玩家声明未输入的决定')
    expect(JSON.stringify(narrativeKernel)).not.toContain('这一段很长的世界简介')
    expect(JSON.stringify(narrativeKernel.blocks.find(function (block) {
      return block.kind === 'continuity'
    }))).toContain('ship:blue-space')
    expect(JSON.stringify(narrativeKernel.blocks.find(function (block) {
      return block.kind === 'continuity'
    }))).toContain('relation:chu-lu')
    expect(JSON.stringify(narrativeKernel.blocks.find(function (block) {
      return block.kind === 'continuity'
    }))).toContain('fact:signal-origin')
    expect(narrativeKernel.blocks.find(function (block) {
      return block.kind === 'continuity'
    }).sourceRefs).toContain('runtime-event:evt-signal-state')
    expect(JSON.stringify(narrativeKernel)).not.toContain('这一段很长的世界简介')
    expect(narrativeKernel.toolCatalog.map(function (tool) { return tool.name })).toEqual([
      'world_lookup',
      'geo_lookup',
      'submit_narrative_beat_plan'
    ])
    var cast = narrativeKernel.blocks.find(function (block) { return block.kind === 'cast' }).content.members
    var speaker = cast.find(function (member) { return member.role === 'speaker' })
    var nonSpeaker = cast.find(function (member) { return member.name === '陆晨曦' })
    expect(speaker.voice).toEqual({
      speechStyle: '短句，先确认事实，不使用感叹句',
      samples: ['先报坐标。', '结论之后再谈责任。', '我需要能复核的记录。']
    })
    expect(nonSpeaker.voice).toBeUndefined()
    expect(narrativeKernel.voice).toMatchObject({ anchored: true, speakerId: speaker.speakerId, sampleCount: 3 })
    // W6·C：local-rules —— 本地约束文件块（rules 之后；内容保留原始换行；无输入时不存在——上面
    // 的 kinds 断言已锁定）。这里的 base kernel 未传 localRules。
    var localRulesKernel = buildNarrativeKernel({
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      messages: [{ id: 'msg-lr', role: 'user', content: '继续。' }],
      projectId: 'wb-narrative',
      sessionId: 'session-1',
      localRules: {
        files: [
          { id: '禁用句式', name: '禁用句式', kind: 'forbidden', content: '不要写：\n- 不是…而是…\n- 心中一凛', sourceRef: 'local-rule:禁用句式.md' },
          { id: '写作约束', name: '写作约束', kind: 'rule', content: '每段只写一个动作。', sourceRef: 'local-rule:写作约束.md' }
        ]
      }
    })
    expect(localRulesKernel.blocks.map(function (block) { return block.kind }).slice(0, 2)).toEqual(['rules', 'local-rules'])
    var localRulesBlock = localRulesKernel.blocks.find(function (block) { return block.kind === 'local-rules' })
    expect(localRulesBlock.content.files.map(function (file) { return file.kind })).toEqual(['forbidden', 'rule'])
    expect(localRulesBlock.content.files[0].content).toContain('\n')  // 换行不被折叠
    expect(localRulesBlock.content.files[0].content).toContain('- 不是…而是…')
    expect(localRulesBlock.content.note).toContain('与规则块同级')
    expect(localRulesBlock.truncated).toBe(false)
    expect(localRulesBlock.chars).toBeLessThanOrEqual(2000)
    expect(localRulesKernel.revision).not.toBe(narrativeKernel.revision)
    const lexiconKernel = buildNarrativeKernel({ projectId: 'wb-narrative', messages: [{ role: 'user', content: '继续' }],
      lexicon: { banned: [{ word: '心中一凛', level: 1 }], own: [{ word: '雾港' }], canon: [{ term: '陆晨曦', aliases: ['小陆'] }] } })
    const lexiconBlock = lexiconKernel.blocks.find(block => block.kind === 'local-rules')
    expect(lexiconBlock.sourceRefs).toContain('lexicon:词汇表.json')
    expect(lexiconBlock.content.files[0].content).toContain('心中一凛')
    expect(lexiconBlock.content.files[0].content).toContain('雾港')
    expect(lexiconBlock.content.files[0].content).toContain('小陆')
    expect(lexiconBlock.chars).toBeLessThanOrEqual(2000)
    // 超预算：统一的正文上限二分截断，元数据保留，块可序列化 ≤2000。
    var oversizedLocalRulesKernel = buildNarrativeKernel({
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      messages: [{ id: 'msg-lr2', role: 'user', content: '继续。' }],
      projectId: 'wb-narrative',
      sessionId: 'session-1',
      localRules: {
        files: [{ id: '超长约束', name: '超长约束', kind: 'rule', content: '长'.repeat(5000), sourceRef: 'local-rule:超长.md' }]
      }
    })
    var oversizedLocalRulesBlock = oversizedLocalRulesKernel.blocks.find(function (block) { return block.kind === 'local-rules' })
    expect(oversizedLocalRulesBlock.truncated).toBe(true)
    expect(oversizedLocalRulesBlock.chars).toBeLessThanOrEqual(2000)
    expect(oversizedLocalRulesBlock.content.files[0].truncated).toBe(true)
    expect(oversizedLocalRulesBlock.content.files[0].content.length).toBeLessThan(5000)
    var crowdedCharacters = Array.from({ length: 8 }, function (_, index) {
      return {
        id: `crowded-${index + 1}`,
        name: `在场角色${index + 1}`,
        type: 'character',
        content: `角色${index + 1}的完整设定：${'负责记录现场事实、辨认风险并坚持自己的行动边界。'.repeat(12)}`,
        speechStyle: `角色${index + 1}只说短句，并优先复述可核验事实。`,
        samples: Array.from({ length: 5 }, function (__, sampleIndex) {
          return `角色${index + 1}的示例台词${sampleIndex + 1}：${'先确认记录，再作判断。'.repeat(8)}`
        })
      }
    })
    var crowdedKernel = buildNarrativeKernel({
      worldbook: { id: 'wb-crowded', entries: crowdedCharacters },
      runtimeState: {
        encounteredCharacters: crowdedCharacters.map(function (entry) { return { id: entry.id, name: entry.name } }),
        dialogueCharacter: { id: crowdedCharacters[0].id, name: crowdedCharacters[0].name }
      },
      messages: [{ id: 'crowded-turn', role: 'user', content: '请大家依次说明情况。' }],
      projectId: 'wb-crowded',
      sessionId: 'session-crowded'
    })
    var crowdedCastBlock = crowdedKernel.blocks.find(function (block) { return block.kind === 'cast' })
    expect(crowdedCastBlock.truncated).toBe(false)
    expect(crowdedCastBlock.chars).toBeLessThanOrEqual(1200)
    expect(crowdedCastBlock.content.members).toHaveLength(8)
    expect(crowdedCastBlock.content.members.map(function (member) { return [member.name, member.speakerId] }))
      .toEqual(expect.arrayContaining(crowdedCharacters.map(function (entry) { return [entry.name, `char:${entry.id}`] })))
    expect(crowdedCastBlock.content.members.filter(function (member) { return member.voice })).toHaveLength(1)
    expect(crowdedCastBlock.content.members.find(function (member) { return member.role === 'speaker' }).voice.samples.length)
      .toBeGreaterThanOrEqual(1)
    var deepRosterCharacters = Array.from({ length: 14 }, function (_, index) {
      return {
        id: `deep-roster-${index + 1}`,
        name: `名册角色${index + 1}`,
        type: 'character',
        content: `名册角色${index + 1}的角色卡。`,
        speechStyle: `名册角色${index + 1}的专属声口。`,
        samples: [`名册角色${index + 1}的专属台词。`]
      }
    })
    var selectedDeepRosterCharacter = deepRosterCharacters[13]
    var deepRosterKernel = buildNarrativeKernel({
      worldbook: { id: 'wb-deep-roster', entries: deepRosterCharacters },
      runtimeState: {
        encounteredCharacters: [
          { id: deepRosterCharacters[0].id, name: deepRosterCharacters[0].name },
          { id: selectedDeepRosterCharacter.id, name: selectedDeepRosterCharacter.name }
        ],
        dialogueCharacter: {
          id: selectedDeepRosterCharacter.id,
          name: selectedDeepRosterCharacter.name
        }
      },
      messages: [{ id: 'deep-roster-turn', role: 'user', content: '请名册角色14回答。' }],
      projectId: 'wb-deep-roster',
      sessionId: 'session-deep-roster'
    })
    var deepRosterCast = deepRosterKernel.blocks.find(function (block) { return block.kind === 'cast' }).content.members
    var deepRosterSpeaker = deepRosterCast.find(function (member) { return member.role === 'speaker' })
    expect(deepRosterSpeaker).toMatchObject({
      speakerId: `char:${selectedDeepRosterCharacter.id}`,
      name: selectedDeepRosterCharacter.name,
      voice: {
        speechStyle: selectedDeepRosterCharacter.speechStyle,
        samples: selectedDeepRosterCharacter.samples
      }
    })
    expect(deepRosterCast.filter(function (member) { return member.role !== 'speaker' && member.voice })).toHaveLength(0)
    expect(deepRosterKernel.voice).toMatchObject({
      anchored: true,
      speakerId: `char:${selectedDeepRosterCharacter.id}`,
      sampleCount: 1
    })
    expect(getNarrativeToolCatalog().map(function (tool) { return tool.name })).toEqual([
      ...NARRATIVE_READ_TOOL_NAMES,
      'submit_narrative_beat_plan'
    ])
    var historicalKernel = buildNarrativeKernel({
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      messages: [{ id: 'history-turn', role: 'user', content: '请追溯这条信号的历史。' }],
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(historicalKernel.toolCatalog.map(function (tool) { return tool.name })).toEqual([
      'world_lookup',
      'geo_lookup',
      'history_lookup',
      'submit_narrative_beat_plan'
    ])
    var longNarrativeMessages = [
      { id: 'long-1', role: 'assistant', content: '陆晨曦抵达生态区观测舱，发现异常信号。' },
      { id: 'long-2', role: 'user', content: '我把异常信号记录在纸质日记里。' },
      { id: 'long-3', role: 'assistant', content: '褚岩要求她继续确认信号来源。' },
      { id: 'long-4', role: 'user', content: '我检查三天前的波形。' },
      { id: 'long-5', role: 'assistant', content: '波形仍然指向小行星带。' },
      { id: 'long-6', role: 'user', content: '我去找褚岩。' }
    ]
    var sceneSummaryResolution = resolveNarrativeSceneSummary({
      messages: longNarrativeMessages,
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(sceneSummaryResolution.summary).toMatchObject({
      revision: expect.stringMatching(/^scene-/),
      sourceRevision: expect.stringMatching(/^scene-src-/),
      sourceMessageCount: 2,
      recentMessageCount: 4
    })
    expect(sceneSummaryResolution.summary.summary).toContain('生态区观测舱')
    var reusedSceneSummary = resolveNarrativeSceneSummary({
      messages: longNarrativeMessages,
      previousSummary: sceneSummaryResolution.summary,
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(reusedSceneSummary.reused).toBe(true)
    expect(reusedSceneSummary.summary.updatedAt).toBe(sceneSummaryResolution.summary.updatedAt)
    var changedSceneSummary = resolveNarrativeSceneSummary({
      messages: longNarrativeMessages.map(function (message, index) {
        return index === 0 ? { ...message, content: `${message.content}舷窗外没有星光。` } : message
      }),
      previousSummary: sceneSummaryResolution.summary,
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(changedSceneSummary.reused).toBe(false)
    expect(changedSceneSummary.summary.sourceRevision).not.toBe(sceneSummaryResolution.summary.sourceRevision)
    var summarizedKernel = buildNarrativeKernel({
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      messages: longNarrativeMessages,
      sceneSummary: sceneSummaryResolution.summary,
      projectId: 'wb-narrative',
      sessionId: 'session-1'
    })
    expect(summarizedKernel.blocks.map(function (block) { return block.kind })).toContain('summary')
    expect(JSON.stringify(summarizedKernel.blocks.find(function (block) {
      return block.kind === 'summary'
    }))).toContain('生态区观测舱')

    // P2：无条目命中时退回世界概述（全新会话不空白写作），且不虚构缺失角色。
    var emptyLoreWorldbook = {
      id: 'wb-empty',
      worldDescription: '暮湾镇，一个被海雾笼罩的渔港。',
      entries: [{ id: 'e-inner', name: '内务府', type: 'organization', keys: ['内务府'], content: '内务府在城北。' }]
    }
    var emptyLoreKernel = buildNarrativeKernel({
      worldbook: emptyLoreWorldbook,
      runtimeState: { worldMapState: { placeId: 'dock' }, writingTime: {} },
      messages: [{ id: 'm-1', role: 'user', content: '我走进码头。' }],
      projectId: 'wb-empty',
      sessionId: 'session-1'
    })
    var emptyLoreBlock = emptyLoreKernel.blocks.find(function (block) { return block.kind === 'lore' })
    expect(emptyLoreBlock.content.entries[0]).toMatchObject({
      matchReason: 'overview',
      name: '世界概述'
    })
    expect(emptyLoreKernel.activatedLore.reasons).toMatchObject({ overview: 1 })

    var narrativeSnapshot = {
      projectId: 'wb-narrative',
      sessionId: 'session-1',
      worldbook: narrativeWorldbook,
      runtimeState: narrativeRuntime,
      memories: narrativeMemories
    }
    var politicalWorldbook = {
      ...narrativeWorldbook,
      entries: narrativeWorldbook.entries.concat({
        id: 'entry-council',
        name: '港务议会',
        type: 'organization',
        keys: ['议会', '港务议会'],
        content: '港务议会控制港口，并与巡灯人同盟公开敌对。'
      })
    }
    var politicalRuntime = {
      factionRelations: { '港务议会': -35, '巡灯人同盟': 60 },
      characterRelations: {
        'relation:lu-chu': {
          subjectId: 'entry-lu', objectId: 'entry-chu', kind: 'guardian', status: 'confirmed',
          sourceRefs: ['runtime-event:relation-confirmed']
        }
      },
      canonicalFacts: {
        'fact:harbor-control': {
          subjectId: 'place-harbor', predicate: 'controller', value: '港务议会', status: 'confirmed',
          confidence: 0.9, sourceRefs: ['runtime-event:harbor-control']
        }
      },
      placeStates: {
        'place-harbor': { status: '戒严', controllerId: '港务议会', danger: 72 }
      },
      worldMapState: { placeId: 'place-harbor' },
      dialogueCharacter: { id: 'entry-chu', name: '褚岩' },
      encounteredCharacters: [{ id: 'entry-chu', name: '褚岩' }]
    }
    var politicalSnapshot = {
      projectId: 'wb-politics',
      sessionId: 'session-politics',
      worldbook: politicalWorldbook,
      runtimeState: politicalRuntime,
      memories: []
    }
    var politicalRuntimeBeforeIndex = JSON.stringify(politicalRuntime)
    var politicalIndex = createNarrativeResourceIndex(politicalSnapshot)
    expect(JSON.stringify(politicalRuntime)).toBe(politicalRuntimeBeforeIndex)
    expect(politicalIndex.counts.politics).toBe(5)
    expect(politicalIndex.resources.filter(function (item) { return item.domain === 'politics' })).toHaveLength(5)
    expect(politicalIndex.resources
      .filter(function (item) { return item.domain === 'politics' && item.sourceRefs.some(function (ref) { return ref.startsWith('runtime-event:') }) })
      .every(function (item) { return item.trust === 'runtime-confirmed' && item.conflictState === 'clean' }))
      .toBe(true)
    expect(politicalIndex.byId.has('fact:harbor-control')).toBe(true)
    expect(politicalIndex.byId.has('fact:fact:harbor-control')).toBe(false)
    expect(politicalIndex.byId.has('character-relation:lu-chu')).toBe(true)
    expect(politicalIndex.byId.has('character-relation:relation:lu-chu')).toBe(false)
    var politicalTrace = traceNarrativePolitics(politicalIndex, ['faction:港务议会'], {}, 4)
    expect(politicalTrace.map(function (item) { return item.id })).toEqual(expect.arrayContaining([
      'faction:港务议会',
      'place-control:place-harbor',
      'fact:harbor-control'
    ]))
    expect(politicalTrace).toHaveLength(3)
    expect(traceNarrativePolitics(politicalIndex, ['faction:港务议会'], {}, 2)).toHaveLength(2)
    var endedPoliticalIndex = createNarrativeResourceIndex({
      ...politicalSnapshot,
      runtimeState: {
        ...politicalRuntime,
        characterRelations: {
          ...politicalRuntime.characterRelations,
          'relation:lu-chu': { ...politicalRuntime.characterRelations['relation:lu-chu'], status: 'ended' }
        }
      }
    })
    expect(endedPoliticalIndex.byId.get('character-relation:lu-chu').conflictState).toBe('stale')
    expect(createNarrativeResourceSnapshotRevision({
      ...politicalSnapshot,
      runtimeState: { ...politicalRuntime, factionRelations: { ...politicalRuntime.factionRelations, '港务议会': -34 } }
    })).not.toBe(politicalIndex.revision)
    var narrativeIndex = createNarrativeResourceIndex(narrativeSnapshot)
    var cachedNarrativeIndex = getNarrativeResourceIndex(narrativeSnapshot)
    expect(cachedNarrativeIndex.revision).toBe(narrativeIndex.revision)
    expect(getNarrativeResourceIndex(narrativeSnapshot)).toBe(cachedNarrativeIndex)
    expect(narrativeIndex.counts).toMatchObject({
      world: 4,
      geo: 1,
      history: 2,
      memory: 1
    })
    var sharedAuthoringIndex = createNarrativeResourceIndex({
      ...narrativeSnapshot,
      additionalResources: [{
        id: 'node:chapter-1:node-edgar',
        domain: 'authoring-manuscript',
        type: 'manuscript',
        title: '第一章 · 1.1',
        summary: '艾德加在钟楼下把钥匙交给莉娜。',
        sourceRefs: ['node:chapter-1:node-edgar']
      }]
    })
    expect(searchNarrativeResources(sharedAuthoringIndex, 'authoring-manuscript', {
      query: '艾德加', limit: 4
    })).toEqual([expect.objectContaining({
      id: 'node:chapter-1:node-edgar',
      sourceRefs: ['node:chapter-1:node-edgar']
    })])

    expect(validateNarrativeToolCall({
      id: 'call-invalid',
      name: 'world_lookup',
      arguments: { action: 'search', query: '褚岩', limit: 99 }
    })).toMatchObject({
      valid: false,
      error: { code: 'NARRATIVE_TOOL_LIMIT_INVALID' }
    })

    var narrativeRegistry = createNarrativeToolRegistry({
      index: narrativeIndex,
      projectId: 'wb-narrative',
      sessionId: 'session-1',
      currentPlaceId: 'place-belt'
    })
    var worldLookup = await narrativeRegistry.execute({
      id: 'call-world',
      name: 'world_lookup',
      arguments: { action: 'search', query: '褚岩', limit: 3 }
    })
    expect(worldLookup).toMatchObject({
      ok: true,
      tool: 'world_lookup',
      items: [expect.objectContaining({
        id: 'entry-chu',
        type: 'character',
        sourceRefs: ['worldbook-entry:entry-chu'],
        trust: 'canonical',
        conflictState: 'clean',
        eligibleEvidence: true
      })]
    })
    var pagedWorldResources = searchNarrativeResources(narrativeIndex, 'world', {
      query: '',
      limit: 1
    })
    expect(pagedWorldResources).toHaveLength(1)
    expect(pagedWorldResources.nextCursor).toBeTruthy()
    expect(parseNarrativeCursor(pagedWorldResources.nextCursor, {
      revision: narrativeIndex.revision,
      domain: 'world'
    })).toMatchObject({ valid: true })
    expect(parseNarrativeCursor(createNarrativeCursor({
      revision: 'old-revision',
      domain: 'world',
      sortKey: '000001:00000000000000000001',
      itemId: 'old-item'
    }), {
      revision: narrativeIndex.revision,
      domain: 'world'
    })).toMatchObject({
      valid: false,
      error: { code: 'NARRATIVE_CURSOR_STALE' }
    })
    var pagedWorldResourcesNext = searchNarrativeResources(narrativeIndex, 'world', {
      query: '',
      limit: 1,
      cursor: pagedWorldResources.nextCursor
    })
    expect(pagedWorldResourcesNext[0].id).not.toBe(pagedWorldResources[0].id)
    var evidenceReport = validateNarrativeEvidence({
      finalText: '褚岩要求核对信号。',
      kernel: narrativeKernel,
      toolResults: [worldLookup]
    })
    expect(evidenceReport).toMatchObject({
      status: 'covered',
      trustedItemCount: 1,
      sourceRefs: expect.arrayContaining(['worldbook-entry:entry-chu'])
    })
    var geoLookup = await narrativeRegistry.execute({
      id: 'call-geo',
      name: 'geo_lookup',
      arguments: { action: 'current' }
    })
    expect(geoLookup.items[0]).toMatchObject({
      id: 'place-belt',
      title: '异常小行星带'
    })
    var historyLookup = await narrativeRegistry.execute({
      id: 'call-history',
      name: 'history_lookup',
      arguments: {
        action: 'trace',
        ids: ['player-history-1'],
        filters: { placeIds: ['place-belt'] }
      }
    })
    expect(historyLookup.items.map(function (item) { return item.id })).toEqual(
      expect.arrayContaining(['player-history-1', 'history-signal'])
    )
    var memoryLookup = await narrativeRegistry.execute({
      id: 'call-memory',
      name: 'memory_lookup',
      arguments: {
        action: 'search',
        query: '纸质日记',
        filters: { scopes: ['session'] }
      }
    })
    expect(memoryLookup.items[0]).toMatchObject({
      id: 'memory-diary',
      type: 'fact'
    })
    expect(await narrativeRegistry.execute({
      id: 'call-cross-scope',
      name: 'memory_lookup',
      arguments: {
        action: 'search',
        query: '日记',
        filters: { scopes: ['project'] }
      }
    })).toMatchObject({
      ok: true,
      items: []
    })

    expect(resolveNarrativeActiveToolNames('港务议会与巡灯人同盟现在是敌对阵营吗？', {
      hasPolitics: true
    })).toContain('politics_lookup')
    expect(validateNarrativeToolInput('politics_lookup', {
      action: 'trace', ids: ['faction:港务议会'], limit: 4
    }).valid).toBe(true)

    var politicalKernel = buildNarrativeKernel({
      worldbook: politicalWorldbook,
      runtimeState: politicalRuntime,
      messages: [{
        id: 'politics-question',
        role: 'user',
        content: '港务议会与巡灯人同盟现在是敌对阵营吗？'
      }],
      projectId: 'wb-politics',
      sessionId: 'session-politics'
    })
    var politicalRegistry = createNarrativeToolRegistry({
      index: politicalIndex,
      projectId: 'wb-politics',
      sessionId: 'session-politics',
      currentPlaceId: 'place-harbor'
    })
    var currentPolitics = await politicalRegistry.execute({
      id: 'call-current-politics',
      name: 'politics_lookup',
      arguments: { action: 'current', limit: 1 }
    })
    expect(currentPolitics.items).toHaveLength(1)
    var validBeatPlan = {
      responseObligation: '回答两个组织当前是否敌对',
      causalSteps: ['核对世界书组织条目', '核对当前政治关系'],
      revealOrChange: '明确当前控制权与敌对关系',
      endCondition: '给出有依据的当前判断'
    }
    var catalogs = []
    var step = 0
    var politicsRun = await runNarrativeAgentLoop({
      kernel: politicalKernel,
      registry: politicalRegistry,
      requestId: 'politics-chain',
      decisionRunner: async function (request) {
        catalogs.push(request.tools.map(function (tool) { return tool.name }))
        step += 1
        if (step === 1) return { kind: 'tool_calls', calls: [{ id: 'plan', name: 'submit_narrative_beat_plan', arguments: validBeatPlan }] }
        if (step === 2) return { kind: 'tool_calls', calls: [{ id: 'world', name: 'world_lookup', arguments: { action: 'search', query: '港务议会', limit: 2 } }] }
        if (step === 3) return { kind: 'tool_calls', calls: [{ id: 'politics', name: 'politics_lookup', arguments: { action: 'trace', ids: ['faction:港务议会'], limit: 4 } }] }
        return { kind: 'final_ready', text: '议会仍控制港口，但巡灯人同盟已经公开拒绝协助。', calls: [] }
      }
    })
    expect(catalogs[0]).not.toContain('politics_lookup')
    expect(catalogs[1]).not.toContain('politics_lookup')
    expect(catalogs[2]).toContain('politics_lookup')
    expect(politicsRun.trace.calls.map(function (call) { return call.name })).toContain('politics_lookup')

    const validVerdict = parseNarrativeCriticVerdict(JSON.stringify({
      schemaVersion: 1,
      pass: true,
      scores: { voiceConsistency: 4, grounding: 4, continuity: 3, readability: 4 },
      flags: ['minor-register-drift', '原始正文：这是不应持久化的任意模型输出'],
      reason: '声口基本稳定。'
    }))
    expect(validVerdict).toMatchObject({
      pass: true,
      scores: { voiceConsistency: 4 },
      flags: ['minor-register-drift']
    })
    expect(parseNarrativeCriticVerdict('{"pass":true,"rewrittenText":"禁止持久化"}')).toBeNull()
    expect(parseNarrativeCriticVerdict(JSON.stringify({
      schemaVersion: 1,
      pass: true,
      scores: { voiceConsistency: 4, grounding: 4, continuity: 3, readability: 4 },
      flags: [],
      reason: '短诊断',
      rewriteHint: '换成这一整段文字'
    }))).toBeNull()

    clearNarrativeCriticMetrics()
    var voiceKernel = {
      ...politicalKernel,
      voice: { anchored: true, speakerId: 'char:entry-chu', sampleCount: 3 }
    }
    var productionCalls = 0
    var productionDecisionRunner = async function () {
      productionCalls += 1
      if (productionCalls === 1) {
        return {
          kind: 'tool_calls',
          calls: [{ id: 'critic-plan', name: 'submit_narrative_beat_plan', arguments: validBeatPlan }]
        }
      }
      return { kind: 'final_ready', text: '原始可见正文。', calls: [] }
    }
    var releaseCritic
    var criticGate = new Promise(function (resolve) { releaseCritic = resolve })
    var visible = []
    var criticResolved = false
    var run = await runNarrativeAgentGeneration({
      kernel: voiceKernel,
      registry: politicalRegistry,
      requestId: 'critic-shadow-run',
      decisionRunner: productionDecisionRunner,
      criticRunner: async function () {
        await criticGate
        criticResolved = true
        return validVerdict
      },
      criticSampleRate: 1,
      callbacks: { onChunk: function ({ content }) { visible.push(content) } }
    })
    expect(run.finalText).toBe('原始可见正文。')
    expect(visible.join('')).toBe('原始可见正文。')
    expect(criticResolved).toBe(false)
    releaseCritic()
    await flushNarrativeCriticQueue()
    expect(criticResolved).toBe(true)
    const metric = listNarrativeCriticMetrics().find(function (item) { return item.runId === 'critic-shadow-run' })
    expect(metric).toMatchObject({ outcome: 'success', voiceVariant: 'anchored' })
    expect(JSON.stringify(metric)).not.toContain('原始可见正文。')

    var timeoutNarrativeCalls = 0
    var timeoutRun = await runNarrativeAgentGeneration({
      kernel: voiceKernel,
      registry: politicalRegistry,
      requestId: 'critic-timeout-run',
      decisionRunner: async function () {
        timeoutNarrativeCalls += 1
        return timeoutNarrativeCalls === 1
          ? { kind: 'tool_calls', calls: [{ id: 'timeout-plan', name: 'submit_narrative_beat_plan', arguments: validBeatPlan }] }
          : { kind: 'final_ready', text: '超时仍不影响正文。', calls: [] }
      },
      criticRunner: async function () {
        var error = new Error('critic timeout')
        error.code = 'NARRATIVE_CRITIC_TIMEOUT'
        throw error
      },
      criticSampleRate: 1,
      callbacks: { onChunk: function () {} }
    })
    var invalidNarrativeCalls = 0
    var invalidRun = await runNarrativeAgentGeneration({
      kernel: voiceKernel,
      registry: politicalRegistry,
      requestId: 'critic-invalid-run',
      decisionRunner: async function () {
        invalidNarrativeCalls += 1
        return invalidNarrativeCalls === 1
          ? { kind: 'tool_calls', calls: [{ id: 'invalid-plan', name: 'submit_narrative_beat_plan', arguments: validBeatPlan }] }
          : { kind: 'final_ready', text: '无效评语仍不影响正文。', calls: [] }
      },
      criticRunner: async function () { return '{"schemaVersion":1,"pass":true,"rewrittenText":"禁止"}' },
      criticSampleRate: 1,
      callbacks: { onChunk: function () {} }
    })
    await flushNarrativeCriticQueue()
    expect(timeoutRun.finalText).toBe('超时仍不影响正文。')
    expect(invalidRun.finalText).toBe('无效评语仍不影响正文。')
    expect(listNarrativeCriticMetrics().filter(function (item) {
      return ['critic-timeout-run', 'critic-invalid-run'].includes(item.runId)
    }).map(function (item) { return item.outcome })).toEqual(expect.arrayContaining(['timeout', 'invalid']))
    var ignoredAbortSignal = false
    scheduleNarrativeCriticShadow({
      runId: 'critic-never-resolves',
      finalText: '调度器必须在 runner 无响应时自行结束。',
      textHash: 'caller-controlled-hash-must-not-persist',
      timeoutMs: 10,
      runner: async function ({ signal }) {
        signal.addEventListener('abort', function () { ignoredAbortSignal = true }, { once: true })
        return new Promise(function () {})
      }
    })
    await flushNarrativeCriticQueue()
    expect(ignoredAbortSignal).toBe(true)
    var timedOutMetric = listNarrativeCriticMetrics().find(function (item) {
      return item.runId === 'critic-never-resolves'
    })
    expect(timedOutMetric).toMatchObject({ outcome: 'timeout' })
    expect(Object.prototype.hasOwnProperty.call(timedOutMetric, 'textHash')).toBe(false)

    var narrativeToolCatalog = getNarrativeToolCatalog()
    var providerTurnRequest = {
      schemaVersion: GENERATION_AGENT_TURN_SCHEMA_VERSION,
      requestId: 'provider-turn-1',
      provider: {
        id: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'secret-provider-key',
        model: 'tool-model',
        format: 'openai'
      },
      messages: [
        { role: 'system', content: '只根据工具证据回答。' },
        { role: 'user', content: '褚岩在哪里？' }
      ],
      tools: narrativeToolCatalog,
      options: {
        maxTokens: 600,
        temperature: 0.2,
        parallelToolCalls: true
      }
    }
    expect(validateGenerationAgentTurnRequest(providerTurnRequest)).toMatchObject({
      valid: true,
      request: {
        requestId: 'provider-turn-1',
        provider: { format: 'openai' }
      }
    })
    // P1：模型步骤超时上限放宽到 100s（计划 35s / 正文 60s / 补全 45s 均在范围内）。
    expect(validateGenerationAgentTurnRequest({
      ...providerTurnRequest,
      options: { ...providerTurnRequest.options, timeoutMs: 60000 }
    }).valid).toBe(true)
    expect(validateGenerationAgentTurnRequest({
      ...providerTurnRequest,
      options: { ...providerTurnRequest.options, timeoutMs: 100001 }
    }).valid).toBe(true)
    expect(resolveGenerationToolProtocol({
      id: 'MiniMax',
      baseUrl: 'https://api.minimaxi.com/anthropic'
    })).toBe('anthropic')
    expect(resolveToolCallingProvider({
      id: 'MiniMax',
      baseUrl: 'https://api.minimaxi.com/anthropic',
      apiKey: 'secret',
      model: 'MiniMax-M2.7'
    })).toMatchObject({
      protocol: 'anthropic',
      url: 'https://api.minimaxi.com/anthropic/v1/messages',
      capabilities: {
        toolCalls: true,
        parallelToolCalls: true
      }
    })

    expect(resolveGenerationToolProtocol({
      id: 'openai',
      baseUrl: 'https://api.openai.com/v1/responses',
      format: 'responses'
    })).toBe('openai-responses')
    var capturedResponsesRequest = null
    var responsesProviderTurn = await runToolCallingProviderTurn({
      ...providerTurnRequest,
      provider: {
        ...providerTurnRequest.provider,
        baseUrl: 'https://api.openai.com/v1',
        format: 'responses'
      }
    }, {
      fetchImpl: async function (url, options) {
        capturedResponsesRequest = {
          url,
          body: JSON.parse(options.body)
        }
        return new Response(JSON.stringify({
          id: 'responses-upstream-1',
          status: 'completed',
          output: [{
            type: 'function_call',
            call_id: 'responses-upstream-call-1',
            name: 'world_lookup',
            arguments: JSON.stringify({ action: 'search', query: '褚岩', limit: 3 })
          }]
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })
    expect(capturedResponsesRequest).toMatchObject({
      url: 'https://api.openai.com/v1/responses',
      body: {
        model: 'tool-model',
        tool_choice: 'auto',
        store: false
      }
    })
    expect(capturedResponsesRequest.body.input).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user' })
    ]))
    expect(responsesProviderTurn).toMatchObject({
      kind: 'tool_calls',
      calls: [{ id: 'responses-upstream-call-1', name: 'world_lookup' }]
    })
    expect(function () {
      parseOpenAIToolResponse({
        choices: [{
          finish_reason: 'stop',
          message: { reasoning_content: 'only hidden reasoning' }
        }]
      })
    }).toThrow(/思考过程/)
    expect(function () {
      parseAnthropicToolResponse({
        stop_reason: 'end_turn',
        content: [{ type: 'thinking', thinking: 'only hidden thinking' }]
      })
    }).toThrow(/思考过程/)

    var openAiRequest = buildOpenAIToolRequest(providerTurnRequest)
    expect(openAiRequest).toMatchObject({
      model: 'tool-model',
      tool_choice: 'auto',
      parallel_tool_calls: true
    })
    expect(openAiRequest.tools[0]).toMatchObject({
      type: 'function',
      function: {
        name: 'world_lookup',
        parameters: expect.objectContaining({ type: 'object' })
      }
    })
    var conservativeOpenAiRequest = buildOpenAIToolRequest({
      ...providerTurnRequest,
      options: {
        ...providerTurnRequest.options,
        parallelToolCalls: false,
        capabilities: { parallelToolCalls: true, strictSchema: true }
      }
    })
    expect(conservativeOpenAiRequest.parallel_tool_calls).toBe(false)
    expect(conservativeOpenAiRequest.tools[0].function.strict).toBe(true)
    var openAiToolTurn = parseOpenAIToolResponse({
      id: 'chatcmpl-tool',
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'upstream-call-1',
            type: 'function',
            function: {
              name: 'world_lookup',
              arguments: JSON.stringify({ action: 'search', query: '褚岩', limit: 3 })
            }
          }]
        }
      }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
    }, { requestId: 'provider-turn-1', provider: 'openai', model: 'tool-model' })
    expect(openAiToolTurn).toMatchObject({
      kind: 'tool_calls',
      calls: [{
        id: 'upstream-call-1',
        name: 'world_lookup',
        arguments: { action: 'search', query: '褚岩', limit: 3 }
      }],
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 }
    })
    expect(parseOpenAIToolResponse({
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          tool_calls: [
            {
              id: 'parallel-world',
              type: 'function',
              function: {
                name: 'world_lookup',
                arguments: JSON.stringify({ action: 'search', query: '褚岩' })
              }
            },
            {
              id: 'parallel-geo',
              type: 'function',
              function: {
                name: 'geo_lookup',
                arguments: JSON.stringify({ action: 'current' })
              }
            }
          ]
        }
      }]
    }).calls.map(function (call) { return call.id })).toEqual(['parallel-world', 'parallel-geo'])
    expect(function () {
      parseOpenAIToolResponse({
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            tool_calls: [{
              id: 'broken-call',
              function: { name: 'world_lookup', arguments: '{"action":' }
            }]
          }
        }]
      })
    }).toThrow(/非法工具调用/)

    var anthropicTurnRequest = {
      ...providerTurnRequest,
      requestId: 'provider-turn-2',
      provider: {
        id: 'MiniMax',
        baseUrl: 'https://api.minimaxi.com/anthropic',
        apiKey: 'secret-minimax-key',
        model: 'MiniMax-M2.7',
        format: 'anthropic'
      },
      messages: [
        { role: 'system', content: '只根据工具证据回答。' },
        { role: 'user', content: '褚岩在哪里？' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{
            id: 'upstream-call-1',
            name: 'world_lookup',
            arguments: { action: 'search', query: '褚岩', limit: 3 }
          }]
        },
        {
          role: 'tool',
          name: 'world_lookup',
          toolCallId: 'upstream-call-1',
          content: JSON.stringify(worldLookup)
        }
      ]
    }
    var anthropicRequest = buildAnthropicToolRequest(anthropicTurnRequest)
    expect(anthropicRequest.system).toBe('只根据工具证据回答。')
    var forcedAnthropicRequest = buildAnthropicToolRequest({
      ...anthropicTurnRequest,
      options: {
        ...anthropicTurnRequest.options,
        toolChoice: { type: 'tool', name: 'submit_narrative_beat_plan' },
        parallelToolCalls: false,
        capabilities: { parallelToolCalls: false }
      }
    })
    expect(forcedAnthropicRequest.tool_choice).toEqual({
      type: 'tool',
      name: 'submit_narrative_beat_plan',
      disable_parallel_tool_use: true
    })
    expect(anthropicRequest.messages[1]).toMatchObject({
      role: 'assistant',
      content: [expect.objectContaining({
        type: 'tool_use',
        id: 'upstream-call-1',
        name: 'world_lookup'
      })]
    })
    expect(anthropicRequest.messages[2]).toMatchObject({
      role: 'user',
      content: [expect.objectContaining({
        type: 'tool_result',
        tool_use_id: 'upstream-call-1'
      })]
    })
    expect(parseAnthropicToolResponse({
      id: 'msg-final',
      content: [
        { type: 'thinking', thinking: 'must not escape' },
        { type: 'text', text: '褚岩正在舰桥指挥舱。' }
      ],
      stop_reason: 'end_turn',
      usage: { input_tokens: 140, output_tokens: 18 }
    }, {
      requestId: 'provider-turn-2',
      provider: 'MiniMax',
      model: 'MiniMax-M2.7'
    })).toMatchObject({
      kind: 'final_ready',
      text: '褚岩正在舰桥指挥舱。',
      usage: { inputTokens: 140, outputTokens: 18, totalTokens: 158 }
    })
    var minimaxRequest = buildMiniMaxToolRequest({
      ...anthropicTurnRequest,
      options: { ...anthropicTurnRequest.options, thinking: { budgetTokens: 512 } }
    })
    expect(minimaxRequest).toMatchObject({
      thinking: { type: 'enabled', budget_tokens: 512 },
    })
    expect(minimaxRequest.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'assistant' })
    ]))
    var minimaxParts = parseMiniMaxToolResponse({
      content: [
        { type: 'thinking', thinking: 'hidden', signature: 'round-trip-signature' },
        { type: 'tool_use', id: 'minimax-call-r3', name: 'world_lookup', input: { action: 'search', query: '褚岩', limit: 2 } }
      ],
      stop_reason: 'tool_use'
    }, { provider: 'MiniMax', model: 'MiniMax-M2.7' })
    expect(minimaxParts.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'reasoning', text: '', opaque: { signature: 'round-trip-signature' } }),
      expect.objectContaining({ type: 'tool-call', toolCallId: 'minimax-call-r3' })
    ]))
    expect(function () {
      parseOpenAIToolResponse({
        choices: [{ finish_reason: 'length', message: { content: '' } }]
      })
    }).toThrow(/输出长度上限/)
    expect(function () {
      parseAnthropicToolResponse({
        stop_reason: 'refusal',
        content: [{ type: 'text', text: '拒绝' }]
      })
    }).toThrow(/拒绝生成/)

    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.openAiChat.response.choices[0].finish_reason).toBe('tool_calls')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.openAiChat.argumentDeltas).toHaveLength(2)
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.openAiResponses.response.output[0].type).toBe('function_call')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.openAiResponses.argumentDeltas[0].callId).toBe('responses-call-1')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.anthropicToolUse.response.content[0].type).toBe('tool_use')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.anthropicToolUse.argumentDeltas[1].partialJson).toContain('伪装信号')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.minimaxThinking.response.content[0].signature).toBe('fixture-signature-only')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.minimaxThinking.argumentDeltas[0].id).toBe('minimax-call-1')
    expect(NARRATIVE_TOOL_PROTOCOL_FIXTURES.malformedCompatible.response.choices[0].message.tool_calls[0].function.arguments).toBe('{"action":')

    var transcriptInput = {
      schemaVersion: NARRATIVE_TRANSCRIPT_SCHEMA_VERSION,
      requestId: 'transcript-fixture-1',
      messages: [
        {
          id: 'message-system-1',
          role: 'system',
          parts: [{ type: 'text', text: '只依据已确认资料写作。' }]
        },
        {
          id: 'message-user-1',
          role: 'user',
          parts: [{ type: 'text', text: '我去找褚岩核对信号。' }]
        },
        {
          id: 'message-assistant-1',
          role: 'assistant',
          parts: [
            {
              type: 'reasoning',
              text: '这段供应商思考不能进入显示或持久化内容。',
              opaque: {
                signature: 'provider-signature-1',
                reasoningContent: 'provider-opaque-round-trip-1',
                ignored: 'must-be-dropped'
              }
            },
            {
              type: 'tool-call',
              toolCallId: 'transcript-call-1',
              toolName: 'world_lookup',
              input: { action: 'search', query: '褚岩', limit: 3 }
            }
          ]
        },
        {
          id: 'message-tool-1',
          role: 'tool',
          parts: [{
            type: 'tool-result',
            toolCallId: 'transcript-call-1',
            toolName: 'world_lookup',
            output: worldLookup,
            isError: false
          }]
        },
        {
          id: 'message-assistant-2',
          role: 'assistant',
          parts: [{ type: 'text', text: '褚岩正在指挥舱核对异常信号。' }]
        }
      ]
    }
    var transcript = normalizeNarrativeTranscript(transcriptInput, { preserveReasoningText: true })
    expect(transcript).toMatchObject({
      valid: true,
      transcript: {
        requestId: 'transcript-fixture-1',
        pendingToolCallIds: []
      }
    })
    expect(transcript.transcript.messages[2].parts[0]).toMatchObject({
      type: 'reasoning',
      text: '这段供应商思考不能进入显示或持久化内容。',
      opaque: {
        signature: 'provider-signature-1',
        reasoningContent: 'provider-opaque-round-trip-1'
      }
    })
    var serializedTranscript = serializeNarrativeTranscript(transcript.transcript)
    expect(serializedTranscript.valid).toBe(true)
    expect(serializedTranscript.serialized).not.toContain('供应商思考')
    expect(serializedTranscript.serialized).not.toContain('ignored')
    expect(serializedTranscript.serialized).toContain('provider-signature-1')
    var roundTrippedTranscript = deserializeNarrativeTranscript(serializedTranscript.serialized)
    expect(roundTrippedTranscript).toMatchObject({
      valid: true,
      transcript: {
        requestId: 'transcript-fixture-1',
        pendingToolCallIds: []
      }
    })
    expect(roundTrippedTranscript.transcript.messages[2].parts[0]).toMatchObject({
      type: 'reasoning',
      text: '',
      opaque: { signature: 'provider-signature-1' }
    })
    var pendingTranscript = appendNarrativeTranscriptMessage(
      { requestId: 'pending-1', messages: [] },
      {
        id: 'pending-assistant-1',
        role: 'assistant',
        parts: [{
          type: 'tool-call',
          toolCallId: 'pending-call-1',
          toolName: 'geo_lookup',
          input: { action: 'current' }
        }]
      },
      { allowPendingToolCalls: true }
    )
    expect(pendingTranscript).toMatchObject({
      valid: true,
      transcript: { pendingToolCallIds: ['pending-call-1'] }
    })
    expect(normalizeNarrativeTranscript({
      ...pendingTranscript.transcript,
      messages: [...pendingTranscript.transcript.messages, {
        id: 'pending-tool-1',
        role: 'tool',
        parts: [{
          type: 'tool-result',
          toolCallId: 'missing-call',
          toolName: 'geo_lookup',
          output: { ok: true }
        }]
      }]
    })).toMatchObject({
      valid: false,
      error: { code: 'NARRATIVE_TRANSCRIPT_TOOL_RESULT_ORPHANED' }
    })
    expect(normalizeNarrativeTranscript({
      ...pendingTranscript.transcript,
      messages: [...pendingTranscript.transcript.messages, {
        id: 'pending-assistant-2',
        role: 'assistant',
        parts: [{ type: 'text', text: '不能跳过工具结果。' }]
      }]
    })).toMatchObject({
      valid: false,
      error: { code: 'NARRATIVE_TRANSCRIPT_TOOL_RESULT_MISSING' }
    })

    var capabilityCache = createNarrativeCapabilityCache()
    var customProvider = {
      id: 'custom-compatible',
      baseUrl: 'https://provider.example/v1',
      apiKey: 'must-not-enter-capability-key',
      model: 'custom-tool-model'
    }
    var safeCapabilities = resolveNarrativeProviderCapabilities(customProvider, {
      cache: capabilityCache,
      now: 1700000001000
    })
    expect(safeCapabilities).toMatchObject({
      protocol: 'openai-chat',
      text: true,
      toolCalls: false,
      source: 'static-safe-default'
    })
    expect(safeCapabilities.cacheKey).not.toContain('must-not-enter-capability-key')
    var probedCapabilities = recordNarrativeCapabilityProbe(capabilityCache, customProvider, {
      text: true,
      toolCalls: true,
      parallelToolCalls: true,
      strictSchema: true,
      streamToolCalls: true,
      toolChoiceModes: ['auto', 'none', 'required'],
      reasoningRoundTrip: 'field'
    }, { now: 1700000002000 })
    expect(resolveNarrativeProviderCapabilities(customProvider, { cache: capabilityCache })).toMatchObject({
      toolCalls: true,
      parallelToolCalls: true,
      strictSchema: true,
      source: 'probe'
    })
    expect(downgradeNarrativeProviderCapability(capabilityCache, customProvider, 'parallelToolCalls'))
      .toMatchObject({ toolCalls: true, parallelToolCalls: false, source: 'runtime-downgrade' })
    expect(getNarrativeCapabilityCacheKey(customProvider)).not.toContain('must-not-enter-capability-key')
    expect(invalidateNarrativeCapability(capabilityCache, customProvider)).toBe(true)
    expect(resolveNarrativeProviderCapabilities(customProvider, { cache: capabilityCache }).toolCalls).toBe(false)
    expect(probedCapabilities.reasoningRoundTrip).toBe('field')

    var probeResponses = [
      {
        choices: [{ message: { content: 'PROBE_TEXT' }, finish_reason: 'stop' }]
      },
      {
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'probe-call-1',
              type: 'function',
              function: {
                name: 'echo_probe',
                arguments: '{"probe":"ok"}'
              }
              }]
          },
          finish_reason: 'tool_calls'
        }]
      },
      {
        choices: [{ message: { content: 'PROBE_OK' }, finish_reason: 'stop' }]
      }
    ]
    var probeCalls = []
    var probeCache = createNarrativeCapabilityCache()
    var probeResult = await probeNarrativeProviderCapabilities({
      id: 'custom',
      baseUrl: 'https://provider.example/v1',
      apiKey: 'probe-secret',
      model: 'probe-model',
      format: 'openai'
    }, {
      cache: probeCache,
      timeoutMs: 1000,
      fetchImpl: async function (url, options) {
        probeCalls.push({ url, body: JSON.parse(options.body) })
        return new Response(JSON.stringify(probeResponses.shift()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })
    expect(probeCalls).toHaveLength(3)
    expect(probeCalls[0].url).toBe('https://provider.example/v1/chat/completions')
    expect(probeCalls[1].body.tools[0].function.name).toBe('echo_probe')
    expect(probeCalls[2].body.messages[2]).toMatchObject({
      role: 'tool',
      tool_call_id: 'probe-call-1',
      content: '{"probe":"ok"}'
    })
    expect(probeResult).toMatchObject({
      text: { ok: true, responseText: 'PROBE_TEXT' },
      tool: { ok: true, validCall: true },
      roundTrip: { ok: true, terminal: true },
      capabilities: {
        protocol: 'openai-chat',
        text: true,
        toolCalls: true,
        source: 'probe'
      }
    })

    var degradedProbeResponses = [
      { choices: [{ message: { content: 'PROBE_TEXT' }, finish_reason: 'stop' }] },
      { error: { message: 'unsupported parameter: parallel_tool_calls' } },
      {
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'probe-call-degraded',
              type: 'function',
              function: { name: 'echo_probe', arguments: '{"probe":"ok"}' }
            }]
          },
          finish_reason: 'tool_calls'
        }]
      },
      { choices: [{ message: { content: 'PROBE_OK' }, finish_reason: 'stop' }] }
    ]
    var degradedProbe = await probeNarrativeProviderCapabilities({
      id: 'custom',
      baseUrl: 'https://provider.example/v1',
      apiKey: 'probe-secret',
      model: 'probe-model',
      format: 'openai'
    }, {
      cache: createNarrativeCapabilityCache(),
      timeoutMs: 1000,
      fetchImpl: async function (_) {
        var next = degradedProbeResponses.shift()
        return new Response(JSON.stringify(next), {
          status: next.error ? 400 : 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })
    expect(degradedProbe).toMatchObject({
      tool: { validCall: true, retriedWithoutAdvanced: true },
      roundTrip: { terminal: true },
      capabilities: { toolCalls: true, parallelToolCalls: false, strictSchema: false }
    })

    var responsesRequest = buildOpenAIResponsesRequest({
      provider: { model: 'responses-model' },
      transcript: transcript.transcript,
      tools: narrativeToolCatalog,
      capabilities: { strictSchema: true, parallelToolCalls: true },
      options: { maxTokens: 700, temperature: 0.1 }
    })
    expect(responsesRequest).toMatchObject({
      model: 'responses-model',
      store: false,
      tool_choice: 'auto',
      parallel_tool_calls: true,
      max_output_tokens: 700
    })
    var serialResponsesRequest = buildOpenAIResponsesRequest({
      provider: { model: 'responses-model' },
      transcript: transcript.transcript,
      tools: narrativeToolCatalog,
      capabilities: { strictSchema: true, parallelToolCalls: false },
      options: {
        parallelToolCalls: false,
        toolChoice: { type: 'function', name: 'submit_narrative_beat_plan' }
      }
    })
    expect(serialResponsesRequest.parallel_tool_calls).toBe(false)
    expect(serialResponsesRequest.tool_choice).toEqual({
      type: 'function',
      name: 'submit_narrative_beat_plan'
    })
    expect(responsesRequest.instructions).toContain('只依据已确认资料写作')
    expect(responsesRequest.tools[0]).toMatchObject({
      type: 'function',
      name: 'world_lookup',
      strict: true
    })
    expect(responsesRequest.input).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'function_call',
        call_id: 'transcript-call-1'
      }),
      expect.objectContaining({
        type: 'function_call_output',
        call_id: 'transcript-call-1'
      })
    ]))
    var responsesNoneRequest = buildOpenAIResponsesRequest({
      provider: { model: 'responses-model' },
      transcript: transcript.transcript,
      tools: narrativeToolCatalog,
      options: { toolChoice: 'none' }
    })
    expect(responsesNoneRequest.tool_choice).toBe('none')
    var responsesRequiredRequest = buildOpenAIResponsesRequest({
      provider: { model: 'responses-model' },
      transcript: transcript.transcript,
      tools: narrativeToolCatalog,
      options: { toolChoice: 'required' }
    })
    expect(responsesRequiredRequest.tool_choice).toBe('required')
    expect(parseOpenAIResponsesToolResponse({
      id: 'resp-final',
      status: 'completed',
      output: [{
        type: 'function_call',
        call_id: 'responses-call-2',
        name: 'geo_lookup',
        arguments: '{"action":"current"}'
      }],
      usage: { input_tokens: 44, output_tokens: 12, total_tokens: 56 }
    }, { requestId: 'responses-1', provider: 'openai', model: 'responses-model' })).toMatchObject({
      kind: 'tool_calls',
      calls: [{ id: 'responses-call-2', name: 'geo_lookup' }],
      usage: { inputTokens: 44, outputTokens: 12, totalTokens: 56 }
    })
    expect(parseOpenAIResponsesToolResponse({
      id: 'resp-text',
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '已核对当前地点。' }] }]
    })).toMatchObject({ kind: 'final_ready', text: '已核对当前地点。' })
    expect(function () {
      parseOpenAIResponsesToolResponse({
        status: 'completed',
        output: [{
          type: 'function_call',
          call_id: 'responses-broken',
          name: 'geo_lookup',
          arguments: '{"action":'
        }]
      })
    }).toThrow(/非法工具调用/)

    var capturedProviderRequest = null
    var providerTurn = await runToolCallingProviderTurn(providerTurnRequest, {
      fetchImpl: async function (url, options) {
        capturedProviderRequest = {
          url,
          headers: options.headers,
          body: JSON.parse(options.body)
        }
        return new Response(JSON.stringify({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              tool_calls: [{
                id: 'upstream-call-2',
                type: 'function',
                function: {
                  name: 'history_lookup',
                  arguments: JSON.stringify({ action: 'search', query: '伪装信号' })
                }
              }]
            }
          }],
          usage: { prompt_tokens: 80, completion_tokens: 12 }
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })
    expect(capturedProviderRequest.url).toBe('https://api.example.com/v1/chat/completions')
    expect(capturedProviderRequest.headers.Authorization).toBe('Bearer secret-provider-key')
    expect(JSON.stringify(capturedProviderRequest.body)).not.toContain('secret-provider-key')
    expect(providerTurn).toMatchObject({
      kind: 'tool_calls',
      calls: [expect.objectContaining({ name: 'history_lookup' })]
    })
    await expect(runToolCallingProviderTurn(providerTurnRequest, {
      fetchImpl: async function () {
        return new Response('{}', { status: 429 })
      }
    })).rejects.toMatchObject({
      code: 'NARRATIVE_PROVIDER_UPSTREAM_FAILED',
      status: 429,
      retryable: true
    })
    var cancelledTurn = new AbortController()
    cancelledTurn.abort()
    await expect(runToolCallingProviderTurn(providerTurnRequest, {
      signal: cancelledTurn.signal,
      fetchImpl: async function () {
        throw new Error('aborted')
      }
    })).rejects.toMatchObject({
      code: 'NARRATIVE_PROVIDER_ABORTED',
      retryable: false
    })
    await expect(runToolCallingProviderTurn(providerTurnRequest, {
      fetchImpl: async function () {
        return new Response(JSON.stringify({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              tool_calls: [{
                id: 'broken-upstream',
                function: { name: 'world_lookup', arguments: '{"action":' }
              }]
            }
          }]
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
    })).rejects.toMatchObject({
      code: 'NARRATIVE_TOOL_ARGUMENTS_INVALID',
      retryable: false
    })

    var prunedToolEvidence = pruneNarrativeToolResults([
      worldLookup,
      { ...worldLookup, callId: 'same-evidence-later' },
      historyLookup
    ])
    expect(prunedToolEvidence).toMatchObject({
      retainedCount: 2,
      prunedCount: 1
    })
    expect(prunedToolEvidence.results[0].callId).toBe('same-evidence-later')
    var transcriptRequests = []
    var transcriptLoop = await runNarrativeAgentLoop({
      kernel: narrativeKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'single-transcript-loop',
      decisionRunner: async function (request) {
        transcriptRequests.push(request)
        // Q3：respond 计划先行 —— 第一步先提交 BeatPlan，再查资料，最后写正文。
        if (transcriptRequests.length === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家对信号时间线的询问',
                causalSteps: ['确认变轨依据', '调出原始波形'],
                revealOrChange: '玩家确认了变轨与回波的时间关系',
                endCondition: '时间线对不上的时段被指出'
              }
            }]
          }
        }
        if (transcriptRequests.length === 2) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'single-transcript-call',
              name: 'world_lookup',
              arguments: { action: 'search', query: '褚岩', limit: 1 }
            }],
            parts: [
              { type: 'reasoning', text: 'should-not-be-visible', opaque: { signature: 'opaque-r4' } },
              { type: 'tool-call', toolCallId: 'single-transcript-call', toolName: 'world_lookup', input: { action: 'search', query: '褚岩', limit: 1 } }
            ],
            usage: { inputTokens: 12, outputTokens: 4 }
          }
        }
        return {
          kind: 'final_ready',
          text: '核对资料后，站台上的铜鸟转向了门口。',
          calls: [],
          usage: { inputTokens: 18, outputTokens: 14 }
        }
      }
    })
    expect(transcriptRequests).toHaveLength(3)
    expect(transcriptRequests[1].messages[0].content)
      .toContain('不用列举数项后再用破折号短句揭晓')
    expect(transcriptRequests[1].messages.some(function (message) {
      return message.role === 'system'
        && message.content.includes('本场有效关系（只作行为依据，不照抄标签）')
    })).toBe(true)
    expect(transcriptRequests[0].requestId).toBe('single-transcript-loop')
    expect(transcriptRequests[1].requestId).toBe('single-transcript-loop')
    expect(transcriptRequests[0].tools.map(function (tool) { return tool.name })).toEqual([
      'submit_narrative_beat_plan'
    ])
    expect(transcriptRequests[0].options).toMatchObject({
      parallelToolCalls: false,
      toolChoice: { type: 'function', function: { name: 'submit_narrative_beat_plan' } }
    })
    expect(transcriptRequests[1].messages.some(function (message) {
      return message.role === 'system' && message.content.includes('本轮场景计划')
    })).toBe(true)
    expect(JSON.stringify(transcriptRequests[1])).not.toContain('submit_narrative_beat_plan')
    expect(transcriptRequests[1].tools.every(function (tool) {
      return tool.name !== 'submit_narrative_beat_plan'
    })).toBe(true)
    expect(transcriptRequests[2].messages.some(function (message) {
      return message.role === 'assistant' && message.toolCalls?.[0]?.id === 'single-transcript-call'
    })).toBe(true)
    expect(transcriptRequests[2].messages.some(function (message) {
      return message.role === 'tool' && message.toolCallId === 'single-transcript-call'
    })).toBe(true)
    expect(transcriptRequests[2].messages.find(function (message) {
      return message.role === 'assistant' && message.toolCalls?.[0]?.id === 'single-transcript-call'
    }).parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'reasoning', text: '', opaque: { signature: 'opaque-r4' } })
    ]))
    // 规划与正文使用独立 transcript；正文历史只保留只读资料工具调用。
    expect(JSON.stringify(transcriptRequests[2])).not.toContain('submit_narrative_beat_plan')
    expect(transcriptRequests[2].tools.every(function (tool) {
      return tool.name !== 'submit_narrative_beat_plan'
    })).toBe(true)
    // 真实客户端契约校验（历史 tool-call 只能调已声明工具）仍通过。
    var turnRequestShape = validateGenerationAgentTurnRequest({
      requestId: 'undeclared-tool-check',
      provider: providerTurnRequest.provider,
      messages: transcriptRequests[2].messages,
      tools: transcriptRequests[2].tools,
      options: providerTurnRequest.options
    })
    expect(turnRequestShape.valid).toBe(true)
    expect(transcriptLoop).toMatchObject({
      finalText: '核对资料后，站台上的铜鸟转向了门口。',
      trace: {
        status: 'ready',
        terminalMode: 'direct-text',
        steps: 3
      }
    })
    expect(transcriptLoop.trace.planRevision).toMatch(/^bp_/)
    expect(transcriptLoop.totalCalls).toBe(2)
    expect(transcriptLoop.toolRounds).toBe(2)
    // Phase 7：规划响应无 usage 时也必须保守估算，不能继续把累计量记成只有正文两次调用的 48。
    expect(transcriptLoop.usage.inputTokens).toBeGreaterThan(30)
    expect(transcriptLoop.usage.outputTokens).toBeGreaterThanOrEqual(18)
    expect(transcriptLoop.usage.totalTokens).toBe(
      transcriptLoop.usage.inputTokens + transcriptLoop.usage.outputTokens
    )
    expect(transcriptLoop.trace.tokenBudget.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: 'plan', source: 'estimated' }),
      expect.objectContaining({ phase: 'write', source: 'provider' })
    ]))
    expect(JSON.stringify(transcriptLoop.baseMessages)).not.toContain('submit_narrative_beat_plan')
    expect(transcriptLoop.transcript.messages.some(function (message) {
      return message.parts.some((part) => part.type === 'tool-result' && part.toolCallId === 'single-transcript-call')
    })).toBe(true)

    // P0/P1：分阶段可观察性 —— 计划不占资料轮次；plan/evidence/write 分别计数。
    expect(transcriptLoop.trace.phases).toMatchObject({
      plan: { rounds: 1 },
      evidence: { rounds: 1 },
      write: { rounds: 1 }
    })
    expect(transcriptLoop.trace.evidenceRounds).toBe(1)
    expect(transcriptLoop.trace.evidenceExhausted).toBe(false)
    expect(transcriptLoop.trace.stepTimeouts).toEqual({})

    var optionalGroundingKernel = {
      ...narrativeKernel,
      blocks: narrativeKernel.blocks.map(function (block) {
        return block.kind === 'turn'
          ? { ...block, content: { ...block.content, input: '继续' } }
          : block
      })
    }
    expect(deriveNarrativeGroundingPolicy({ kernel: narrativeKernel }).level).toBe('optional')
    expect(deriveNarrativeGroundingPolicy({ kernel: optionalGroundingKernel }).level).toBe('optional')
    expect(hasNarrativeGroundingEvidence([worldLookup])).toBe(true)
    expect(hasNarrativeGroundingEvidence([{ ok: false, items: [] }])).toBe(false)

    async function capturePlanningOptions(provider, requestId) {
      var requests = []
      await runNarrativeAgentLoop({
        kernel: optionalGroundingKernel,
        registry: narrativeRegistry,
        settings: provider,
        requestId,
        decisionRunner: async function (request) {
          requests.push(request)
          return requests.length === 1
            ? {
                kind: 'tool_calls',
                calls: [{
                  id: `${requestId}-plan`,
                  name: 'submit_narrative_beat_plan',
                  arguments: {
                    responseObligation: '承接当前场景',
                    causalSteps: ['人物确认现状'],
                    revealOrChange: '确认产生新行动依据',
                    endCondition: '人物把记录放到桌上'
                  }
                }]
              }
            : { kind: 'final_ready', text: '记录落在桌面。', calls: [] }
        }
      })
      return requests[0].options
    }
    var responsesPlanningOptions = await capturePlanningOptions({
      ...providerTurnRequest.provider,
      format: 'responses'
    }, 'responses-planning-choice')
    expect(responsesPlanningOptions.toolChoice).toEqual({
      type: 'function',
      name: 'submit_narrative_beat_plan'
    })
    var anthropicPlanningOptions = await capturePlanningOptions({
      ...providerTurnRequest.provider,
      id: 'MiniMax',
      format: 'anthropic'
    }, 'anthropic-planning-choice')
    expect(anthropicPlanningOptions.toolChoice).toEqual({
      type: 'tool',
      name: 'submit_narrative_beat_plan'
    })

    var repairRequests = []
    var repairedNarrativeRun = await runNarrativeAgentLoop({
      kernel: optionalGroundingKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-r5-repair',
      decisionRunner: async function (request) {
        repairRequests.push(request)
        // Q3：respond 先规划，再触发一次坏的资料调用（验证 repair），最后写正文。
        if (repairRequests.length === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['核对', '确认'],
                revealOrChange: '确认变化',
                endCondition: '核对完成'
              }
            }]
          }
        }
        if (repairRequests.length === 2) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'bad-call',
              name: 'world_lookup',
              arguments: { action: 'get', limit: 1 }
            }]
          }
        }
        return { kind: 'final_ready', text: '修复后的正文。', calls: [] }
      }
    })
    expect(repairRequests).toHaveLength(3)
    expect(repairRequests[2].messages.some(function (message) {
      return message.role === 'user' && message.content.includes('上一轮资料调度未通过校验')
    })).toBe(true)
    expect(repairedNarrativeRun).toMatchObject({
      finalText: '修复后的正文。',
      trace: { repairCount: 1 }
    })

    // 规划修复与正文工具修复各有独立一次预算；正文越权调用规划工具在执行前拒绝。
    var beatPlanRepairRequests = []
    var beatPlanRepairedRun = await runNarrativeAgentLoop({
      kernel: optionalGroundingKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-beat-plan-repair',
      decisionRunner: async function (request) {
        beatPlanRepairRequests.push(request)
        if (beatPlanRepairRequests.length === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'bad-beat-plan',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['核对'],
                revealOrChange: '确认变化'
              }
            }]
          }
        }
        if (beatPlanRepairRequests.length === 2) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'good-beat-plan',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['核对', '确认'],
                revealOrChange: '确认变化',
                endCondition: '核对完成'
              }
            }]
          }
        }
        if (beatPlanRepairRequests.length === 3) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'prose-beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '不应执行',
                causalSteps: ['不应进入正文 transcript'],
                revealOrChange: '不应写入',
                endCondition: '人物把记录放下'
              }
            }]
          }
        }
        return { kind: 'final_ready', text: '修复计划后的正文。', calls: [] }
      }
    })
    expect(beatPlanRepairRequests).toHaveLength(4)
    expect(beatPlanRepairRequests[1].messages.some(function (message) {
      return message.role === 'user' && message.content.includes('上一轮场景方案未通过校验（NARRATIVE_BEAT_PLAN_END_REQUIRED）')
    })).toBe(true)
    expect(JSON.stringify(beatPlanRepairRequests[2])).not.toContain('submit_narrative_beat_plan')
    expect(beatPlanRepairRequests[3].messages.some(function (message) {
      return message.role === 'user' && message.content.includes('NARRATIVE_TOOL_NOT_DECLARED')
    })).toBe(true)
    expect(JSON.stringify(beatPlanRepairRequests[3])).not.toContain('prose-beat-plan-call')
    expect(beatPlanRepairedRun).toMatchObject({
      finalText: '修复计划后的正文。',
      totalCalls: 1,
      trace: { repairCount: 2 }
    })

    var groundingGateCalls = 0
    await expect(runNarrativeAgentLoop({
      kernel: narrativeKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-r5-grounding-no-veto',
      decisionRunner: async function () {
        groundingGateCalls += 1
        return groundingGateCalls === 1
          ? {
              kind: 'tool_calls',
              calls: [{
                id: 'grounding-gate-plan',
                name: 'submit_narrative_beat_plan',
                arguments: {
                  responseObligation: '回应玩家',
                  causalSteps: ['核对资料'],
                  revealOrChange: '给出判断',
                  endCondition: '判断被说出口'
                }
              }]
            }
          : { kind: 'final_ready', text: '没有核对资料的正文', calls: [] }
      }
    })).resolves.toMatchObject({ finalText: '没有核对资料的正文', trace: { groundingPolicy: { required: false } } })

    var doomLoopCalls = 0
    const repeatedLookupRun = await runNarrativeAgentLoop({
      kernel: optionalGroundingKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-r5-doom-loop',
      decisionRunner: async function () {
        doomLoopCalls += 1
        if (doomLoopCalls === 1) {
          return {
            kind: 'tool_calls',
            calls: [{ id: 'doom-plan', name: 'submit_narrative_beat_plan', arguments: validBeatPlan }]
          }
        }
        if (doomLoopCalls === 7) return { kind: 'final_ready', text: '核对完资料后继续前进。', calls: [] }
        return {
          kind: 'tool_calls',
          calls: ['a', 'b', 'c'].map(function (suffix) {
            return {
              id: `doom-${doomLoopCalls}-${suffix}`,
              name: 'world_lookup',
              arguments: { action: 'search', query: '褚岩', limit: 1 }
            }
          })
        }
      }
    })
    expect(doomLoopCalls).toBe(7)
    expect(repeatedLookupRun.finalText).toBe('核对完资料后继续前进。')

    var fallbackStreamCalls = 0
    await expect(runNarrativeAgentGeneration({
      kernel: narrativeKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-tool-fallback',
      decisionRunner: async function () {
        throw Object.assign(new Error('上游没有返回工具调用或最终文本'), {
          code: 'NARRATIVE_PROVIDER_EMPTY_RESPONSE'
        })
      },
      streamRunner: async function (request) {
        fallbackStreamCalls += 1
        request.callbacks.onComplete?.({ content: '不应触发第二套正文请求' })
      }
    })).rejects.toMatchObject({ code: 'NARRATIVE_PROVIDER_EMPTY_RESPONSE' })
    expect(fallbackStreamCalls).toBe(0)

    await expect(runNarrativeAgentGeneration({
      kernel: narrativeKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-tool-timeout-fallback',
      decisionRunner: async function () {
        throw Object.assign(new Error('叙事资料查询超时'), {
          code: 'NARRATIVE_AGENT_DECISION_TIMEOUT'
        })
      },
      streamRunner: async function (request) {
        fallbackStreamCalls += 1
        request.callbacks.onComplete?.({ content: '超时后的普通叙事正文' })
      }
    })).rejects.toMatchObject({ code: 'NARRATIVE_AGENT_DECISION_TIMEOUT' })
    expect(fallbackStreamCalls).toBe(0)

    var bypassedDecisionCalls = 0
    var bypassedRun = await runNarrativeAgentGeneration({
      kernel: {
        ...narrativeKernel,
        blocks: narrativeKernel.blocks.map(function (block) {
          return block.kind === 'turn'
            ? { ...block, content: { ...block.content, input: '继续' } }
            : block
        })
      },
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-continue-bypass',
      decisionRunner: async function () {
        bypassedDecisionCalls += 1
        // Q3：respond 先提交计划，再直接写正文。
        if (bypassedDecisionCalls === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['承接', '推进'],
                revealOrChange: '推进完成',
                endCondition: '承接到位'
              }
            }]
          }
        }
        return { kind: 'final_ready', text: '承接后的正文。', calls: [] }
      },
      streamRunner: async function (request) {
        request.callbacks.onComplete?.({ content: '承接后的正文。' })
      }
    })
    expect(bypassedDecisionCalls).toBe(2)
    expect(bypassedRun).toMatchObject({
      finalText: '承接后的正文。',
      trace: { status: 'ready', terminalMode: 'direct-text' }
    })

    // Length stops resume the same chapter even across multiple responses.
    var completionCalls = 0
    var completedRun = await runNarrativeAgentGeneration({
      kernel: {
        ...narrativeKernel,
        blocks: narrativeKernel.blocks.map(function (block) {
          return block.kind === 'turn'
            ? { ...block, content: { ...block.content, input: '继续' } }
            : block
        })
      },
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-bounded-completion',
      decisionRunner: async function () {
        completionCalls += 1
        if (completionCalls === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['承接', '发展'],
                revealOrChange: '发展完成',
                endCondition: '动作链完成'
              }
            }]
          }
        }
        if (completionCalls === 2) {
          return { kind: 'final_ready', text: '雨水沿着舷窗滑落，', finishReason: 'length', calls: [] }
        }
        if (completionCalls === 3) return { kind: 'final_ready', text: '打湿了甲板上的', finishReason: 'max_tokens', calls: [] }
        return { kind: 'final_ready', text: '缆绳。', finishReason: 'stop', calls: [] }
      }
    })
    expect(completionCalls).toBe(4)
    expect(completedRun.finalText).toBe('雨水沿着舷窗滑落，打湿了甲板上的缆绳。')
    expect(completedRun.trace.boundedCompletion).toBe(true)
    expect(completedRun.trace.incomplete).toBe(false)
    expect(completedRun.trace.completionRounds).toBe(2)
    expect(completedRun.trace.finishReason).toBe('stop')

    // A draft becomes visible before the provider finishes; only the final
    // result is delivered through the existing adoption callback.
    const draftUpdates = []
    const finalChunks = []
    let releaseProse
    const prosePending = new Promise(resolve => { releaseProse = resolve })
    const liveRun = runNarrativeAgentGeneration({
      kernel: { ...narrativeKernel, surface: 'authoring' }, registry: narrativeRegistry,
      intent: 'extend', criticSampleRate: 0,
      callbacks: { onDraftUpdate: update => draftUpdates.push(update), onChunk: chunk => finalChunks.push(chunk.content) },
      decisionRunner: async request => {
        request.onEvent?.({ type: 'text.delta', content: '他打开门。' })
        await prosePending
        request.onEvent?.({ type: 'text.delta', content: '\n\n屋里的人回过头。' })
        return { kind: 'final_ready', text: '他打开门。\n\n屋里的人回过头。', calls: [], finishReason: 'stop' }
      }
    })
    await vi.waitFor(() => expect(draftUpdates.some(update => update.text === '他打开门。')).toBe(true))
    expect(finalChunks).toEqual([])
    releaseProse()
    expect((await liveRun).finalText).toBe('他打开门。\n\n屋里的人回过头。')
    expect(finalChunks).toEqual(['他打开门。\n\n屋里的人回过头。'])
    expect(draftUpdates.at(-1).text).toBe(finalChunks[0])

    const toolStartUpdates = []
    const toolStartAbort = new AbortController()
    await expect(runNarrativeAgentLoop({
      kernel: { ...narrativeKernel, surface: 'authoring' }, registry: narrativeRegistry,
      intent: 'extend', signal: toolStartAbort.signal,
      onDraftUpdate: update => toolStartUpdates.push(update.text),
      decisionRunner: async request => {
        request.onEvent?.({ type: 'text.delta', content: '我先查一下资料。' })
        request.onEvent?.({ type: 'tool.input.delta', callId: 'lookup-start', toolName: 'world_lookup', input: {} })
        const error = Object.assign(new Error('author cancelled'), { code: 'NARRATIVE_AGENT_ABORTED', generatedText: '我先查一下资料。' })
        toolStartAbort.abort(error)
        throw error
      }
    })).rejects.toMatchObject({ code: 'NARRATIVE_AGENT_ABORTED', generatedText: '' })
    expect(toolStartUpdates).toContain('我先查一下资料。')
    expect(toolStartUpdates.at(-1)).toBe('')

    const longSegments = [...Array.from({ length: 18 }, (_, i) => `第${i + 1}节。` + '他把两份底本逐字核对。'.repeat(800)), '他翻开最后一本，找到缺失的字。']
    let longStep = 0
    const longChapter = await runNarrativeAgentLoop({
      kernel: { ...narrativeKernel, blocks: narrativeKernel.blocks.map(block => block.kind === 'turn' ? { ...block, content: { input: '继续' } } : block) }, registry: narrativeRegistry, intent: 'extend',
      decisionRunner: async () => ({ kind: 'final_ready', calls: [], text: longSegments[longStep],
        finishReason: ++longStep < longSegments.length ? 'length' : 'stop' })
    })
    expect(longChapter.finalText).toBe(longSegments.join(''))
    expect(longChapter.trace.completionRounds).toBe(18)
    expect(longChapter.transcript.messages.length).toBeGreaterThan(32)

    const interruptedCompletion = new AbortController()
    let partialCalls = 0
    await expect(runNarrativeAgentLoop({
      kernel: { ...narrativeKernel, blocks: narrativeKernel.blocks.map(block => block.kind === 'turn' ? { ...block, content: { input: '继续' } } : block) }, registry: narrativeRegistry, intent: 'extend', signal: interruptedCompletion.signal,
      decisionRunner: async request => {
        if (++partialCalls === 1) return { kind: 'final_ready', text: '已写出的第一节。', finishReason: 'length', calls: [] }
        request.onEvent?.({ type: 'text.delta', content: '下一节尚未写完' })
        const error = Object.assign(new Error('author cancelled'), { code: 'NARRATIVE_AGENT_ABORTED' })
        interruptedCompletion.abort(error)
        throw error
      }
    })).rejects.toMatchObject({ code: 'NARRATIVE_AGENT_ABORTED', generatedText: '已写出的第一节。下一节尚未写完' })

    // P6：补全保守 —— 自然落点且 ≥70% 目标下限（651/900 字）不再补全；
    // targetChars 由应用写入（respond standard = 950），模型自报值（50）无效。
    var conservativeCalls = 0
    var conservativeRun = await runNarrativeAgentLoop({
      kernel: narrativeKernel,
      registry: narrativeRegistry,
      settings: { ...providerTurnRequest.provider, expansion: 'standard' },
      requestId: 'narrative-conservative-completion',
      intent: 'respond',
      decisionRunner: async function () {
        conservativeCalls += 1
        if (conservativeCalls === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'beat-plan-call',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['承接', '发展'],
                revealOrChange: '发展完成',
                endCondition: '动作链完成',
                characterMoves: [{ character: '陆晨曦', action: '翻阅日志', result: '翻出铜扣' }],
                targetChars: 50
              }
            }]
          }
        }
        if (conservativeCalls === 2) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'conservative-call',
              name: 'world_lookup',
              arguments: { action: 'search', query: '褚岩', limit: 1 }
            }]
          }
        }
        return { kind: 'final_ready', text: `${'雨'.repeat(650)}。`, calls: [] }
      }
    })
    expect(conservativeCalls).toBe(3)
    expect(conservativeRun.trace.boundedCompletion).toBe(false)
    expect(conservativeRun.trace.targetChars).toBe(950)

    // 连续查阅资料仍可继续使用工具，由模型正常完成正文。
    var budgetCalls = 0
    var budgetExhaustedRun = await runNarrativeAgentLoop({
      kernel: optionalGroundingKernel,
      registry: narrativeRegistry,
      settings: providerTurnRequest.provider,
      requestId: 'narrative-evidence-budget',
      decisionRunner: async function (request) {
        budgetCalls += 1
        if (budgetCalls === 1) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'budget-beat-plan',
              name: 'submit_narrative_beat_plan',
              arguments: {
                responseObligation: '回应玩家',
                causalSteps: ['核对', '确认'],
                revealOrChange: '确认变化',
                endCondition: '核对完成'
              }
            }]
          }
        }
        if (budgetCalls === 2 || budgetCalls === 3 || budgetCalls === 4) {
          return {
            kind: 'tool_calls',
            calls: [{
              id: 'budget-lookup-' + budgetCalls,
              name: 'world_lookup',
              arguments: { action: 'search', query: '褚岩', limit: 1 }
            }]
          }
        }
        if (budgetCalls === 5) {
          expect(request.options.toolChoice).toBe('auto')
          expect(request.tools.some(tool => tool.function?.name === 'world_lookup' || tool.name === 'world_lookup')).toBe(true)
          return { kind: 'final_ready', text: '查阅资料后完成的正文。', calls: [] }
        }
        throw new Error('unexpected extra step')
      }
    })
    expect(budgetCalls).toBe(5)
    expect(budgetExhaustedRun.trace.evidenceExhausted).toBe(false)
    expect(budgetExhaustedRun.trace.evidenceRounds).toBe(3)
    expect(budgetExhaustedRun.finalText).toBe('查阅资料后完成的正文。')

    // P1：geo 不再无条件暴露 —— 无地点且无路线询问时不启用 geo_lookup。
    expect(resolveNarrativeActiveToolNames('继续前进')).not.toContain('geo_lookup')
    expect(resolveNarrativeActiveToolNames('继续前进', { hasPlace: true })).toContain('geo_lookup')
    expect(resolveNarrativeActiveToolNames('山口的路怎么走')).toContain('geo_lookup')

    // Q1：叙事展开度映射 —— compact/standard/expanded 缩放 intent 字符区间与 token 预算。
    var standardRespond = intentCharRange('respond', {})
    var compactRespond = intentCharRange('respond', { expansion: 'compact' })
    var expandedRespond = intentCharRange('respond', { expansion: 'expanded' })
    expect(standardRespond.min).toBe(600)
    expect(standardRespond.max).toBe(950)
    expect(compactRespond.min).toBe(Math.round(600 * 0.65))
    expect(expandedRespond.max).toBe(Math.round(950 * 1.35))
    expect(narrativeExpansionFactor('expanded')).toBe(1.35)
    expect(narrativeExpansionFactor('unknown')).toBe(1)

    // Q3：BeatPlan schema 校验 —— 拒绝空 responseObligation / 缺 endCondition；causalSteps 可空。
    expect(validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: ['确认依据', '调出波形'],
      revealOrChange: '关系确认',
      endCondition: '核对完成'
    }).valid).toBe(true)
    expect(validateNarrativeBeatPlanInput({
      causalSteps: ['a', 'b'],
      revealOrChange: 'c',
      endCondition: 'd'
    }).valid).toBe(false)
    // P6/P3：causalSteps 容错 —— 顿号分隔字符串归一化为数组；空数组无因果内容则拒绝。
    expect(validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: [],
      revealOrChange: 'c',
      endCondition: 'd'
    }).valid).toBe(false)
    // P3：最小因果语义 —— 无因果步骤但有带 action+result 的角色动作仍合法。
    var moveOnlyPlan = validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: [],
      revealOrChange: 'c',
      endCondition: 'd',
      characterMoves: [{ character: '陆晨曦', action: '翻阅日志', result: '翻出铜扣' }]
    })
    expect(moveOnlyPlan.valid).toBe(true)
    var sloppyPlan = validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: '核对、确认',
      revealOrChange: 'c',
      endCondition: 'd',
      characterMoves: { character: '陆晨曦', action: '翻阅日志' }
    })
    expect(sloppyPlan.valid).toBe(true)
    expect(sloppyPlan.plan.causalSteps).toEqual(['核对', '确认'])
    expect(sloppyPlan.plan.characterMoves).toHaveLength(1)
    // P6：result 可选 —— 缺 result 的动作仍通过（真实模型常省略），带 result 的保留。
    expect(validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: ['a', 'b'],
      revealOrChange: 'c',
      endCondition: 'd',
      characterMoves: [{ character: '陆晨曦', action: '翻阅日志' }]
    }).valid).toBe(true)
    var withResultPlan = validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: ['a', 'b'],
      revealOrChange: 'c',
      endCondition: 'd',
      characterMoves: [{ character: '陆晨曦', action: '翻阅日志', result: '翻出铜扣' }]
    })
    expect(withResultPlan.valid).toBe(true)
    expect(withResultPlan.plan.characterMoves[0].result).toBe('翻出铜扣')
    expect(validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: ['确认印泥来源'],
      revealOrChange: '伪造来源被确认',
      endCondition: '故事在这里自然停下，等待玩家下一步行动'
    })).toMatchObject({
      valid: false,
      error: { code: 'NARRATIVE_BEAT_PLAN_END_META' }
    })
    expect(validateNarrativeBeatPlanInput({
      responseObligation: '回应玩家',
      causalSteps: ['确认印泥来源'],
      revealOrChange: '伪造来源被确认',
      endCondition: '莉娜把伪造印章放到艾德加面前'
    }).valid).toBe(true)

    var canvasContext = buildCanvasAgentContext({
      selectedCard: { id: 'selected', content: 'SELECTED NODE' },
      cards: [
        { id: 'selected', content: 'SELECTED NODE' },
        { id: 'neighbor', content: 'DIRECT NEIGHBOR' },
        { id: 'hidden', content: 'NON NEIGHBOR SECRET' }
      ],
      edges: [{ sourceId: 'selected', targetId: 'neighbor', type: 'continuation' }],
      viewport: { width: 800, height: 600 }
    })
    expect(canvasContext.cards.map(function (card) { return card.id })).toEqual(['selected', 'neighbor'])
    expect(JSON.stringify(canvasContext.context)).not.toContain('NON NEIGHBOR SECRET')
    var canvasCards = [
      { id: 'selected', content: 'SELECTED NODE', x: 100, y: 100 },
      { id: 'neighbor', content: 'DIRECT NEIGHBOR', x: 360, y: 100 },
      { id: 'hidden', content: 'NON NEIGHBOR SECRET', x: 900, y: 900 }
    ]
    var canvasEdges = [{
      id: 'edge-1',
      sourceId: 'selected',
      targetId: 'neighbor',
      type: 'continuation',
      label: 'preserve metadata'
    }]
    var canvasTransaction = prepareCanvasAgentTransaction([
      {
        type: 'canvas-layout',
        payload: { moves: [{ cardId: 'selected', x: 140, y: 180 }] }
      },
      {
        type: 'canvas-transition',
        payload: {
          changes: [{
            operation: 'upsert',
            sourceId: 'selected',
            targetId: 'neighbor',
            edgeType: 'match_cut'
          }]
        }
      }
    ], canvasCards, canvasEdges, {
      allowedCardIds: ['selected', 'neighbor'],
      selectedCardId: 'selected',
      now: 100
    })
    expect(canvasTransaction).toMatchObject({
      ok: true,
      cards: [
        { id: 'selected', x: 140, y: 180 },
        { id: 'neighbor', x: 360, y: 100 },
        { id: 'hidden', x: 900, y: 900 }
      ],
      edges: [{
        id: 'edge-1',
        sourceId: 'selected',
        targetId: 'neighbor',
        type: 'match_cut',
        label: 'preserve metadata'
      }]
    })
    expect(canvasTransaction.receipt.beforeEdgesData[0].label).toBe('preserve metadata')
    expect(canUndoCanvasAgentTransaction(
      canvasTransaction.cards,
      canvasTransaction.edges,
      canvasTransaction.receipt
    )).toBe(true)
    expect(restoreCanvasAgentTransaction(canvasTransaction.cards, canvasTransaction.receipt)[0]).toMatchObject({
      id: 'selected',
      x: 100,
      y: 100
    })
    expect(prepareCanvasAgentTransaction([{
      type: 'canvas-relations',
      payload: {
        changes: [{
          operation: 'upsert',
          sourceId: 'selected',
          targetId: 'hidden',
          edgeType: 'parallel'
        }]
      }
    }], canvasCards, canvasEdges, {
      allowedCardIds: ['selected', 'neighbor'],
      now: 100
    })).toMatchObject({ ok: false, reason: 'invalid-edge-change' })
    var canvasResponse = createAdvisorTaskResponse({
      taskType: 'canvas.organize',
      advice: JSON.stringify({
        summary: '收紧局部布局',
        actions: [{
          type: 'canvas-layout',
          payload: { moves: [{ cardId: 'selected', x: 140, y: 180 }] }
        }]
      }),
      target: { type: 'canvas-selection', id: 'selected', revision: 'rev-canvas' }
    })
    expect(adaptLegacyResultToAgentResult(canvasResponse.result, 'canvas.organize').actions[0]).toMatchObject({
      type: 'canvas-layout',
      payload: { moves: [{ cardId: 'selected', x: 140, y: 180 }] }
    })
    expect(buildAdvisorUserMessage(
      canvasContext.context,
      '整理',
      { taskType: 'canvas.organize' }
    )).toContain('canvas-layout')

    var experienceContext = buildExperienceAgentContext({
      taskType: 'experience.next-actions',
      projectId: 'world-1',
      sessionId: 'session-1',
      worldbook: {
        id: 'world-1',
        geoHistory: {
          nodes: [{
            id: 'history-gray-wall',
            summary: '旧税所封存过一册去向不明的账簿。',
            placeRef: { placeId: 'place:gray-wall', name: '灰墙旧税所' },
            participants: ['林舟'],
            unresolvedHooks: ['账簿去向']
          }, {
            id: 'history-remote',
            summary: '远方王城正在举行与当前现场无关的庆典。',
            placeRef: { placeId: 'place:remote', name: '远方王城' }
          }]
        }
      },
      messages: [
        { id: 'msg-1', role: 'user', content: '我检查柜台后的暗格。' },
        { id: 'msg-2', role: 'assistant', content: '暗格里留着潮湿的账页。' }
      ],
      runtimeState: {
        worldMapState: { placeId: 'place:gray-wall', currentScene: '灰墙旧税所' },
        writingTime: { eraId: 'harbor-era', year: 42 },
        placeStates: {
          'place:gray-wall': { status: '封锁', controllerId: 'faction:tide', danger: 64 }
        },
        characterStates: {
          'char-lin': { status: '警觉', alive: true, placeId: 'place:gray-wall', goal: '找到账簿' }
        },
        encounteredCharacters: [{ id: 'char-lin', name: '林舟', status: '警觉' }],
        goals: [{ title: '查清账簿去向', status: 'active' }],
        emergenceCandidates: [{
          id: 'candidate-ledger',
          title: '账页异动',
          summary: '账页上的盐渍与林舟此前提到的港区仓单一致。',
          placeId: 'place:gray-wall'
        }],
        runtimeEvents: [{
          id: 'evt-ledger-state',
          type: 'state_delta',
          ts: 1,
          payload: {
            kind: 'ledger-discovered',
            placeId: 'place:gray-wall',
            after: {
              placeStates: {
                'place:gray-wall': { status: '封锁', controllerId: 'faction:tide', danger: 64 }
              }
            }
          }
        }]
      },
      memoryRecall: {
        content: '林舟不信任潮盐行会。',
        included: [{ id: 'memory-lin' }]
      }
    })
    expect(experienceContext.envelope.blocks.map(function (block) { return block.kind })).toEqual(
      expect.arrayContaining(['scene', 'location', 'history', 'continuity', 'character', 'memory', 'references'])
    )
    expect(JSON.stringify(experienceContext.envelope.blocks.find(function (block) {
      return block.kind === 'continuity'
    }))).toContain('faction:tide')
    expect(experienceContext.target.allowedEvidenceRefs).toContain('runtime-event:evt-ledger-state')
    expect(experienceContext.contextSummary).toMatchObject({
      causalityConflictCount: 0,
      staleEventCount: 0
    })
    expect(JSON.stringify(experienceContext.envelope)).not.toContain('远方王城正在举行')
    expect(experienceContext.target.allowedCandidateIds).toEqual(['candidate-ledger'])
    var experienceResult = validateExperienceAgentResult({
      actions: [{
        type: 'runtime-candidate',
        payload: {
          kind: 'next-actions',
          options: [
            {
              id: 'inspect-ledger',
              label: '比对账页与仓单',
              intent: '确认盐渍来源',
              risk: '可能惊动附近守卫',
              evidenceRefs: ['history:history-gray-wall']
            },
            {
              id: 'ask-lin',
              label: '询问林舟旧税所往事',
              intent: '补齐账簿历史',
              risk: '关系可能变得紧张',
              evidenceRefs: ['character:char-lin']
            }
          ]
        }
      }]
    }, {
      taskType: 'experience.next-actions',
      allowedCandidateIds: experienceContext.target.allowedCandidateIds,
      allowedEvidenceRefs: experienceContext.target.allowedEvidenceRefs
    })
    expect(experienceResult).toMatchObject({
      valid: true,
      result: { actions: [{ payload: { kind: 'next-actions', options: [{ id: 'inspect-ledger' }, { id: 'ask-lin' }] } }] }
    })
    expect(validateExperienceAgentResult({
      actions: [{
        type: 'runtime-candidate',
        payload: {
          kind: 'emergence-review',
          candidateId: 'invented-messenger',
          reason: '神秘使者突然出现并推动故事。'
        }
      }]
    }, {
      taskType: 'experience.emergence',
      allowedCandidateIds: ['candidate-ledger'],
      allowedEvidenceRefs: experienceContext.target.allowedEvidenceRefs
    })).toMatchObject({ valid: false, reason: 'invalid-emergence-payload' })
    expect(buildAdvisorUserMessage(
      experienceContext.envelope,
      '生成下一步',
      { taskType: 'experience.next-actions', target: experienceContext.envelope.target }
    )).toContain('"kind": "next-actions"')

    var storyboardShots = [
      {
        shotId: 'shot-1',
        sequence: 1,
        sourceText: '林舟推开旧税所的门。',
        visual: '冷光从门缝切入。',
        shotType: 'wide',
        shotSize: 'wide',
        cameraMovement: 'fixed',
        camera: 'fixed',
        transition: 'cut',
        duration: 4
      },
      {
        shotId: 'shot-2',
        sequence: 2,
        sourceText: '他在柜台后发现潮湿账页。',
        visual: '账页特写，盐渍反光。',
        shotType: 'close_up',
        shotSize: 'close_up',
        cameraMovement: 'push',
        camera: 'push',
        transition: 'cut',
        duration: 3
      },
      {
        shotId: 'shot-3',
        sequence: 3,
        sourceText: '林舟回头看向门外。',
        visual: '保持门口冷光方向。',
        shotType: 'medium',
        shotSize: 'medium',
        cameraMovement: 'fixed',
        camera: 'fixed',
        transition: 'cut',
        duration: 4
      },
      {
        shotId: 'shot-hidden',
        sequence: 4,
        sourceText: '不应进入局部上下文的远端镜头。',
        visual: '远端场景。',
        shotType: 'wide',
        shotSize: 'wide',
        cameraMovement: 'fixed',
        camera: 'fixed',
        transition: 'cut',
        duration: 4
      }
    ]
    var storyboardContext = buildStoryboardAgentContext({
      taskType: 'storyboard.review',
      shots: storyboardShots,
      shotIndex: 1,
      documentId: 'storyboard-doc-1',
      versionId: 'storyboard-version-1',
      sourceRefs: [
        { refType: 'history-node', refId: 'history-clocktower', projectId: 'world-1' },
        { refType: 'map-site', refId: 'place:clocktower', projectId: 'world-1' }
      ]
    })
    expect(JSON.stringify(storyboardContext.envelope)).toContain('shot-1')
    expect(JSON.stringify(storyboardContext.envelope)).toContain('shot-2')
    expect(JSON.stringify(storyboardContext.envelope)).toContain('shot-3')
    expect(JSON.stringify(storyboardContext.envelope)).not.toContain('shot-hidden')
    expect(storyboardContext.target.allowedEvidenceRefs).toEqual(expect.arrayContaining([
      'history-node:history-clocktower',
      'map-site:place:clocktower'
    ]))
    var storyboardValidation = validateStoryboardAgentResult({
      actions: [{
        type: 'storyboard-shot-patch',
        payload: {
          shotId: 'shot-2',
          changes: { duration: 5, transition: 'dissolve', visual: '账页特写，冷光方向与前镜一致。' },
          reason: '保持光线和节奏连续',
          evidenceRefs: ['storyboard-shot:shot-1', 'storyboard-shot:shot-2']
        }
      }]
    }, {
      taskType: 'storyboard.review',
      target: storyboardContext.target
    })
    expect(storyboardValidation.valid).toBe(true)
    var storyboardTransaction = applyStoryboardShotPatch(
      storyboardShots,
      storyboardValidation.result.actions[0],
      'shot-2'
    )
    expect(storyboardTransaction.ok).toBe(true)
    expect(storyboardTransaction.shots[1]).toMatchObject({
      shotId: 'shot-2',
      duration: 5,
      transition: 'dissolve',
      visual: '账页特写，冷光方向与前镜一致。'
    })
    expect(canUndoStoryboardShotPatch(storyboardTransaction.shots, storyboardTransaction.receipt)).toBe(true)
    expect(undoStoryboardShotPatch(storyboardTransaction.shots, storyboardTransaction.receipt)[1]).toMatchObject({
      shotId: 'shot-2',
      duration: 3,
      transition: 'cut'
    })
    expect(validateStoryboardAgentResult({
      actions: [{
        type: 'storyboard-shot-patch',
        payload: { shotId: 'shot-hidden', changes: { duration: 5 } }
      }]
    }, {
      taskType: 'storyboard.review',
      target: storyboardContext.target
    })).toMatchObject({ valid: false, reason: 'invalid-storyboard-patch' })
    var generationContext = buildStoryboardAgentContext({
      taskType: 'storyboard.video.prompt',
      shots: storyboardShots,
      shotIndex: 1,
      documentId: 'storyboard-doc-1',
      versionId: 'storyboard-version-1'
    })
    expect(validateStoryboardAgentResult({
      actions: [{
        type: 'generation-request',
        payload: {
          kind: 'storyboard-video',
          shotId: 'shot-2',
          versionId: 'storyboard-version-1',
          prompt: '账页特写，镜头缓慢推进，承接上一镜门缝冷光，保持人物服装和空间方向连续，画面中不出现文字。',
          evidenceRefs: ['storyboard-shot:shot-1', 'storyboard-shot:shot-2']
        }
      }]
    }, {
      taskType: 'storyboard.video.prompt',
      target: generationContext.target
    }).valid).toBe(true)
    expect(buildAdvisorUserMessage(
      generationContext.envelope,
      '准备视频请求',
      { taskType: 'storyboard.video.prompt', target: generationContext.envelope.target }
    )).toContain('"type": "generation-request"')

    var envelope = buildContextEnvelope({ surface: 'writing', budget: { maxChars: 70 } })

    var env = addBlock(envelope, BLOCK_KINDS.SYSTEM, 'RULES: 保持语气。', { priority: 1000 })
    env = addBlock(env, BLOCK_KINDS.SELECTION, 'SEL: 她站在灰墙前。', { priority: 800, sourceRefs: ['ch1'] })
    env = addBlock(env, BLOCK_KINDS.HISTORY, 'HIST: ' + 'A'.repeat(60), { priority: 150 })
    env = addBlock(env, BLOCK_KINDS.REFERENCES, 'REFS: 索德码头。', { priority: 350, sourceRefs: ['e1'] })
    env = addBlock(env, BLOCK_KINDS.MEMORY, 'MEM: ' + 'B'.repeat(40), { priority: 400, sourceRefs: ['m1'] })

    var clipped = clipContextEnvelope(env)
    var kinds = clipped.blocks.map(function (b) { return b.kind })

    expect(kinds).toContain('system')
    expect(kinds).toContain('selection')
    expect(clipped.budget.usedChars).toBeLessThanOrEqual(70)
    expect(clipped.dropReport).not.toBeNull()
    expect(clipped.dropReport.dropped.length).toBeGreaterThanOrEqual(1)

    var droppedKinds = clipped.dropReport.dropped.map(function (d) { return d.kind })
    expect(droppedKinds).toContain('history')

    var text = toPromptText(clipped)
    expect(text).toContain('RULES')
    expect(text).toContain('SEL')
    expect(agentEnvelopeToPromptText(clipped)).toBe(text)
    expect(clipped.dropReport.dropped.every(function (part) { return Boolean(part.reason) })).toBe(true)

    var tight = buildContextEnvelope({ surface: 'writing', budget: { maxChars: 8 } })
    tight = addBlock(tight, BLOCK_KINDS.SYSTEM, 'RULES-LONG', {
      priority: 1000,
      sourceRefs: ['rules:1']
    })
    tight = addBlock(tight, BLOCK_KINDS.SELECTION, 'SELECTION', {
      priority: 800,
      sourceRefs: ['chapter:1']
    })
    tight = clipContextEnvelope(tight)
    expect(tight.blocks[0]).toMatchObject({
      kind: 'system',
      truncated: true,
      retainedChars: 8
    })
    expect(toPromptText(tight)).toBe('RULES-LO')
    expect(tight.dropReport.dropped[0]).toMatchObject({
      kind: 'selection',
      reason: 'budget-exhausted'
    })

    var adapted = adaptLegacyContextToEnvelope({
      context: '章节上下文',
      question: '检查',
      scope: 'selection',
      taskType: 'advisor.fix.selection',
      target: { kind: 'selection', text: '需要修改的选区' }
    })
    var paragraphAdapted = adaptLegacyContextToEnvelope({
      context: {
        chapterTitle: '第一章',
        paragraph: { text: '祠堂内的风铃忽然停了。' },
        contextWindow: { before: '她收好麻纸。', after: '门外没有人。' }
      },
      question: '补强段落衔接',
      scope: 'paragraph',
      taskType: 'writing.fix.paragraph',
      target: { kind: 'paragraph', text: '祠堂内的风铃忽然停了。' }
    })
    var paragraphPrompt = toPromptText(paragraphAdapted.envelope)
    expect(paragraphPrompt).toContain('【必须处理的目标原文】')
    expect(paragraphPrompt).toContain('【当前段落，必须据此完成任务】')
    expect(paragraphPrompt).toContain('祠堂内的风铃忽然停了。')
    expect(paragraphPrompt).toContain('【光标前文】')
    expect(function () {
      createAdvisorTaskResponse({
        taskType: 'writing.fix.paragraph',
        advice: JSON.stringify({
          mode: 'replace',
          summary: '未提供当前段落',
          replacement: '请提供当前段落内容以便重写。'
        }),
        target: { type: 'paragraph', revision: 'rev-refusal' }
      })
    }).toThrow('模型没有返回可应用的正文')
    var requestEnvelope = clipContextEnvelope(adapted.envelope)
    var requestPayload = buildAdvisorRequestPayload({
      envelope: requestEnvelope,
      question: '检查',
      taskType: adapted.resolvedTaskType,
      requestId: 'trace-1',
      clientStartedAt: 1
    })
    expect(requestPayload.context).toBeUndefined()
    expect(requestPayload.envelope.blocks.map(function (block) { return block.kind })).toEqual(
      requestEnvelope.blocks.map(function (block) { return block.kind })
    )
    var reviewProviderBlocks = [{
      projectId: 'review-provider-book',
      documentRole: 'manuscript',
      documentId: 'review-provider-chapter',
      chapterId: 'review-provider-chapter',
      documentRevision: 'review-r7',
      unitId: 'review-provider-unit',
      unitRevision: '3',
      nodeId: 'review-provider-node',
      nodeRevision: '5',
      text: '艾德加在钟楼下停住脚步。',
      sourceRefs: [
        'chapter:review-provider-chapter',
        'node:review-provider-chapter:review-provider-node'
      ]
    }]
    var reviewAllowedEvidenceRefs = [
      ...reviewProviderBlocks[0].sourceRefs,
      'worldbook-entry:review-edgar'
    ]
    var reviewProviderAdapted = adaptLegacyContextToEnvelope({
      context: {
        projectId: 'review-provider-book',
        chapterTitle: '钟楼章',
        reviewBlocks: reviewProviderBlocks,
        allowedEvidenceRefs: reviewAllowedEvidenceRefs,
        evidence: [{
          kind: 'worldbook',
          sourceRef: 'worldbook-entry:review-edgar',
          label: '艾德加',
          revision: 'worldbook-review-r2',
          text: 'AUTHORIZED WORLDBOOK REVIEW EVIDENCE：艾德加是旧港档案员。'
        }, {
          kind: 'worldbook',
          sourceRef: 'worldbook-entry:review-edgar',
          label: '重复艾德加',
          text: 'DUPLICATE AUTHORIZED REVIEW EVIDENCE'
        }, {
          kind: 'worldbook',
          sourceRef: 'worldbook-entry:review-secret',
          label: '未授权秘密',
          text: 'UNAUTHORIZED WORLDBOOK REVIEW EVIDENCE'
        }]
      },
      question: '校对这批正文',
      scope: 'chapter',
      taskType: 'writing.chapter.health',
      target: {
        kind: 'chapter-review',
        projectId: 'review-provider-book',
        documentId: 'review-provider-chapter',
        chapterId: 'review-provider-chapter',
        documentRevision: 'review-r7'
      },
      options: {
        projectId: 'review-provider-book',
        chapterReview: true,
        reviewBlocks: reviewProviderBlocks,
        allowedEvidenceRefs: reviewAllowedEvidenceRefs
      }
    })
    expect(reviewProviderAdapted.envelope.projectId).toBe('review-provider-book')
    var serializedReviewTargetBlock = reviewProviderAdapted.envelope.blocks.find(function (block) {
      return String(block.content).includes('【章节审查目标块】')
    })
    expect(serializedReviewTargetBlock.sourceRefs).toEqual(reviewProviderBlocks[0].sourceRefs)
    var serializedReviewEvidenceBlocks = reviewProviderAdapted.envelope.blocks.filter(function (block) {
      return block.sourceRefs.includes('worldbook-entry:review-edgar')
    })
    expect(serializedReviewEvidenceBlocks).toHaveLength(1)
    expect(serializedReviewEvidenceBlocks[0]).toMatchObject({
      kind: 'worldbook',
      sourceRefs: ['worldbook-entry:review-edgar']
    })
    expect(serializedReviewEvidenceBlocks[0].content).toContain('AUTHORIZED WORLDBOOK REVIEW EVIDENCE')
    expect(JSON.stringify(reviewProviderAdapted.envelope)).not.toContain('worldbook-entry:review-secret')
    expect(JSON.stringify(reviewProviderAdapted.envelope)).not.toContain('UNAUTHORIZED WORLDBOOK REVIEW EVIDENCE')
    expect(JSON.stringify(reviewProviderAdapted.envelope)).not.toContain('DUPLICATE AUTHORIZED REVIEW EVIDENCE')
    var reviewProviderPayload = buildAdvisorRequestPayload({
      envelope: reviewProviderAdapted.envelope,
      question: '校对这批正文',
      taskType: reviewProviderAdapted.resolvedTaskType,
      options: {
        projectId: 'review-provider-book',
        chapterReview: true,
        reviewBlocks: reviewProviderBlocks,
        allowedEvidenceRefs: reviewAllowedEvidenceRefs
      },
      requestId: 'review-provider-trace',
      clientStartedAt: 2
    })
    var reviewProviderPrompt = buildAdvisorUserMessage(
      reviewProviderPayload.envelope,
      reviewProviderPayload.question,
      {
        taskType: reviewProviderPayload.taskType,
        target: reviewProviderPayload.target,
        options: reviewProviderPayload.options
      }
    )
    var englishPolicy = { manuscriptLanguage: 'en', assistantLanguage: 'zh-CN', outputLanguage: 'en' }
    var englishPrompt = buildAdvisorUserMessage(reviewProviderPayload.envelope, reviewProviderPayload.question, {
      taskType: reviewProviderPayload.taskType,
      target: reviewProviderPayload.target,
      options: { ...reviewProviderPayload.options, languagePolicy: englishPolicy }
    })
    expect(englishPrompt).toContain('explanations, answer, reason and rationale must use Simplified Chinese')
    expect(englishPrompt).toContain('Replacement and new manuscript text use English')
    expect(englishPrompt).not.toContain('规范中文引号必须保持')
    expect(englishPrompt).toContain('Copy exact/quote and names verbatim')
    expect(reviewProviderPrompt).toContain('worldbook-entry:review-edgar')
    expect(reviewProviderPrompt).toContain('AUTHORIZED WORLDBOOK REVIEW EVIDENCE')
    expect(reviewProviderPrompt.match(/AUTHORIZED WORLDBOOK REVIEW EVIDENCE/g)).toHaveLength(1)
    expect(reviewProviderPrompt.match(/艾德加在钟楼下停住脚步。/g)).toHaveLength(1)
    expect(reviewProviderPrompt).not.toContain('worldbook-entry:review-secret')
    expect(reviewProviderPrompt).not.toContain('UNAUTHORIZED WORLDBOOK REVIEW EVIDENCE')
    var serverPrompt = buildAdvisorUserMessage(requestPayload.envelope, requestPayload.question, {
      taskType: requestPayload.taskType,
      target: requestPayload.target,
      options: {
        providerConfig: { apiKey: 'must-not-enter-prompt' },
        agentProvider: 'text-model',
        editorMode: 'selection'
      }
    })
    expect(serverPrompt).toContain(toPromptText(requestPayload.envelope))
    expect(serverPrompt).toContain('editorMode')
    expect(serverPrompt).not.toContain('must-not-enter-prompt')
    expect(serverPrompt).not.toContain('providerConfig')
    var promptSourceOrder = requestPayload.envelope.blocks
      .map(function (block) { return block.sourceRefs[0] })
      .filter(Boolean)
    expect(promptSourceOrder).toEqual(
      requestEnvelope.blocks.map(function (block) { return block.sourceRefs[0] }).filter(Boolean)
    )
    expect(requestPayload.target.revision).toMatch(/^rev-/)
    expect(validateAgentContextEnvelope(requestPayload.envelope, {
      surfaces: ['writing'],
      targetTypes: ['selection'],
      requiresRevision: true
    })).toEqual({ valid: true })
    expect(validateAgentContextEnvelope({
      ...requestPayload.envelope,
      target: { ...requestPayload.envelope.target, revision: null }
    }, {
      surfaces: ['writing'],
      targetTypes: ['selection'],
      requiresRevision: true
    })).toMatchObject({
      valid: false,
      code: 'AGENT_TARGET_REVISION_REQUIRED'
    })
    var ledger = createAgentContextLedger(tight)
    expect(ledger.parts.map(function (part) { return part.status })).toEqual(['truncated', 'dropped'])
    expect(ledger.parts.every(function (part) { return Boolean(part.reason) })).toBe(true)
    const { invalidateKitFunnelCache } = await import('../../server/services/kitModelGateway.js')
    var originalFetch = globalThis.fetch
    invalidateKitFunnelCache()
    globalThis.fetch = async function () { return { ok: false, status: 503 } }
    try {
      await expect(runTextModelAgent(requestPayload.envelope, '检查', {
        taskType: requestPayload.taskType,
        options: { providerConfig: {} }
      })).rejects.toMatchObject({
        code: 'AGENT_PROVIDER_CONFIG_INVALID',
        retryable: false
      })
    } finally { globalThis.fetch = originalFetch }
    var capturedKitUrl = ''
    invalidateKitFunnelCache()
    globalThis.fetch = async function (url) {
      if (String(url).endsWith('/model')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      capturedKitUrl = String(url)
      return { ok: false, status: 404, json: async () => null }
    }
    try {
      await expect(runTextModelAgent(requestPayload.envelope, '检查', {
        taskType: 'writing.fix.paragraph',
        options: {
          providerConfig: {
            baseUrl: 'https://provider.invalid/v1',
            apiKey: 'fixture-key',
            model: 'fixture-model',
            format: 'openai'
          }
        }
      })).rejects.toMatchObject({ code: 'AGENT_PROVIDER_UPSTREAM_FAILED' })
    } finally {
      globalThis.fetch = originalFetch
      invalidateKitFunnelCache()
    }
    expect(capturedKitUrl).toMatch(/\/v1\/pinax\/complete$/)
    expect(capturedKitUrl).not.toContain('provider.invalid')
    expect(buildAdvisorProviderOptions({
      provider: 'MiniMax',
      baseUrl: 'https://api.minimaxi.com/anthropic',
      apiKey: 'sk-test',
      model: 'MiniMax-M2.7'
    }, {
      editorMode: 'selection'
    })).toEqual({
      editorMode: 'selection',
      agentProvider: 'text-model',
      providerConfig: {
        baseUrl: 'https://api.minimaxi.com/anthropic',
        apiKey: 'sk-test',
        model: 'MiniMax-M2.7',
        format: 'anthropic'
      }
    })
    await expect(runAdvisorAgent({
      providerId: 'openclaw',
      capability: 'text',
      envelope: requestPayload.envelope,
      question: '检查',
      taskMeta: {}
    })).rejects.toMatchObject({
      code: 'AGENT_PROVIDER_UNKNOWN',
      retryable: false
    })
    var pending = createPendingResult('writing.fix.selection', { baseRevision: 'rev-1' })
    expect(pending.status).toBe(RESULT_STATUSES.PENDING)
    expect(isActive(pending)).toBe(true)

    var completed = markCompleted(pending, {
      summary: '建议修改语气',
      suggestions: [{ type: 'text-patch', label: 'a', content: 'b' }],
      actions: [{ type: 'text-patch', content: '她停下脚步。', range: { start: 0, end: 5 } }]
    })
    expect(validateAgentAction(completed.actions[0])).toEqual({
      valid: true,
      type: 'text-patch'
    })
    expect(validateAgentAction({ type: 'mystery-write', content: 'x' })).toMatchObject({
      valid: false,
      reason: 'unknown-action-type'
    })
    expect(validateAgentResult(completed)).toEqual({ valid: true })
    expect(markCompleted(pending, {
      actions: [{ type: 'mystery-write', content: 'x' }]
    }).actions).toEqual([])
    expect(canApply(completed, 'rev-1')).toBe(true)

    var stale = markStale(completed, 'base-text-changed', 'rev-2')
    expect(stale.status).toBe(RESULT_STATUSES.STALE)
    expect(canApply(stale, 'rev-2')).toBe(false)

    var applied = markApplied(completed)
    expect(canApply(applied, 'rev-1')).toBe(false)

    var failed = markFailed(completed, { code: 'AGENT_ERROR', message: 'boom' })
    expect(failed.status).toBe(RESULT_STATUSES.FAILED)
    expect(canApply(failed, 'rev-1')).toBe(false)
    expect(canDismiss(failed)).toBe(true)

    var dismissed = markDismissed(completed)
    expect(dismissed.status).toBe(RESULT_STATUSES.DISMISSED)
    expect(canApply(dismissed, 'rev-1')).toBe(false)
    expect(canDismiss(dismissed)).toBe(false)
    expect(canDismiss(applied)).toBe(false)
    expect(canDismiss(pending)).toBe(true)

    var legacyResult = {
      task: 'advisor.fix.selection',
      mode: 'replace',
      summary: '建议修改语气',
      replacement: '她停下脚步。',
      targetRange: { start: 0, end: 5 },
      issues: [{ type: 'review', severity: 'medium', message: '语气太冷' }],
      action: ['修改语气更柔和']
    }

    var agentResult = adaptLegacyResultToAgentResult(legacyResult, 'writing.fix.selection')
    expect(agentResult.status).toBe(RESULT_STATUSES.COMPLETED)
    var replacementAction = agentResult.actions.find(function (a) { return a.content === '她停下脚步。' })
    expect(replacementAction.range).toEqual({ start: 0, end: 5 })

    var legacyOutput = adaptAgentResultToLegacy(agentResult)
    expect(legacyOutput.result.replacement).toBe('她停下脚步。')
    expect(legacyOutput.result.mode).toBe('replace')

    var structuredProvider = {
      id: 'openai',
      format: 'openai',
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-test',
      model: 'structured-test'
    }
    var structuredRequest = {
      schemaVersion: 1,
      schemaId: STRUCTURED_GENERATION_SCHEMA_IDS.SECTION,
      requestId: 'setting_test_1',
      provider: structuredProvider,
      target: {
        worldbookId: 'wb-1',
        worldbookRevision: 'rev-1',
        sectionKey: 'world',
        fieldKeys: ['origin', 'geography']
      },
      context: {
        globalConstraints: '潮汐决定航路。',
        confirmedSettings: '港城依赖旧灯塔。',
        currentValues: {},
        relatedEntries: [],
        sourceExcerpts: [],
        userBrief: '补全世界观。'
      }
    }
    expect(validateStructuredGenerationRequest(structuredRequest)).toMatchObject({ valid: true })
    expect(validateStructuredGenerationRequestEnvelope(structuredRequest)).toMatchObject({ valid: true })
    expect(validateStructuredGenerationRequest({
      ...structuredRequest,
      options: { timeoutMs: STRUCTURED_GENERATION_TIMEOUTS.longMs }
    }).request.options.timeoutMs).toBe(STRUCTURED_GENERATION_TIMEOUTS.longMs)
    expect(validateStructuredGenerationRequest({
      ...structuredRequest,
      options: { timeoutMs: STRUCTURED_GENERATION_TIMEOUTS.maxMs + 1000 }
    }).request.options.timeoutMs).toBe(STRUCTURED_GENERATION_TIMEOUTS.maxMs)
    expect(validateStructuredGenerationRequest({
      ...structuredRequest,
      schemaId: STRUCTURED_GENERATION_SCHEMA_IDS.REVISION,
      target: { ...structuredRequest.target, fieldKeys: ['geography'] },
      context: {
        ...structuredRequest.context,
        authoritativeContent: '潮汐决定港城边界。',
        draftContent: '港城沿旧灯塔建立。',
        revisionInstruction: '保留潮汐，补充交通关系。',
        keepFacts: '潮汐决定港城边界。',
        rejectFacts: '删除神明直接建城。'
      }
    })).toMatchObject({ valid: true })
    expect(validateSettingDraftRevisionInput({
      sectionKey: 'world',
      fieldKey: 'geography',
      draftContent: '港城沿旧灯塔建立。',
      revisionInstruction: '保留港城，补充交通关系。'
    })).toMatchObject({ valid: true })
    expect(buildSettingRevisionContext({
      sectionKey: 'world',
      fieldKey: 'geography',
      draftContent: '港城沿旧灯塔建立。',
      revisionInstruction: '补充交通关系。'
    }).sourceDraftHash).toBe(hashSettingDraftContent('港城沿旧灯塔建立。'))
    expect(validateSettingDraftRevisionInput({
      sectionKey: 'world',
      fieldKey: 'geography',
      draftContent: '港城沿旧灯塔建立。',
      revisionInstruction: '   '
    })).toMatchObject({ valid: false, error: { code: 'STRUCTURED_GENERATION_REQUEST_INVALID' } })
    expect(validateStructuredGenerationRequest({
      ...structuredRequest,
      schemaId: 'setting-unknown.v1'
    })).toMatchObject({ valid: false, error: { code: 'STRUCTURED_GENERATION_SCHEMA_UNSUPPORTED' } })
    expect(validateStructuredDraftPayload({
      drafts: { origin: '海潮塑造了陆地。', geography: '港城沿旧灯塔建立。' }
    }, structuredRequest.target)).toMatchObject({
      valid: true,
      drafts: { origin: '海潮塑造了陆地。' }
    })
    expect(validateStructuredDraftPayload({
      drafts: { origin: '海潮塑造了陆地。', unknown: '不应出现' }
    }, structuredRequest.target)).toMatchObject({
      valid: false,
      error: { code: 'STRUCTURED_GENERATION_RESPONSE_INVALID' }
    })
    expect(normalizeStructuredDraftPayload({
      drafts: { origin: '海潮塑造了陆地。' }
    }, structuredRequest.target)).toMatchObject({
      valid: true,
      drafts: { origin: '海潮塑造了陆地。' },
      fieldErrors: { geography: '缺少可用内容' }
    })
    expect(PLACE_KINDS).toContain('port')
    expect(PLACE_RELATION_TYPES).toContain('same-state')
    const structuredPlace = normalizePlacePayload({
      name: '霜落城', kind: 'city', description: '北境城。', aliases: ['霜城'],
      relations: [{ type: 'parent', targetName: '高汤盆地' }],
      sourceEvidence: [{ excerpt: '霜落城位于高汤盆地。' }]
    })
    expect(validatePlacePayload(structuredPlace, { entries: [] })).toMatchObject({ valid: true })
    expect(normalizeStructuredPlaceGenerationPayload({
      places: [{ name: '霜落城', kind: 'city', description: '北境城。', evidence: '霜落城位于高汤盆地。', aliases: [], scale: 'local', parentRef: '', factionRef: '', terrainHints: [], relations: [] }]
    })).toMatchObject({ valid: true, places: [expect.objectContaining({ name: '霜落城' })] })
    expect(normalizeStructuredPlaceGenerationPayload({
      places: [{ name: '', kind: 'city', description: '', evidence: '' }]
    })).toMatchObject({ valid: true, places: [expect.objectContaining({ invalidReason: expect.any(String) })] })
    var schema = getStructuredSettingSchema(STRUCTURED_GENERATION_SCHEMA_IDS.FIELD, {
      sectionKey: 'world',
      fieldKeys: ['origin']
    })
    expect(schema.schema.required).toEqual(['origin'])
    expect(buildStructuredProviderRequest({
      ...structuredRequest,
      schemaId: STRUCTURED_GENERATION_SCHEMA_IDS.FIELD,
      target: { ...structuredRequest.target, fieldKeys: ['origin'] }
    }, 'native-json-schema').body.response_format.json_schema.strict).toBe(true)
    expect(buildStructuredProviderRequest(structuredRequest, 'forced-tool').body.tool_choice).toEqual({
      type: 'function',
      function: { name: 'submit_setting_draft' }
    })
    var characterStructuredRequest = {
      ...structuredRequest,
      schemaId: STRUCTURED_GENERATION_SCHEMA_IDS.SECTION,
      target: {
        ...structuredRequest.target,
        sectionKey: 'characters',
        fieldKeys: ['protagonists', 'majorSupporting']
      }
    }
    expect(JSON.stringify(buildStructuredProviderRequest(characterStructuredRequest, 'native-json-schema').body)).toContain('角色卡')
    expect(JSON.stringify(buildStructuredProviderRequest(characterStructuredRequest, 'native-json-schema').body)).toContain('默认只生成一张配角角色卡')

    var structuredFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          finish_reason: 'stop',
          message: { content: JSON.stringify({ drafts: { origin: '海潮塑造了陆地。', geography: '港城沿旧灯塔建立。' } }) }
        }],
        usage: { prompt_tokens: 30, completion_tokens: 18 }
      })
    })
    var structuredResult = await runStructuredProviderRequest(structuredRequest, 'native-json-schema', {
      fetchImpl: structuredFetch,
      timeoutMs: 1000
    })
    expect(structuredResult.payload.drafts.origin).toBe('海潮塑造了陆地。')
    expect(structuredFetch.mock.calls[0][1].body).toContain('json_schema')
    for (const [finishReason, code, message] of [
      ['stop', STRUCTURED_GENERATION_ERROR_CODES.RESPONSE_INVALID, 'JSON 格式'],
      ['length', STRUCTURED_GENERATION_ERROR_CODES.RESPONSE_INCOMPLETE, '中途截断']
    ]) {
      await expect(runStructuredProviderRequest(structuredRequest, 'native-json-schema', {
        fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: finishReason, message: { content: '{broken' } }] }) })
      })).rejects.toMatchObject({ code, message: expect.stringContaining(message) })
    }


    var fallbackFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'response_format json_schema unsupported' } })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({ drafts: { origin: '海潮塑造了陆地。', geography: '港城沿旧灯塔建立。' } }) }
          }]
        })
      })
    var structuredCache = createStructuredCapabilityCache()
    var fallbackResult = await runStructuredGeneration(structuredRequest, {
      fetchImpl: fallbackFetch,
      cache: structuredCache
    })
    expect(fallbackResult.mode).toBe('json-object')
    expect(fallbackFetch).toHaveBeenCalledTimes(2)
    expect(structuredCache.get(getStructuredCapabilityCacheKey(structuredProvider)).nativeJsonSchema).toBe(false)

    var incompleteFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: 'length', message: { content: '{"geography":"港城沿旧灯塔建立' } }]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({ drafts: { geography: '港城沿旧灯塔建立，北侧为潮滩与盐沼，南侧连接山口商路。' } }) }
          }]
        })
      })
    var incompleteRequest = {
      ...structuredRequest,
      schemaId: STRUCTURED_GENERATION_SCHEMA_IDS.FIELD,
      target: { ...structuredRequest.target, fieldKeys: ['geography'] },
      options: { maxTokens: 2200 }
    }
    var incompleteResult = await runStructuredGeneration(incompleteRequest, {
      fetchImpl: incompleteFetch,
      cache: createStructuredCapabilityCache()
    })
    expect(incompleteResult.drafts.geography).toContain('潮滩')
    expect(incompleteFetch).toHaveBeenCalledTimes(2)
    // 2026-10-09 预算完全废弃：截断只补跑同一轮请求，声明值原样透传，不再抬预算。
    expect(JSON.parse(incompleteFetch.mock.calls[0][1].body).max_tokens).toBe(2200)
    expect(JSON.parse(incompleteFetch.mock.calls[1][1].body).max_tokens).toBe(2200)

    var exhaustedFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"drafts":{"geography":"港城沿旧灯塔' } }] })
    })
    await expect(runStructuredGeneration({ ...incompleteRequest, options: {} }, {
      fetchImpl: exhaustedFetch,
      cache: createStructuredCapabilityCache(),
      roundGuard: createModelRoundGuard(1)
    })).rejects.toMatchObject({ code: 'MODEL_ROUND_LIMIT_EXCEEDED' })
    // 未声明预算的请求体不带 max_tokens，交内核缺省。
    expect(JSON.parse(exhaustedFetch.mock.calls[0][1].body).max_tokens).toBeUndefined()

    const malformedStopFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: '{"drafts":{"geography":"港城沿旧灯塔建立' } }]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({ drafts: { geography: '港城沿旧灯塔建立，北侧为潮滩与盐沼。' } }) }
          }]
        })
      })
    const malformedStopResult = await runStructuredGeneration({
      ...incompleteRequest,
      options: { maxTokens: 2200 }
    }, {
      fetchImpl: malformedStopFetch,
      cache: createStructuredCapabilityCache()
    })
    expect(malformedStopResult.drafts.geography).toContain('潮滩')
    expect(malformedStopFetch).toHaveBeenCalledTimes(2)

    var structuredProbeFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          finish_reason: 'stop',
          message: { content: JSON.stringify({ drafts: { origin: '潮汐塑造了最初的陆地。' } }) }
        }]
      })
    })
    var structuredProbe = await probeStructuredProviderCapabilities(structuredProvider, {
      fetchImpl: structuredProbeFetch,
      timeoutMs: 1000,
      cache: createStructuredCapabilityCache()
    })
    expect(structuredProbe).toMatchObject({
      ok: true,
      available: true,
      mode: 'native-json-schema',
      protocol: 'openai-chat',
      reasoningControl: 'none'
    })
    expect(structuredProbeFetch).toHaveBeenCalledTimes(1)
    expect(structuredProbeFetch.mock.calls[0][1].body).toContain('json_schema')
  })

  it('maps legacy advisor task aliases to canonical ids at the request boundary with an alias metric', async function () {
    const { normalizeAdvisorTaskType } = await import('../services/advisorTaskService')
    const {
      getAuthoringAliasMetricSnapshot,
      resetAuthoringAliasMetric
    } = await import('../services/agents/authoring/authoringTaskDispatcher')

    resetAuthoringAliasMetric()
    expect(normalizeAdvisorTaskType('writing.fix.paragraph')).toBe('authoring.rewrite')
    expect(normalizeAdvisorTaskType('', 'continue')).toBe('authoring.complete.inline')
    const metric = getAuthoringAliasMetricSnapshot()
    expect(metric['writing.fix.paragraph->authoring.rewrite']).toBe(1)
    expect(Object.keys(metric)).not.toContain('authoring.complete.inline->authoring.complete.inline')
  })
})

describe('context ledger memory parts', () => {
  it('carries bounded memory provenance with a structured reason', async () => {
    const { createContextLedgerPart } = await import('../services/contextLedger')
    const part = createContextLedgerPart({
      source: 'memory',
      title: '已确认记忆',
      content: '林昭答应在天亮前返回钟楼，这是第一章的承诺。',
      entryId: 'mem-1',
      sourceRefs: ['chapter:1:node:7'],
      included: true,
      truncated: false,
      reason: 'relevance-above-threshold'
    })
    expect(part).toMatchObject({
      source: 'memory',
      entryId: 'mem-1',
      sourceRefs: ['chapter:1:node:7'],
      included: true,
      truncated: false,
      warning: '',
      reason: 'relevance-above-threshold'
    })
    expect(part.preview.length).toBeLessThanOrEqual(120)
  })
})
