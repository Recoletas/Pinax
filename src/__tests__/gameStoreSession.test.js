import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { buildExperienceSceneView } from '../services/experience/experienceSceneView.js'
import { projectExperienceReplies } from '../services/experience/experienceReplyVariants.js'
import { createResourceState } from '../services/experience/roleplay/roleplayResources.js'
import { buildRoleplayNarrationContext } from '../services/experience/roleplay/roleplayProjection.js'
import { createScenarioRun, normalizeScenario } from '../services/experience/roleplay/roleplayScenario.js'
import lampkeeperFixture from '../services/experience/roleplay/fixtures/lampkeeper-scenario.json'
import RoleplayModeBar from '../components/experience/roleplay/RoleplayModeBar.vue'
import { useExperienceSessionWorkflow } from '../composables/useExperienceSessionWorkflow'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useGameStore } from '../stores/gameStore'
import { useWorldStore } from '../stores/worldStore'
import { getItem, STORAGE_KEYS } from '../composables/useStorage'
import { confirmMemoryCandidate, createMemoryCandidate, listMemoryCandidates } from '../services/memory/memoryCandidates'
import { listNarrativeAssets } from '../services/media/narrativeAssets'
import { consumePlayableWorldHistoryIntent } from '../services/migration/playableWorldEntry'
import {
  runGenerationTask,
  runGenerationStreamTask,
  runNarrativeAgentTurn
} from '../services/generationService'
import { seedWorldbookPresets } from '../services/worldbook/seedWorldbookPresets'
import { listStoryboardDocuments } from '../services/media/storyboardStore'
import { getExperienceTurnImportEligibility } from '../services/writing/writingExperienceImport'

vi.mock('../services/api', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: {} }))
  },
  sendAction: vi.fn(),
  getState: vi.fn(),
  recordMemory: vi.fn(),
  getOrCreatePreferenceUserId: vi.fn(() => 'user-test')
}))

vi.mock('../services/generationService', () => ({
  runGenerationTask: vi.fn(),
  runGenerationStreamTask: vi.fn(),
  runNarrativeAgentTurn: vi.fn()
}))

describe('gameStore sessions', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("creates a session with the active worldbook and empty runtime snapshot（合并4例）（合并4例）", async () => {
    {
      const scenario = normalizeScenario(lampkeeperFixture.scenario)
      const scenarioRun = createScenarioRun(scenario)
      const state = { scenario, scenarioRun }
      const action = { status: 'resolved', intentHint: 'scenario-clue:clue_log', resolution: { outcome: 'partial' } }
      const context = buildRoleplayNarrationContext(state, action)
      expect(context.taskContract).toMatchObject({ kind: 'roleplay', hasStopBoundary: true, outcome: 'partial' })
      expect(context.taskContract.publicFacts).toContain('灯下的第三个人')
      expect(context.taskContract.publicFacts).not.toContain('有人提着重物上楼')
      const failedContext = buildRoleplayNarrationContext(state, { ...action, rawInput: '检查日志', resolution: { outcome: 'failure' } })
      expect(failedContext.taskContract).toMatchObject({ authorizedAction: '检查日志', outcome: 'failure' })
      expect(failedContext.taskContract.publicFacts).not.toContain('灯下的第三个人')
      expect(context.summary).toContain('炉火将熄')
      expect(context.summary).toContain('灯下的第三个人')
      expect(context.summary).not.toContain('有人提着重物上楼')
      expect(buildRoleplayNarrationContext(state, { ...action, resolution: { outcome: 'failure' } }).summary).not.toContain('灯下的第三个人')
      expect(buildRoleplayNarrationContext(state).summary).not.toContain('灯下的第三个人')
      expect(state.scenarioRun.clues.clue_log).toBe('available')
      state.scenarioRun.publicEvents.push({ sourceActionId: 'prior-check', visibleTo: 'player', type: 'setback', text: '小屋方向传来一声门响' }, { sourceActionId: 'other-check', visibleTo: 'player', text: '另一轮后果' })
      const renarration = buildRoleplayNarrationContext(state, { actionId: 'prior-check', status: 'committed' }).summary
      expect(renarration).toContain('小屋方向传来一声门响')
      expect(renarration).not.toContain('另一轮后果')
      expect(renarration).not.toContain('灯下的第三个人')
      const resources = createResourceState()
      resources.deltas = [
        { resource: 'lampOil', amount: -1, sourceRef: 'outcome:partial', branchId: 'sibling' },
        { resource: 'lampOil', amount: -2, sourceRef: 'outcome:partial', branchId: 'main' }
      ]
      resources.items = { lampOilFlask: { count: 0 } }
      const hud = buildExperienceSceneView({ roleplaySession: { ...state, mode: 'rules', resources }, activeBranchId: 'main' })
      expect(hud).toMatchObject({ place: '灯塔值房', clueCount: 1, clues: [], holdings: [] })
      expect(hud.resources.find(row => row.key === 'lampOil')).toMatchObject({ value: 8, delta: -2, reason: '部分成功' })
      expect(JSON.stringify(hud)).not.toContain('有人提着重物上楼')

      const turn = (id, branchId, userId, status = 'committed') => ({
        id, branchId, status, userMessageIds: [userId], assistantMessageIds: [id], postRuntimeSnapshot: {}
      })
      const reply = (id, branchId, superseded = false) => ({ id, role: 'assistant', branchId, superseded })
      const displayed = projectExperienceReplies({
        messages: [
          { id: 'user', role: 'user', branchId: 'main', superseded: true }, reply('original', 'main', true),
          { id: 'other', role: 'user', superseded: true }, reply('unrelated', 'ancestor', true),
          reply('selected', 'branch'), reply('failed', 'failed', true)
        ],
        turnRecords: {
          original: turn('original', 'main', 'user'), selected: turn('selected', 'branch', 'user'),
          unrelated: turn('unrelated', 'ancestor', 'other'), failed: turn('failed', 'failed', 'user', 'failed')
        },
        currentBranchVisibleMessageIds: () => new Set(['user', 'selected']),
        currentBranchTurnIds: () => new Set(['selected'])
      })
      expect(displayed.map(row => row.index)).toEqual([0, 4])
      const variants = displayed[0].variants
      expect(variants.branches.slice().sort()).toEqual(['branch', 'main'])
      expect(variants.branches[variants.index]).toBe('branch')

      const game = useGameStore()
      const diskSave = vi.spyOn(game, 'flushSaveSessions').mockReturnValueOnce(false)
      const modeBar = mount(RoleplayModeBar)
      await modeBar.findAll('button').find((button) => button.text().includes('轻规则')).trigger('click')
      expect(game.currentSessionId).toBeTruthy()
      expect(modeBar.get('[role=alert]').text()).toContain('点击保存重试')
      expect(modeBar.find('input').exists()).toBe(true)
      await modeBar.findAll('button').find((button) => button.text() === '保存').trigger('click')
      expect(modeBar.find('[role=alert]').exists()).toBe(false)
      expect(modeBar.find('input').exists()).toBe(false)
      diskSave.mockRestore()
      expect(game.sessions[0].roleplay?.mode).toBe('rules')
      await modeBar.findAll('button').find((button) => button.text() === '调整').trigger('click')
      await modeBar.get('input').setValue('寻找失踪的看守')
      await modeBar.findAll('button').find((button) => button.text() === '保存').trigger('click')
      await modeBar.findAll('button').find((button) => button.text() === '调整').trigger('click')
      expect(modeBar.get('input').element.value).toBe('寻找失踪的看守')
      modeBar.unmount()
      const workflow = useExperienceSessionWorkflow({ gameStore: game,
        worldStore: { loadWorldbooksIndex: async () => {}, worldbooksIndex: [], activeWorldbookId: '' },
        route: { query: { sessionId: 'missing-session' } }, router: { push: vi.fn() }, onlineSession: null })
      await workflow.bootstrapSessions()
      expect(workflow.showSessionPicker.value).toBe(true)
      localStorage.setItem(STORAGE_KEYS.WRITING_BOOKS, JSON.stringify([{ id: 'workflow-book', title: '后台存档', worldbookId: 'workflow-world', chapters: [] }]))
      game.createSession({ worldbookId: 'workflow-world', inheritRuntimeState: false })
      game.saveCurrentSession(); game.flushSaveSessions()
      const beginGame = vi.spyOn(game, 'initGame').mockResolvedValue(undefined)
      const activeView = ref(false)
      let hiddenWorkflow
      const hiddenHarness = mount({ setup() {
        hiddenWorkflow = useExperienceSessionWorkflow({ gameStore: game,
        worldStore: { loadWorldbooksIndex: async () => {}, worldbooksIndex: [{ id: 'workflow-world' }], activeWorldbookId: 'workflow-world', setActiveWorldbook: async () => {} },
        route: { query: { bookId: 'workflow-book', worldbookId: 'workflow-world' } }, router: { push: vi.fn() }, onlineSession: null,
        workspaceEmbedded: true, workspaceActive: activeView })
        return () => null
      } })
      await hiddenWorkflow.bootstrapSessions()
      expect(beginGame).not.toHaveBeenCalled()
      activeView.value = true
      await nextTick()
      expect(beginGame).toHaveBeenCalledTimes(1)
      activeView.value = false
      await nextTick()
      activeView.value = true
      await nextTick()
      expect(beginGame).toHaveBeenCalledTimes(1)
      hiddenHarness.unmount()
      beginGame.mockRestore()
    }

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '第一章' })

    expect(session.worldbookId).toBe('wb_alpha')
    expect(session.worldId).toBe('wb_alpha')
    expect(session.runtimeState.messages).toEqual([])
    expect(session.runtimeState.writingCharacter.name).toBe('User')
    expect(gameStore.currentSessionId).toBe(session.id)

    const explicitlyScoped = gameStore.createSession({ title: '第二章', worldbookId: 'wb_beta' })
    expect(explicitlyScoped.worldbookId).toBe('wb_beta')
    expect(explicitlyScoped.worldId).toBe('wb_beta')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const gameStore = useGameStore()
    gameStore.worldMapState = { placeId: 'place:current', currentScene: '旧税所' }

    gameStore.addActivity({ title: '发现旧税册', type: 'event', date: '2026-07-15' })

    expect(gameStore.activities[0].placeId).toBe('place:current')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '第一章' })

    gameStore.messages = [{ role: 'assistant', content: '开场白', timestamp: 1 }]
    gameStore.chatHistory = [
      { role: 'system', content: '系统提示' },
      { role: 'assistant', content: '开场白' },
      { role: 'user', content: '我进入青石城寻找钟楼。' },
      { role: 'assistant', content: '阿离抵达城门，发现守卫正在核对通行令。' },
      { role: 'user', content: '我出示旧令牌。' },
      { role: 'assistant', content: '守卫允许她进入，但钟楼方向仍有警报声。' },
      { role: 'user', content: '我继续前往钟楼。' }
    ]
    gameStore.writingCharacter = {
      name: '阿离',
      gender: '女',
      age: '23岁',
      traits: ['冷静'],
      mood: 66,
      description: '测试角色',
      goal: '找到出口'
    }
    gameStore.writingTime = {
      eraId: 'custom',
      eraName: '永夜历',
      year: '12',
      month: '3',
      day: '8'
    }
    gameStore.worldMapState = {
      map: { countries: [{ id: 'c1', name: '东境', cities: [] }] },
      currentCountry: '东境',
      currentCity: '青石城',
      currentScene: '城门'
    }
    gameStore.activities = [{ id: 'act_1', title: '抵达城门', type: 'event' }]
    gameStore.goals = [{ id: 'goal_1', title: '拿到钟楼证据', status: 'active', source: 'test' }]
    gameStore.encounteredCharacters = [{ id: 'char_1', name: '林舟', source: 'test' }]
    gameStore.factionRelations = { 潮盐行会: -8 }
    gameStore.keyChoices = [{ id: 'choice_1', label: '答应先查钟楼', source: 'test' }]
    gameStore.plotJournal = [{ id: 'journal_1', chapterId: 'chapter-1', summary: '主角抵达城门并接下调查任务。' }]
    gameStore.dialogueMode = true
    gameStore.dialogueCharacter = { id: 'npc_1', name: '路人甲' }
    gameStore.playerCharacter = { name: '阿离', avatar: 'avatar.png' }
    gameStore.aiCharacter = { name: '叙述者', avatar: 'ai.png' }
    const sceneSummary = gameStore.refreshNarrativeSceneSummary().summary
    expect(sceneSummary?.sourceMessageCount).toBe(2)

    gameStore.saveCurrentSession()

    expect(gameStore.sessions[0].worldbookId).toBe('wb_alpha')
    expect(gameStore.sessions[0].runtimeState.writingCharacter.name).toBe('阿离')
    expect(gameStore.sessions[0].runtimeState.worldMapState.currentScene).toBe('城门')

    gameStore.resetRuntimeState()
    gameStore.loadSession(session.id)

    expect(gameStore.worldId).toBe('wb_alpha')
    expect(gameStore.messages).toHaveLength(1)
    expect(gameStore.messages[0].content).toBe('开场白')
    expect(gameStore.writingCharacter.name).toBe('阿离')
    expect(gameStore.writingTime.eraName).toBe('永夜历')
    expect(gameStore.worldMapState.currentScene).toBe('城门')
    expect(gameStore.activities).toHaveLength(1)
    expect(gameStore.goals[0].title).toBe('拿到钟楼证据')
    expect(gameStore.encounteredCharacters[0].name).toBe('林舟')
    expect(gameStore.factionRelations['潮盐行会']).toBe(-8)
    expect(gameStore.keyChoices[0].label).toBe('答应先查钟楼')
    expect(gameStore.plotJournal[0].summary).toContain('城门')
    expect(gameStore.dialogueMode).toBe(true)
    expect(gameStore.dialogueCharacter?.name).toBe('路人甲')
    expect(gameStore.playerCharacter.avatar).toBe('avatar.png')
    expect(gameStore.aiCharacter.name).toBe('叙述者')
    expect(gameStore.narrativeSceneSummary?.revision).toBe(sceneSummary.revision)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '钟楼调查', worldbookId: 'wb_alpha' })
    gameStore.worldMapState = {
      map: { countries: [{ id: 'c1', name: '东境', cities: [] }] },
      currentCountry: '东境',
      currentCity: '青石城',
      currentScene: '钟楼'
    }
    gameStore.goals = [{ id: 'goal_1', title: '拿到钟楼证据', status: 'active' }]
    gameStore.encounteredCharacters = [{ id: 'char_1', name: '林舟' }]
    gameStore.keyChoices = [{ id: 'choice_1', label: '答应先查钟楼' }]
    gameStore.chatHistory = [{ role: 'system', content: '你是叙述者。' }]

    for (let index = 1; index <= 8; index += 1) {
      gameStore.chatHistory.push({ role: 'user', content: `我在钟楼继续第 ${index} 轮调查。` })
      gameStore.chatHistory.push({
        role: 'assistant',
        content: `林舟在钟楼第 ${index} 轮提供线索，你仍然需要拿到钟楼证据。`
      })
    }

    const journalEntry = gameStore.maybeAppendPlotJournalEntry()

    expect(journalEntry).not.toBeNull()
    expect(journalEntry.summary).toContain('剧情：')
    expect(journalEntry.summary).toContain('钟楼')
    expect(journalEntry.summary).toContain('行动：')
    expect(journalEntry.participants).toContain('林舟')
    expect(journalEntry.locations).toEqual(['东境', '青石城', '钟楼'])
    expect(journalEntry.unresolvedHooks).toContain('拿到钟楼证据')
    expect(journalEntry.sourceStartIndex).toBe(0)
    expect(journalEntry.sourceEndIndex).toBe(16)
    expect(gameStore.plotJournal).toHaveLength(1)
    expect(gameStore.sessions[0].runtimeState.plotJournal).toHaveLength(1)
    expect(gameStore.maybeAppendPlotJournalEntry()).toBeNull()

    for (let index = 9; index <= 16; index += 1) {
      gameStore.chatHistory.push({ role: 'user', content: `我在钟楼继续第 ${index} 轮调查。` })
      gameStore.chatHistory.push({
        role: 'assistant',
        content: `林舟在钟楼第 ${index} 轮指出新的证据，你仍然需要完成调查。`
      })
    }

    const nextEntry = gameStore.maybeAppendPlotJournalEntry()
    expect(nextEntry).not.toBeNull()
    expect(nextEntry.chapterId).toBe('chapter-2')
    expect(nextEntry.sourceStartIndex).toBe(16)
    expect(nextEntry.sourceEndIndex).toBe(32)
    expect(gameStore.plotJournal).toHaveLength(2)

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    const worldbook = await worldStore.createWorldbook({ name: '灰墙历史测试' })

    const gameStore = useGameStore()
    gameStore.createSession({ title: '灰墙调查', worldbookId: worldbook.id })
    gameStore.worldMapState = {
      map: { countries: [] },
      currentCountry: '东境',
      currentCity: '灰墙',
      currentScene: '旧税所',
      placeId: 'place:wb-map:site-tax-office'
    }
    gameStore.historyNode = {
      id: 'history-gray-wall',
      placeRef: {
        placeId: 'place:wb-map:site-tax-office',
        worldbookId: worldbook.id,
        mapId: 'map-1',
        siteId: 'site-tax-office'
      }
    }
    gameStore.chatHistory = [{ role: 'system', content: '你是叙述者。' }]

    for (let index = 1; index <= 8; index += 1) {
      gameStore.chatHistory.push({ role: 'user', content: `我在旧税所核对第 ${index} 页账册。` })
      gameStore.chatHistory.push({
        role: 'assistant',
        content: `林舟在灰墙旧税所确认第 ${index} 页账册，线索仍指向失踪的税册。`
      })
    }

    const journalEntry = gameStore.maybeAppendPlotJournalEntry()
    expect(journalEntry).not.toBeNull()

    await vi.waitFor(() => {
      expect(worldStore.activeWorldbook?.geoHistory?.playerNodes).toHaveLength(1)
    })

    const playerNode = worldStore.activeWorldbook.geoHistory.playerNodes[0]
    expect(playerNode.kind).toBe('player-history-v1')
    expect(playerNode.placeId).toBe('place:wb-map:site-tax-office')
    expect(playerNode.sourceNodeId).toBe('history-gray-wall')
    expect(playerNode.worldStateSnapshot.place.city).toBe('灰墙')
    expect(gameStore.runtimeEvents.some((event) => event.payload?.kind === 'player-history-writeback')).toBe(true)

    await gameStore.persistLatestPlayerHistoryNode()
    expect(worldStore.activeWorldbook.geoHistory.playerNodes).toHaveLength(1)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = {
      id: 'wb_emergence',
      name: '地点候选测试',
      entries: [],
      geoHistory: {
        version: 1,
        placeRefs: [{ placeId: 'place:gray-wall:tax-office', name: '旧税所', siteId: 'site-tax-office' }],
        nodes: [{
          id: 'history-gray-wall',
          placeRef: { placeId: 'place:gray-wall:tax-office', siteId: 'site-tax-office' },
          unresolvedHooks: ['失踪税册仍被藏在旧税所'],
          entryIds: ['entry-tax-ledger']
        }],
        playerNodes: []
      }
    }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '地点候选', worldbookId: 'wb_emergence' })
    gameStore.worldMapState = {
      ...gameStore.worldMapState,
      placeId: 'place:gray-wall:tax-office',
      currentCountry: '东境',
      currentCity: '灰墙',
      currentScene: '旧税所'
    }
    gameStore.encounteredCharacters = [{ id: 'char-lin', name: '林舟' }]
    gameStore.placeStates = {
      'place:gray-wall:tax-office': {
        status: '封锁',
        controllerId: 'faction:archive',
        danger: 82
      }
    }
    gameStore.characterStates = {
      'char-lin': {
        status: '追查中',
        alive: true,
        placeId: 'place:gray-wall:tax-office',
        goal: '找到失踪税册',
        knowledgeRefs: ['fact:ledger-seal']
      }
    }
    gameStore.characterRelations = {
      'relation:lin-keeper': {
        subjectId: 'char-lin',
        objectId: 'char-keeper',
        kind: 'guardian',
        status: 'confirmed',
        sourceRefs: ['history:gray-wall']
      }
    }
    gameStore.canonicalFacts = {
      'fact:lin-ledger-duty': {
        subjectId: 'char-lin',
        predicate: 'ledger-duty',
        value: 'recover',
        status: 'confirmed',
        sourceRefs: ['history:gray-wall']
      }
    }
    gameStore.runtimeEvents = [{
      id: 'evt-place-confirmed',
      type: 'state_delta',
      ts: 1,
      payload: {
        kind: 'place-state-confirmed',
        placeId: 'place:gray-wall:tax-office',
        after: { placeStates: gameStore.placeStates }
      }
    }, {
      id: 'evt-stale-time',
      parentId: 'evt-place-confirmed',
      type: 'state_delta',
      ts: 2,
      payload: {
        kind: 'stale-time',
        placeId: 'place:gray-wall:tax-office',
        after: { writingTime: { eraId: 'ledger-era', year: 1 } }
      }
    }, {
      id: 'evt-time-rollback',
      parentId: 'evt-stale-time',
      type: 'state_delta',
      ts: 3,
      payload: {
        kind: 'time-rollback',
        rollbackOf: 'evt-stale-time',
        placeId: 'place:gray-wall:tax-office',
        before: { writingTime: { eraId: 'ledger-era', year: 1 } },
        after: { writingTime: { eraId: 'ledger-era', year: 2 } }
      }
    }]
    const candidates = gameStore.refreshEmergenceCandidates({ now: 1710000000000 })

    expect(candidates).toHaveLength(2)
    const characterCandidate = candidates.find((candidate) => candidate.hook === '找到失踪税册')
    expect(characterCandidate).toMatchObject({
      type: 'goal-pressure',
      title: '角色目标的后续压力',
      placeId: 'place:gray-wall:tax-office',
      causalState: {
        place: {
          controllerId: 'faction:archive',
          danger: 82
        },
          character: {
            characterId: 'char-lin',
            name: '林舟',
            goal: '找到失踪税册',
            knowledgeRefs: ['fact:ledger-seal'],
            relationRefs: ['relation:lin-keeper'],
            factRefs: ['fact:lin-ledger-duty']
        },
        activeEventIds: ['evt-place-confirmed', 'evt-time-rollback']
      }
    })
    expect(characterCandidate.reasons.join(' ')).toContain('林舟的目标')
    expect(characterCandidate.reasons.join(' ')).toContain('危险度 82')
    expect(characterCandidate.sourceRefs).toEqual(expect.arrayContaining([
      { type: 'character-knowledge', id: 'fact:ledger-seal' },
      { type: 'character-relation', id: 'relation:lin-keeper' },
      { type: 'canonical-fact', id: 'fact:lin-ledger-duty' },
      { type: 'runtime-event', id: 'evt-place-confirmed' },
      { type: 'runtime-event', id: 'evt-time-rollback' }
    ]))
    expect(characterCandidate.sourceRefs).not.toContainEqual({
      type: 'runtime-event',
      id: 'evt-stale-time'
    })
    expect(gameStore.runtimeEvents.some((event) => event.payload?.kind === 'emergence-candidate-ready')).toBe(true)

    gameStore.runtimeEvents = [{
      id: 'evt-conflicted-state',
      type: 'state_delta',
      ts: 4,
      payload: {
        kind: 'conflicted-state',
        placeId: 'place:gray-wall:tax-office',
        before: {
          placeStates: {
            'place:gray-wall:tax-office': { controllerId: 'faction:archive' }
          },
          characterStates: {
            'char-lin': { alive: false }
          },
          characterRelations: {
            'relation:lin-keeper': {
              subjectId: 'char-lin',
              objectId: 'char-keeper',
              kind: 'guardian',
              status: 'confirmed'
            }
          },
          canonicalFacts: {
            'fact:lin-ledger-duty': {
              subjectId: 'char-lin',
              predicate: 'ledger-duty',
              value: 'recover',
              status: 'confirmed'
            }
          }
        },
        after: {
          placeStates: {
            'place:gray-wall:tax-office': { controllerId: 'faction:unknown' }
          },
          characterStates: {
            'char-lin': { alive: true }
          },
          characterRelations: {
            'relation:lin-keeper': {
              subjectId: 'char-lin',
              objectId: 'char-keeper',
              kind: 'sibling',
              status: 'confirmed'
            }
          },
          canonicalFacts: {
            'fact:lin-ledger-duty': {
              subjectId: 'char-lin',
              predicate: 'ledger-duty',
              value: 'destroy',
              status: 'confirmed'
            }
          }
        }
      }
    }]
    const conflictCandidates = gameStore.refreshEmergenceCandidates({ now: 1710000001000 })
    expect(conflictCandidates).toHaveLength(1)
    expect(conflictCandidates[0].hook).toBe('失踪税册仍被藏在旧税所')
    expect(conflictCandidates[0].causalState).toMatchObject({
      place: { controllerId: '' },
      character: null,
      activeEventIds: [],
      blockedConflictCodes: expect.arrayContaining([
        'place-control-conflict',
        'character-state-conflict',
        'kinship-conflict',
        'canonical-fact-conflict'
      ])
    })
    expect(conflictCandidates[0].sourceRefs).not.toContainEqual({
      type: 'runtime-event',
      id: 'evt-conflicted-state'
    })
    expect(conflictCandidates[0].sourceRefs).not.toContainEqual({
      type: 'character-relation',
      id: 'relation:lin-keeper'
    })
    expect(conflictCandidates[0].sourceRefs).not.toContainEqual({
      type: 'canonical-fact',
      id: 'fact:lin-ledger-duty'
    })

    const relationConflict = gameStore.getRuntimeCausalityReport().activeConflicts
      .find((item) => item.code === 'kinship-conflict')
    const reviewResult = gameStore.resolveRuntimeConflict({
      conflictKey: relationConflict.conflictKey
    })
    expect(reviewResult.ok).toBe(true)
    expect(reviewResult.event).toMatchObject({
      type: 'display_event',
      parentId: 'evt-conflicted-state',
      payload: {
        kind: 'runtime-conflict-resolution',
        contextual: false,
        conflictResolution: {
          conflictKey: relationConflict.conflictKey,
          conflictCode: 'kinship-conflict',
          resolution: 'accept-current'
        }
      }
    })
    expect(gameStore.getRuntimeCausalityReport().activeConflicts).not.toContainEqual(
      expect.objectContaining({ conflictKey: relationConflict.conflictKey })
    )

    gameStore.dismissEmergenceCandidate(conflictCandidates[0].id)
    expect(gameStore.emergenceCandidates).toEqual([])
    expect(gameStore.emergenceDismissedIds).toContain(conflictCandidates[0].id)

    gameStore.saveCurrentSession()
    const sessionId = gameStore.currentSessionId
    gameStore.resetRuntimeState()
    gameStore.loadSession(sessionId)
    expect(gameStore.emergenceCandidates).toEqual([])
    expect(gameStore.emergenceDismissedIds).toContain(conflictCandidates[0].id)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = {
      id: 'wb_emergence_draft',
      name: '事件具体化测试',
      entries: [],
      geoHistory: { version: 1, placeRefs: [], nodes: [], playerNodes: [] }
    }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '事件具体化', worldbookId: worldStore.activeWorldbook.id })
    gameStore.worldMapState = {
      ...gameStore.worldMapState,
      placeId: 'place:gray-wall:tax-office',
      currentCountry: '东境',
      currentCity: '灰墙',
      currentScene: '旧税所'
    }
    gameStore.encounteredCharacters = [{ id: 'char-lin', name: '林舟' }]
    gameStore.placeStates = {
      'place:gray-wall:tax-office': {
        status: '封存',
        controllerId: 'faction:archive',
        danger: 35
      }
    }
    gameStore.characterStates = {
      'char-lin': {
        status: '失踪',
        alive: false,
        placeId: 'place:gray-wall:tax-office',
        goal: '找回税册'
      }
    }
    gameStore.characterRelations = {
      'relation:lin-keeper': {
        subjectId: 'char-keeper',
        objectId: 'char-lin',
        kind: 'guardian',
        status: 'confirmed'
      }
    }
    gameStore.canonicalFacts = {
      'fact:ledger-status': {
        subjectId: 'ledger:missing',
        predicate: 'status',
        value: 'missing',
        status: 'confirmed'
      }
    }
    gameStore.writingTime = {
      ...gameStore.writingTime,
      eraId: 'old-ledger-era',
      eraName: '封账纪',
      year: 12,
      month: 4,
      day: 8
    }
    gameStore.emergenceCandidates = [{
      id: 'emergence_history-hook_1',
      type: 'history-hook',
      title: '未决历史线索的回响',
      summary: '在旧税所继续处理失踪税册。',
      reasons: ['当前地点：东境 / 灰墙 / 旧税所'],
      placeId: 'place:gray-wall:tax-office',
      participants: ['林舟'],
      sourceRefs: [{ type: 'geo-history', id: 'history-gray-wall' }]
    }]

    vi.mocked(runGenerationTask).mockImplementation(async ({ taskType, parseContent }) => {
      expect(taskType).toBe('authoring.emergence')
      const content = JSON.stringify({
        title: '旧税所的账册回响',
        summary: '林舟在旧税所找到被撕走的账页，线索因此重新指向失踪税册。',
        placeId: 'place:gray-wall:tax-office',
        participants: ['林舟'],
        causes: ['失踪税册仍未找到'],
        changes: [
          { op: 'set', path: 'flags', value: { taxLedgerSeen: true } },
          {
            op: 'merge',
            path: 'placeStates',
            value: {
              'place:gray-wall:tax-office': {
                status: '重新开放',
                controllerId: 'faction:tide',
                danger: 62
              }
            }
          },
          {
            op: 'merge',
            path: 'characterStates',
            value: {
              'char-lin': {
                status: '归队',
                alive: true,
                placeId: 'place:gray-wall:tax-office',
                goal: '追查缺页'
              }
            }
          },
          {
            op: 'merge',
            path: 'writingTime',
            value: { eraId: 'new-ledger-era', eraName: '追账纪', year: 1, month: 1, day: 1 }
          },
          {
            op: 'merge',
            path: 'characterRelations',
            value: {
              'relation:lin-keeper': {
                subjectId: 'char-keeper',
                objectId: 'char-lin',
                kind: 'adoptive-parent',
                status: 'confirmed'
              }
            }
          },
          {
            op: 'merge',
            path: 'canonicalFacts',
            value: {
              'fact:ledger-status': {
                subjectId: 'ledger:missing',
                predicate: 'status',
                value: 'recovered',
                status: 'confirmed'
              }
            }
          }
        ],
        consequences: ['账册缺页成为新的调查入口'],
        unresolvedHooks: ['账册缺页的去向'],
        choices: [
          { id: 'inspect', label: '检查被撕走的账页', intent: '追查来源', risk: '可能暴露行踪' },
          { id: 'hide', label: '先把账页藏起来', intent: '保留证据', risk: '会错过追踪时机' }
        ],
        confidence: 0.8
      })
      return { success: true, parsed: parseContent(content) }
    })

    const draft = await gameStore.generateEmergenceDraft('emergence_history-hook_1')

    expect(draft.status).toBe('ready')
    expect(draft.event.kind).toBe('emergent-event-v1')
    expect(draft.event.placeId).toBe('place:gray-wall:tax-office')
    expect(draft.event.choices).toHaveLength(2)
    expect(gameStore.getEmergenceStateDeltaPreview('emergence_history-hook_1').explanation).toContain('因为')
    expect(gameStore.getEmergenceStateDeltaPreview('emergence_history-hook_1').explanation).toContain('所以')
    expect(gameStore.runtimeEvents.some((event) => event.payload?.kind === 'emergence-draft-ready')).toBe(true)
    expect(gameStore.sessions[0].runtimeState.emergenceDraft.status).toBe('ready')

    const applied = gameStore.applyEmergenceDraft('emergence_history-hook_1')
    expect(applied.event.type).toBe('state_delta')
    expect(applied.event.payload.explanation).toContain('所以')
    expect(applied.event.payload.transitions).toMatchObject({
      placeControl: [{
        placeId: 'place:gray-wall:tax-office',
        fromControllerId: 'faction:archive',
        toControllerId: 'faction:tide'
      }],
      time: { allowEraChange: true }
    })
    expect(applied.event.payload.transitions.characters).toContainEqual({
      characterId: 'char-lin',
      kind: 'revival'
    })
    expect(applied.event.payload.transitions.relationships).toContainEqual(expect.objectContaining({
      id: 'relation:lin-keeper',
      kind: 'relationship-rewrite'
    }))
    expect(applied.event.payload.transitions.facts).toContainEqual(expect.objectContaining({
      id: 'fact:ledger-status',
      kind: 'canonical-fact-rewrite'
    }))
    expect(gameStore.flags.taxLedgerSeen).toBe(true)
    expect(gameStore.placeStates['place:gray-wall:tax-office'].controllerId).toBe('faction:tide')
    expect(gameStore.characterStates['char-lin'].alive).toBe(true)
    expect(gameStore.writingTime.eraId).toBe('new-ledger-era')
    expect(gameStore.characterRelations['relation:lin-keeper'].kind).toBe('adoptive-parent')
    expect(gameStore.canonicalFacts['fact:ledger-status'].value).toBe('recovered')
    expect(gameStore.getRuntimeCausalityReport().activeConflicts).toEqual([])
    expect(gameStore.emergenceDraft.decision).toBe('applied')

    const rolledBack = gameStore.rollbackEmergenceDraft('emergence_history-hook_1')
    expect(rolledBack.success).toBe(true)
    expect(gameStore.flags.taxLedgerSeen).toBeUndefined()
    expect(gameStore.placeStates['place:gray-wall:tax-office'].controllerId).toBe('faction:archive')
    expect(gameStore.characterStates['char-lin'].alive).toBe(false)
    expect(gameStore.writingTime.eraId).toBe('old-ledger-era')
    expect(gameStore.characterRelations['relation:lin-keeper'].kind).toBe('guardian')
    expect(gameStore.canonicalFacts['fact:ledger-status'].value).toBe('missing')
    expect(rolledBack.event.payload.transitions.time.allowEraChange).toBe(true)
    expect(gameStore.getRuntimeCausalityReport()).toMatchObject({
      isConsistent: true,
      activeConflicts: []
    })
    expect(gameStore.getRuntimeCausalityReport().staleEventIds).toContain(applied.event.id)
    expect(gameStore.emergenceDraft.decision).toBe('rolled-back')
    expect(gameStore.runtimeEvents.some((event) => event.payload?.kind === 'emergence-state-rollback')).toBe(true)

    gameStore.resetRuntimeState()
    gameStore.loadSession(session.id)
    expect(gameStore.emergenceDraft.status).toBe('ready')
    expect(gameStore.emergenceDraft.decision).toBe('rolled-back')
    expect(gameStore.emergenceDraft.event.title).toBe('旧税所的账册回响')
    expect(gameStore.characterRelations['relation:lin-keeper'].kind).toBe('guardian')
    expect(gameStore.canonicalFacts['fact:ledger-status'].value).toBe('missing')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_emergence_reject', name: '事件拒绝测试', entries: [] }
    const gameStore = useGameStore()
    gameStore.createSession({ title: '拒绝事件', worldbookId: worldStore.activeWorldbook.id })
    gameStore.emergenceCandidates = [{ id: 'candidate-reject', placeId: 'place:test', title: '候选', summary: '这是一个等待审阅的候选事件。' }]
    gameStore.emergenceDraft = {
      candidateId: 'candidate-reject',
      status: 'ready',
      decision: 'pending',
      event: {
        kind: 'emergent-event-v1',
        title: '待审阅事件',
        summary: '这段事件只用于验证拒绝不会改变运行时状态。',
        placeId: 'place:test',
        choices: [{ id: 'a', label: '观察' }, { id: 'b', label: '离开' }],
        changes: [{ op: 'merge', path: 'flags', value: { shouldNotApply: true } }]
      }
    }

    gameStore.rejectEmergenceDraft('candidate-reject')

    expect(gameStore.flags.shouldNotApply).toBeUndefined()
    expect(gameStore.emergenceDraft.decision).toBe('rejected')
    expect(gameStore.runtimeEvents.some((event) => event.payload?.kind === 'emergence-draft-rejected')).toBe(true)

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '钟楼调查', worldbookId: 'wb_alpha' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '钟楼顶层的风从破窗灌进来。' },
      { role: 'user', content: '我把证据藏进衣襟。' }
    ]
    gameStore.plotJournal = [{
      id: 'journal_1',
      chapterId: 'chapter-1',
      summary: '阿离在钟楼顶层与林舟对质后，决定先藏起证据，等待黎明前再交易。',
      participants: ['阿离', '林舟'],
      locations: ['东境', '青石城', '钟楼'],
      keyChoices: ['先藏起证据'],
      unresolvedHooks: ['黎明前是否交给潮盐行会'],
      sourceMessageIds: ['chat-1', 'chat-2']
    }]
    gameStore.setHistoryNode({ id: 'history-clocktower', title: '钟楼密谈', placeId: 'place:clocktower' })
    gameStore.saveWorldMapState({
      currentCountry: '东境',
      currentCity: '青石城',
      currentScene: '钟楼',
      placeId: 'place:clocktower'
    })

    vi.mocked(runGenerationTask).mockImplementation(async ({ taskType, parseContent }) => {
      expect(taskType).toBe('authoring.trigger')
      const content = '钟楼上的风卷着潮腥，阿离把证据按进衣襟最内层，盯着林舟不肯先松口。她知道只要天亮前交错一步，整件事就会变成别人手里的筹码，于是她把沉默也当成了谈判的一部分。'
      return {
        success: true,
        parsed: parseContent(content)
      }
    })

    const readyDraft = await gameStore.generateAdventureTriggerDraft('prose')
    expect(readyDraft.status).toBe('ready')
    expect(readyDraft.content).toContain('钟楼')
    expect(gameStore.sessions[0].runtimeState.adventureTriggers.prose.status).toBe('ready')
    expect(gameStore.getAdventureTriggerState('prose', Date.now() + 4000).hasDraftForLatestEntry).toBe(true)

    const accepted = await gameStore.acceptAdventureTriggerDraft('prose')
    const storedAssets = listNarrativeAssets({ sourceType: 'experience-session', sourceId: session.id })

    expect(accepted.asset.kind).toBe('draft-prose')
    expect(storedAssets).toHaveLength(1)
    expect(storedAssets[0].content).toContain('钟楼上的风')
    expect(storedAssets[0].sourceRefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ refType: 'session-message', refId: `${session.id}:chat-1` }),
      expect.objectContaining({ refType: 'history-node', refId: 'history-clocktower' }),
      expect.objectContaining({ refType: 'map-site', refId: 'place:clocktower' }),
      expect.objectContaining({ refType: 'plot-journal', refId: 'journal_1' })
    ]))
    expect(gameStore.adventureTriggers.prose.status).toBe('accepted')
    expect(gameStore.getAdventureTriggerState('prose', Date.now() + 4000).canGenerate).toBe(false)
    expect(gameStore.getAdventureTriggerState('prose', Date.now() + 4000).blockReason).toContain('已保存')

    gameStore.resetRuntimeState()
    gameStore.loadSession(session.id)
    expect(gameStore.adventureTriggers.prose.status).toBe('accepted')
    expect(gameStore.adventureTriggers.prose.assetId).toBe(accepted.asset.id)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '钟楼调查', worldbookId: 'wb_alpha' })
    gameStore.plotJournal = [{
      id: 'journal_1',
      chapterId: 'chapter-1',
      summary: '阿离在钟楼顶层与林舟对质后，决定先藏起证据，等待黎明前再交易。',
      participants: ['阿离', '林舟'],
      locations: ['东境', '青石城', '钟楼'],
      keyChoices: ['先藏起证据'],
      unresolvedHooks: ['黎明前是否交给潮盐行会'],
      sourceMessageIds: ['chat-1', 'chat-2']
    }]
    gameStore.setHistoryNode({ id: 'history-clocktower', title: '钟楼密谈', placeId: 'place:clocktower' })
    gameStore.saveWorldMapState({
      currentCountry: '东境',
      currentCity: '青石城',
      currentScene: '钟楼',
      placeId: 'place:clocktower'
    })

    vi.mocked(runGenerationTask).mockImplementation(async ({ taskType, parseContent }) => {
      expect(taskType).toBe('adventure.trigger.storyboard')
      const content = JSON.stringify({
        shots: [
          {
            sequence: 1,
            sourceText: '钟楼顶层的破窗在夜里大开',
            shotType: 'wide',
            camera: 'fixed',
            duration: 4,
            visual: '冷风灌入钟楼，碎玻璃发亮',
            transition: 'cut'
          },
          {
            sequence: 2,
            sourceText: '阿离把证据压进衣襟，抬眼看向林舟',
            shotType: 'medium',
            camera: 'push',
            duration: 3,
            dialogue: '先别急着开价。',
            transition: 'cut'
          },
          {
            sequence: 3,
            sourceText: '林舟站在逆光里，迟疑着没有再逼近',
            shotType: 'close_up',
            camera: 'follow',
            duration: 3,
            sound: '风声和钟楼木梁的轻响',
            transition: 'fade'
          }
        ]
      })
      return {
        success: true,
        parsed: parseContent(content)
      }
    })

    const readyDraft = await gameStore.generateAdventureTriggerDraft('storyboard')
    expect(readyDraft.status).toBe('ready')
    expect(readyDraft.shots).toHaveLength(3)

    const accepted = await gameStore.acceptAdventureTriggerDraft('storyboard')
    const storedAssets = listNarrativeAssets({ sourceType: 'experience-session', sourceId: session.id })
    const storyboardDocuments = listStoryboardDocuments({
      sourceType: 'narrative-asset',
      sourceId: accepted.asset.id
    })

    expect(accepted.asset.kind).toBe('storyboard-seed')
    expect(accepted.storyboard.validation.valid).toBe(true)
    expect(storedAssets).toHaveLength(1)
    expect(storedAssets[0].content).toContain('摘要：阿离在钟楼顶层与林舟对质后')
    expect(storyboardDocuments).toHaveLength(1)
    expect(storyboardDocuments[0].projectId).toBe('wb_alpha')
    expect(storyboardDocuments[0].sourceRefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ refType: 'narrative-asset', refId: accepted.asset.id }),
      expect.objectContaining({ refType: 'history-node', refId: 'history-clocktower' }),
      expect.objectContaining({ refType: 'map-site', refId: 'place:clocktower' }),
      expect.objectContaining({ refType: 'plot-journal', refId: 'journal_1' })
    ]))
    expect(gameStore.adventureTriggers.storyboard.status).toBe('accepted')
    expect(gameStore.adventureTriggers.storyboard.storyboardDocumentId).toBe(storyboardDocuments[0].id)
    expect(gameStore.adventureTriggers.storyboard.storyboardVersionId).toBe(accepted.storyboard.version.versionId)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha' }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '第一章' })

    gameStore.saveWritingCharacter({
      name: '林舟',
      gender: '男',
      age: '19岁',
      traits: ['谨慎'],
      mood: 72,
      description: '测试角色',
      goal: '回到家'
    })
    gameStore.saveWritingTime({
      eraId: 'custom',
      eraName: '新纪元',
      year: '4',
      month: '6',
      day: '21'
    })
    gameStore.saveWorldMapState({
      map: { countries: [{ id: 'c1', name: '北境', cities: [] }] },
      currentCountry: '北境',
      currentCity: '霜城',
      currentScene: '旧港口'
    })

    expect(gameStore.sessions[0].runtimeState.writingCharacter.name).toBe('林舟')
    expect(gameStore.sessions[0].runtimeState.writingTime.eraName).toBe('新纪元')
    expect(gameStore.sessions[0].runtimeState.worldMapState.currentScene).toBe('旧港口')

    gameStore.resetRuntimeState()

    expect(gameStore.messages).toEqual([])
    expect(gameStore.lastError).toBeNull()
    expect(gameStore.isLoading).toBe(false)
    expect(getItem(STORAGE_KEYS.WRITING_CHARACTER).name).toBe('林舟')
    expect(getItem(STORAGE_KEYS.WRITING_TIME).eraName).toBe('新纪元')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'project-1', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '第一章', worldbookId: 'project-1' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '你站在旧书店门外。' },
      { role: 'user', content: '我回想旧书店和铜钥匙。' }
    ]

    const records = [
      createMemoryCandidate({
        content: '旧书店在西街。',
        scope: 'project',
        scopeId: 'project-1',
        kind: 'project-fact',
        status: 'active'
      }),
      createMemoryCandidate({
        content: '玩家刚拿到铜钥匙。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'active'
      }),
      createMemoryCandidate({
        content: '其他作品记忆。',
        scope: 'project',
        scopeId: 'project-2',
        kind: 'project-fact',
        status: 'active'
      }),
      createMemoryCandidate({
        content: '待确认记忆。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'pending'
      })
    ]
    localStorage.setItem(STORAGE_KEYS.MEMORY_CANDIDATES, JSON.stringify(records))

    // Q3：respond 先提交 BeatPlan，再触发 memory_lookup，最后写正文。
    vi.mocked(runNarrativeAgentTurn)
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [{
          id: 'beat-plan-call',
          name: 'submit_narrative_beat_plan',
          arguments: { responseObligation: '回应玩家', causalSteps: ['承接', '发展'], revealOrChange: '变化', endCondition: '完成' }
        }]
      })
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [{
          id: 'memory-call-1',
          name: 'memory_lookup',
          arguments: {
            action: 'search',
            query: '旧书店 铜钥匙',
            filters: { scopes: ['project', 'session'] },
            limit: 4
          }
        }]
      })
      .mockResolvedValueOnce({ kind: 'final_ready', text: '旧书店的铜钥匙在掌心发凉。', calls: [] })

    await gameStore.generateAIResponse()

    const finalAgentRequest = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0]
    expect(finalAgentRequest.messages.map((message) => message.role)).toEqual([
      'system', 'system', 'system', 'assistant', 'user', 'assistant', 'tool'
    ])
    const memoryToolResult = finalAgentRequest.messages.find((message) => (
      message.role === 'tool' && message.content.includes('旧书店在西街。')
    ))
    expect(memoryToolResult.content).toContain('旧书店在西街。')
    expect(memoryToolResult.content).toContain('玩家刚拿到铜钥匙。')
    expect(memoryToolResult.content).not.toContain('其他作品记忆')
    expect(memoryToolResult.content).not.toContain('待确认记忆')
    expect(gameStore.lastMemoryContext).toBe('')
    expect(gameStore.lastMemoryRecall.source).toBe('narrative-tools')
    expect(gameStore.lastNarrativeAgentTrace).toMatchObject({
      toolRounds: 2,
      totalCalls: 2,
      calls: [
        expect.objectContaining({ tool: 'submit_narrative_beat_plan' }),
        expect.objectContaining({ tool: 'memory_lookup' })
      ]
    })

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = {
      id: 'project-ledger',
      name: 'Ledger World',
      entries: [{
        id: 'rule-1',
        name: '常驻规则',
        type: 'rule',
        content: '所有线索必须有代价。',
        keys: [],
        injection: { mode: 'constant' }
      }]
    }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '账本测试', worldbookId: 'project-ledger' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '你抵达钟楼下，发现门锁上有潮盐行会的旧印。' },
      { role: 'user', content: '我向林舟询问铜钥匙。' },
      { role: 'assistant', content: '林舟说铜钥匙曾被带进钟楼。' },
      { role: 'user', content: '我检查钟楼门锁。' },
      { role: 'assistant', content: '门锁仍然完好，但锁孔里留着新鲜铜屑。' },
      { role: 'user', content: '继续。' }
    ]

    localStorage.setItem(STORAGE_KEYS.MEMORY_CANDIDATES, JSON.stringify([
      createMemoryCandidate({
        content: '玩家已经拿到铜钥匙。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'active'
      })
    ]))

    vi.mocked(runNarrativeAgentTurn)
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [{
          id: 'beat-plan-call',
          name: 'submit_narrative_beat_plan',
          arguments: { responseObligation: '回应玩家', causalSteps: ['承接', '发展'], revealOrChange: '变化', endCondition: '完成' }
        }]
      })
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [
          {
            id: 'world-rule-call',
            name: 'world_lookup',
            arguments: { action: 'search', query: '常驻规则', limit: 3 }
          },
          {
            id: 'world-rule-call-repeat',
            name: 'world_lookup',
            arguments: { action: 'search', query: '常驻规则', limit: 3 }
          }
        ]
      })
      .mockResolvedValueOnce({ kind: 'final_ready', text: '核对规则后，钟楼方向传来一声闷响。', calls: [] })

    await gameStore.generateAIResponse()

    const sentMessages = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0].messages
    expect(sentMessages.length).toBeGreaterThan(3)
    expect(sentMessages[0].role).toBe('system')
    expect(sentMessages[1].role).toBe('system')
    expect(sentMessages[1].content).toContain('本轮作者注释')
    // 规划与正文隔离后，第三条 system 是场景约束，之后才是真实历史。
    expect(sentMessages[2].role).toBe('system')
    expect(sentMessages[2].content).toContain('作者原始要求与冻结行动权限优先')
    expect(sentMessages[3].role).toBe('assistant')
    expect(sentMessages.at(-1).role).toBe('tool')
    expect(sentMessages[0].content).toContain('所有线索必须有代价')
    expect(sentMessages[0].content).toContain(':::narration')
    expect(sentMessages[0].content).not.toContain('【写作上下文】')
    expect(sentMessages[0].content).not.toContain('【已确认记忆】')
    expect(sentMessages[0].content).not.toContain('【世界书：Ledger World】')

    const sources = new Set(gameStore.lastContextLedger.parts.map((part) => part.source))
    expect(sources.has('worldbook')).toBe(true)
    expect(sources.has('generation')).toBe(true)
    expect(sources.has('chat')).toBe(true)
    expect(sources.has('memory')).toBe(false)
    expect(gameStore.lastContextLedger.parts.every((part) => !Object.prototype.hasOwnProperty.call(part, 'content'))).toBe(true)
    expect(gameStore.lastContextLedger.parts.every((part) => part.preview.length <= 120)).toBe(true)
    expect(gameStore.lastNarrativeKernel).toMatchObject({
      schemaVersion: 1,
      projectId: 'project-ledger',
      sessionId: session.id
    })
    expect(gameStore.lastNarrativeKernel.blocks.map((block) => block.kind)).toEqual([
      'rules',
      'turn',
      'scene',
      'summary',
      'recent',
      'continuity',
      'style'
    ])
    expect(gameStore.lastNarrativeContextAudit).toMatchObject({
      schemaVersion: 1,
      mode: 'agent-tools',
      kernelRevision: gameStore.lastNarrativeKernel.revision,
      indexed: {
        counts: expect.objectContaining({ world: 1, memory: 1 })
      },
      tools: { rounds: 2, calls: 3 }
    })
    expect(gameStore.lastNarrativeContextAudit.queryPreview).toBe('继续。')
    expect(gameStore.lastContextLedger.parts.map((part) => part.partition)).toEqual(
      expect.arrayContaining(['kernel', 'summary', 'tool'])
    )
    expect(gameStore.lastContextLedger.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        source: 'generation',
        partition: 'tool',
        purpose: 'narrative-agent-runtime',
        chars: 0
      })
    ]))
    expect(gameStore.lastNarrativeContextAudit.tools).toMatchObject({
      retainedResults: 3,
      prunedResults: 0
    })
    const productionMetrics = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.NARRATIVE_PRODUCTION_METRICS)
    )
    expect(productionMetrics.events).toHaveLength(1)
    expect(productionMetrics.events[0]).toMatchObject({
      mode: 'continue',
      outcome: 'success',
      protocolOk: true,
      tools: {
        rounds: 2,
        calls: 3,
        evidenceCount: 3,
        errorCount: 0
      },
      cleanup: {
        renderSettled: true,
        requestReleased: true,
        loadingOwnerSettled: true
      }
    })
    expect(JSON.stringify(productionMetrics)).not.toContain('所有线索必须有代价')
    expect(JSON.stringify(productionMetrics)).not.toContain('secret-provider-key')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'project-1', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '钟楼调查', worldbookId: 'project-1' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '你来到旧书店门口，钟楼就在街角。' },
      { role: 'user', content: '我回想旧书店与铜钥匙的线索。' }
    ]

    const records = [
      createMemoryCandidate({
        id: 'mem-project-bookstore',
        content: '旧书店在西街尽头，是钟楼调查的起点。',
        scope: 'project',
        scopeId: 'project-1',
        kind: 'project-fact',
        status: 'active',
        confidence: 0.5,
        updatedAt: 5
      }),
      createMemoryCandidate({
        id: 'mem-session-key',
        content: '主角在钟楼顶层拿到了铜钥匙。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'active',
        confidence: 0.9,
        updatedAt: 10
      }),
      createMemoryCandidate({
        id: 'mem-session-unrelated',
        content: '潮盐行会在城门外集合。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'active',
        confidence: 0.9,
        updatedAt: 20
      }),
      createMemoryCandidate({
        id: 'mem-other-project',
        content: '另一部作品的旧书店线索。',
        scope: 'project',
        scopeId: 'project-2',
        kind: 'project-fact',
        status: 'active'
      }),
      createMemoryCandidate({
        id: 'mem-pending',
        content: '未确认：钟楼顶层还有密室。',
        scope: 'session',
        scopeId: session.id,
        kind: 'plot-event',
        status: 'pending'
      })
    ]
    localStorage.setItem(STORAGE_KEYS.MEMORY_CANDIDATES, JSON.stringify(records))

    vi.mocked(runNarrativeAgentTurn)
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [{
          id: 'memory-ranked-plan',
          name: 'submit_narrative_beat_plan',
          arguments: {
            responseObligation: '回应玩家',
            causalSteps: ['核对旧书店与铜钥匙'],
            revealOrChange: '记忆线索得到确认',
            endCondition: '人物把铜钥匙握在掌心'
          }
        }]
      })
      .mockResolvedValueOnce({
        kind: 'tool_calls',
        calls: [{
          id: 'memory-ranked-call',
          name: 'memory_lookup',
          arguments: {
            action: 'search',
            query: '旧书店 铜钥匙 钟楼',
            filters: { scopes: ['project', 'session'] },
            limit: 4
          }
        }]
      })
      .mockResolvedValueOnce({ kind: 'final_ready', text: '铜钥匙在掌心留下了温度。', calls: [] })

    await gameStore.generateAIResponse()

    const finalEvidence = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0].messages
      .filter((message) => message.role === 'tool')
      .map((message) => message.content)
      .join('\n')
    expect(finalEvidence).toContain('旧书店在西街尽头')
    expect(finalEvidence).toContain('钟楼顶层拿到了铜钥匙')
    expect(finalEvidence).not.toContain('另一部作品')
    expect(finalEvidence).not.toContain('未确认')
    expect(gameStore.lastNarrativeAgentTrace.calls.find((call) => call.tool === 'memory_lookup').itemIds).toEqual(expect.arrayContaining([
      'mem-project-bookstore',
      'mem-session-key'
    ]))
    expect(JSON.stringify(gameStore.lastContextLedger)).not.toContain('另一部作品')
    expect(JSON.stringify(gameStore.lastContextLedger)).not.toContain('未确认')
    expect(gameStore.lastContextLedger.parts.every((part) => part.preview.length <= 120)).toBe(true)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'project-1', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '空记忆会话', worldbookId: 'project-1' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '你抵达一座陌生的小城。' },
      { role: 'user', content: '我去找一间旧书店。' }
    ]

    // Q3：respond 先提交 BeatPlan 再写正文 —— mock 第一轮返回计划调用。
    vi.mocked(runNarrativeAgentTurn).mockResolvedValueOnce({
      kind: 'tool_calls',
      calls: [{
        id: 'beat-plan-call',
        name: 'submit_narrative_beat_plan',
        arguments: { responseObligation: '回应玩家', causalSteps: ['承接', '发展'], revealOrChange: '变化', endCondition: '完成' }
      }]
    })
    await gameStore.generateAIResponse()

    const directRequest = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0]
    expect(directRequest.messages).toHaveLength(5)
    expect(directRequest.messages.map((message) => message.role)).toEqual([
      'system', 'system', 'system', 'assistant', 'user'
    ])
    expect(directRequest.messages.every((message) => !message.content.includes('【已确认记忆】'))).toBe(true)
    const recall = gameStore.lastMemoryRecall
    expect(recall).not.toBeNull()
    expect(recall.includedCount).toBe(0)
    expect(recall.totalItems).toBe(0)
    expect(recall.source).toBe('narrative-tools')
    expect(gameStore.lastMemoryContext).toBe('')
    expect(vi.mocked(runNarrativeAgentTurn)).toHaveBeenCalledTimes(2)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'project-1', name: 'Alpha', entries: [] }
    const gameStore = useGameStore()
    gameStore.createSession({ title: '续接测试', worldbookId: 'project-1' })
    gameStore.messages = [
      { id: 'assist-1', role: 'assistant', content: '雨水沿着舷窗滑落。', timestamp: 1 }
    ]
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'assistant', content: '雨水沿着舷窗滑落。' }
    ]
    vi.mocked(runNarrativeAgentTurn).mockResolvedValue({
      kind: 'final_ready',
      text: '打湿了甲板上的缆绳。',
      calls: []
    })
    await gameStore.generateAIResponse({ intent: 'extend' })
    expect(gameStore.messages).toHaveLength(1)
    expect(gameStore.messages[0].id).toBe('assist-1')
    expect(Array.isArray(gameStore.messages[0].segments)).toBe(true)
    expect(gameStore.messages[0].segments).toHaveLength(2)
    expect(gameStore.messages[0].content).toContain('雨水沿着舷窗滑落。')
    expect(gameStore.messages[0].content).toContain('打湿了甲板上的缆绳。')

    // P0-2：第二次续写以第一次 extension turn 为父，形成 base → ext1 → ext2 祖先链。
    const firstExtensionTurnId = gameStore.lastCommittedTurnId
    vi.mocked(runNarrativeAgentTurn).mockResolvedValue({
      kind: 'final_ready',
      text: '缆绳尽头系着半枚铜扣。',
      calls: []
    })
    await gameStore.generateAIResponse({ intent: 'extend' })
    expect(gameStore.messages).toHaveLength(1)
    expect(gameStore.messages[0].segments).toHaveLength(3)
    const secondTurn = gameStore.turnRecords[gameStore.lastCommittedTurnId]
    expect(secondTurn.parentTurnId).toBe(firstExtensionTurnId)

    // GamePanel passes this exact shape. An extension turn points back to the
    // visible message through baseMessageId, but it must not bypass the
    // one-assistant-message import freeze.
    const collectMessage = gameStore.messages[0]
    const collectTurn = gameStore.findTurnByMessageId(collectMessage.id)
    expect(getExperienceTurnImportEligibility({
      turn: collectTurn,
      message: collectMessage,
      activeTurnIds: gameStore.currentBranchTurnIds()
    })).toBe('ineligible-turn')

    // Q2：SceneThread 软状态随生成构建，且随 pre/post 快照保存（第二次续写的 pre 快照应含首轮线程）。
    expect(gameStore.sceneThread).not.toBeNull()
    expect(gameStore.sceneThread.id).toMatch(/^scene_/)
    expect(secondTurn.preRuntimeSnapshot.sceneThread).not.toBeNull()
    // P1：快照瘦身 —— messages/chatHistory 不再随每个回合快照重复保存。
    expect(secondTurn.preRuntimeSnapshot.messages).toBeUndefined()
    expect(secondTurn.preRuntimeSnapshot.chatHistory).toBeUndefined()

    // P6-2/P6-3：applyBeatPlan 不把 currentObjective 覆盖成 revealOrChange（只进 establishedProgress）；
    // recentRepetitions 取 BeatPlan 的 avoidRepeats + 动作(action/result) + 功能细节滚动。
    gameStore.sceneThread.currentObjective = '查明铜扣来历'
    const mergedThread = gameStore.applyBeatPlanToSceneThread(gameStore.sceneThread, {
      responseObligation: '回应玩家',
      causalSteps: ['翻出日志', '核对编号'],
      revealOrChange: '铜扣与半年前失物对上',
      endCondition: '核对完成',
      characterMoves: [{ character: '陆晨曦', action: '翻阅日志', result: '翻出铜扣' }],
      functionalDetails: [{ detail: '铜扣内侧刻着编号' }],
      avoidRepeats: ['反复描述雨水']
    })
    expect(mergedThread.currentObjective).toBe('查明铜扣来历')
    expect(mergedThread.establishedProgress).toContain('铜扣与半年前失物对上')
    expect(mergedThread.recentRepetitions).toEqual(expect.arrayContaining([
      '反复描述雨水', '翻阅日志', '翻出铜扣', '铜扣内侧刻着编号'
    ]))

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
})

  it('opens seed worlds by looking up the overview and related entries on narrative init', async () => {
    const preset = seedWorldbookPresets[0]
    const worldStore = useWorldStore()
    worldStore.activeWorldbook = {
      id: 'seed-border',
      ...preset,
      worldDescription: `${preset.worldDescription}\n\n开场困境：${preset.openingHook}`,
      entries: preset.entries.map((entry, index) => ({
        id: `${preset.id}-${index}`,
        ...entry
      }))
    }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '暮湾开局', worldbookId: 'seed-border' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'user', content: '开始故事' }
    ]

    var seedEvidenceStep = 0
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async (request) => {
      if (request.tools?.length === 1 && request.tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'seed-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '打开暮湾故事',
              causalSteps: ['确认开场困境', '让第一项变化落地'],
              revealOrChange: '主角获得当前处境的第一个行动依据',
              endCondition: '主角看见进站的蒸汽车'
            }
          }]
        }
      }
      seedEvidenceStep += 1
      if (seedEvidenceStep === 1) {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'seed-overview',
            name: 'world_lookup',
            arguments: {
              action: 'search',
              query: worldStore.activeWorldbook.name,
              limit: 3
            }
          }]
        }
      }
      if (seedEvidenceStep === 2) {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'seed-related',
            name: 'world_lookup',
            arguments: {
              action: 'related',
              ids: [`worldbook:${worldStore.activeWorldbook.id}:overview`],
              limit: 6
            }
          }]
        }
      }
      return { kind: 'final_ready', text: '暮湾的第一班蒸汽车准时进站。', calls: [] }
    })

    await gameStore.generateAIResponse()

    const initRequest = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0]
    expect(initRequest.messages.length).toBeGreaterThan(3)
    expect(initRequest.messages.slice(0, 4).map((message) => message.role)).toEqual(['system', 'system', 'system', 'user'])
    const initToolEvidence = initRequest.messages.filter((message) => message.role === 'tool').map((message) => message.content).join('\n')
    expect(initToolEvidence).toContain('开场困境')
    expect(initToolEvidence).toContain('暮湾主城')
    expect(initToolEvidence).toContain('银藤学院')
    expect(initToolEvidence).toContain('北境灰墙')
    expect(initRequest.messages[0].content).not.toContain('【世界书：边境王国 · 雾潮暮湾】')
    expect(gameStore.lastWorldbookContext).toBeNull()
    expect(gameStore.lastNarrativeAgentTrace).toMatchObject({
      toolRounds: 3,
      totalCalls: 3
    })
  })

  it("appends and persists capped runtime events across save and load（合并4例）（合并4例）", async () => {
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '钟楼调查' })

    const event = gameStore.appendRuntimeEvent({
      type: 'turn',
      source: 'user',
      payload: { preview: '先去钟楼', hidden: false }
    })

    expect(event).not.toBeNull()
    expect(event.v).toBe(1)
    expect(event.branchId).toBe('main')
    expect(event.type).toBe('turn')
    expect(event.source).toBe('user')
    expect(event.payload.preview).toBe('先去钟楼')
    expect(gameStore.runtimeEvents).toHaveLength(1)

    gameStore.saveCurrentSession()
    gameStore.resetRuntimeState()
    expect(gameStore.runtimeEvents).toEqual([])

    gameStore.loadSession(session.id)
    expect(gameStore.runtimeEvents).toHaveLength(1)
    expect(gameStore.runtimeEvents[0].id).toBe(event.id)
    expect(gameStore.runtimeEvents[0].v).toBe(1)
    expect(gameStore.runtimeEvents[0].branchId).toBe('main')
    expect(gameStore.sessions[0].runtimeState.runtimeEvents).toHaveLength(1)
    expect(gameStore.sessions[0].runtimeState.runtimeEvents[0].payload.preview).toBe('先去钟楼')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_alpha', name: 'Alpha' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '钟楼调查' })

    for (let index = 0; index < 205; index += 1) {
      gameStore.appendRuntimeEvent({
        type: 'turn',
        source: 'user',
        payload: { preview: `evt-${index}` }
      })
    }

    expect(gameStore.runtimeEvents).toHaveLength(200)
    expect(gameStore.runtimeEvents[0].payload.preview).toBe('evt-5')
    expect(gameStore.runtimeEvents[199].payload.preview).toBe('evt-204')

    gameStore.saveCurrentSession()
    expect(gameStore.sessions[0].runtimeState.runtimeEvents).toHaveLength(200)
    expect(gameStore.sessions[0].runtimeState.runtimeEvents[199].payload.preview).toBe('evt-204')

    gameStore.resetRuntimeState()
    gameStore.loadSession(session.id)
    expect(gameStore.runtimeEvents).toHaveLength(200)
    expect(gameStore.runtimeEvents[0].payload.preview).toBe('evt-5')
    expect(gameStore.runtimeEvents[199].payload.preview).toBe('evt-204')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'project-1', name: 'Alpha', entries: [] }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '钟楼调查', worldbookId: 'project-1' })
    gameStore.chatHistory = [
      { role: 'system', content: '你是叙述者。' },
      { role: 'user', content: '继续。' }
    ]
    gameStore.runtimeEvents = []

    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks, baseMessages }) => {
      callbacks?.onChunk?.({ content: '暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: '暮湾钟楼仍然沉默。' })
      return { content: '暮湾钟楼仍然沉默。', baseMessages }
    })

    await gameStore.sendAction('先去钟楼')

    const sentMessages = vi.mocked(runNarrativeAgentTurn).mock.calls.at(-1)[0].messages
    expect(sentMessages).toBeDefined()

    const sources = gameStore.runtimeEvents.map((event) => event.source)
    expect(sources).toContain('user')
    expect(sources).toContain('assistant')

    const userEvent = gameStore.runtimeEvents.find((event) => event.source === 'user')
    const assistantEvent = gameStore.runtimeEvents.find((event) => event.source === 'assistant')
    expect(userEvent.type).toBe('turn')
    expect(userEvent.payload.preview).toBe('先去钟楼')
    expect(userEvent.payload.hidden).toBe(false)
    expect(assistantEvent.type).toBe('turn')
    expect(assistantEvent.payload.preview).toBe('暮湾钟楼仍然沉默。')
    expect(typeof assistantEvent.payload.messageIndex).toBe('number')

    // Generation prompt must remain sidecar-free (no runtime-event leakage).
    expect(sentMessages.every((message) => !message.content?.includes('runtime'))).toBe(true)

    const messageCountBeforeCancel = gameStore.messages.length
    vi.mocked(runNarrativeAgentTurn).mockImplementationOnce(async ({ signal }) => {
      return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason)
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      })
    })
    const cancelledGeneration = gameStore.generateAIResponse()
    gameStore.cancelNarrativeGeneration('test-cancel')
    await cancelledGeneration
    expect(gameStore.messages).toHaveLength(messageCountBeforeCancel)
    expect(gameStore.messages.some((message) => message?.isStreaming)).toBe(false)
    expect(gameStore.lastError).toBeNull()
    const productionMetrics = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.NARRATIVE_PRODUCTION_METRICS)
    )
    expect(productionMetrics.events.at(-1)).toMatchObject({
      outcome: 'cancelled',
      errorCode: 'NARRATIVE_AGENT_ABORTED',
      cleanup: {
        renderSettled: true,
        requestReleased: true,
        loadingOwnerSettled: true
      }
    })

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_history', name: 'History World' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '从历史进入', worldbookId: 'wb_history' })

    // Empty baseline before applying the history patch.
    expect(session.runtimeState.plotJournal).toEqual([])
    expect(session.runtimeState.runtimeEvents).toEqual([])
    expect(session.runtimeState.factionRelations).toEqual({})
    expect(session.runtimeState.worldMapState.currentScene).toBe('')

    const historyPatch = {
      historyNode: {
        id: 'hn_archive_w4',
        title: '雾税账册追溯',
        priorFacts: ['钟楼停摆'],
        unresolvedHooks: ['证人代价'],
        participants: ['苔娜'],
        entryIds: ['e_archive_w4'],
        mapBinding: { scene: '灯痕码头' },
        factionRelations: { 潮盐行会: -8 }
      }
    }

    // Apply the pure history-entry patch through the runtime's public mutations.
    const patches = consumePlayableWorldHistoryIntent(historyPatch)
    expect(patches).not.toBeNull()
    if (patches.historyNode) {
      gameStore.setHistoryNode(patches.historyNode)
    }
    if (patches.worldMapPatch) {
      gameStore.saveWorldMapState({ ...gameStore.worldMapState, ...patches.worldMapPatch })
    }
    if (patches.plotJournalEntry) {
      gameStore.appendPlotJournal(patches.plotJournalEntry)
    }
    if (patches.factionRelationsPatch) {
      for (const [name, value] of Object.entries(patches.factionRelationsPatch)) {
        gameStore.setFactionRelation(name, value)
      }
    }
    if (patches.runtimeEvent) {
      gameStore.appendRuntimeEvent(patches.runtimeEvent)
    }

    expect(gameStore.worldMapState.currentScene).toBe('灯痕码头')
    expect(gameStore.historyNode.id).toBe('hn_archive_w4')
    expect(gameStore.factionRelations).toEqual({ 潮盐行会: -8 })
    expect(gameStore.plotJournal).toHaveLength(1)
    expect(gameStore.plotJournal[0]).toMatchObject({
      participants: ['苔娜'],
      locations: ['灯痕码头'],
      unresolvedHooks: ['证人代价']
    })
    expect(gameStore.runtimeEvents).toHaveLength(1)
    expect(gameStore.runtimeEvents[0]).toMatchObject({
      type: 'display_event',
      source: 'runtime',
      payload: expect.objectContaining({
        kind: 'history-node-init',
        historyNodeId: 'hn_archive_w4',
        contextual: false
      })
    })

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_history_runtime', name: 'History Runtime' }

    const gameStore = useGameStore()
    const session = gameStore.createSession({ title: '历史运行时', worldbookId: 'wb_history_runtime' })
    const node = {
      id: 'hn_runtime_1',
      title: '河口封锁',
      participants: ['潮汐行会'],
      entryIds: ['entry-harbor'],
      unresolvedHooks: ['谁下达了封港令'],
      placeRef: { placeId: 'place:wb:map:harbor', name: '雾港' },
      mapBinding: { placeId: 'place:wb:map:harbor', scene: '雾港码头' }
    }

    gameStore.setHistoryNode(node)
    expect(gameStore.historyNode).toMatchObject(node)
    expect(gameStore.getRuntimeSnapshot().historyNode).toMatchObject(node)

    gameStore.loadSession(session.id)
    expect(gameStore.historyNode).toMatchObject(node)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_plain', name: 'Plain World' }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '普通进入', worldbookId: 'wb_plain' })

    const patches = consumePlayableWorldHistoryIntent({ historyNode: { id: '   ' } })
    expect(patches).toBeNull()

    // No history patch applied — runtime stays empty.
    expect(gameStore.plotJournal).toEqual([])
    expect(gameStore.runtimeEvents).toEqual([])
    expect(gameStore.factionRelations).toEqual({})
    expect(gameStore.worldMapState.currentScene).toBe('')

    vi.restoreAllMocks()

}

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const { createNarrativeSceneWorkflow } = await import('../services/agents/authoring/narrativeSceneWorkflow')
    const { buildNarrativeKernel } = await import('../services/agents/narrativeKernel')

    const kernel = buildNarrativeKernel({
      worldbook: { id: 'wb_intent', entries: [] },
      runtimeState: {},
      messages: [{ id: 'm-intent', role: 'user', content: '继续。' }],
      projectId: 'wb_intent',
      sessionId: 'session-intent',
      intentMode: 'continue'
    })
    expect(kernel.intentMode).toBe('continue')
    expect(JSON.stringify(kernel)).not.toContain('planningTranscript')

    const runTurn = vi.fn(async () => ({
      text: '潮水漫过台阶。',
      trace: { planningTranscript: [{ role: 'assistant', content: '内部规划' }] }
    }))
    const workflow = createNarrativeSceneWorkflow({ runTurn })
    const result = await workflow.run({
      task: { id: 'authoring.continue' },
      request: { target: { revision: 'doc-r1' }, intent: {} },
      context: { envelope: {} }
    })
    expect(runTurn).toHaveBeenCalledWith(expect.objectContaining({ intentMode: 'continue' }))
    expect(result.actions).toEqual([expect.objectContaining({ type: 'text-insert', content: '潮水漫过台阶。' })])
    expect(JSON.stringify(result)).not.toContain('planningTranscript')

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
    worldStore.activeWorldbook = { id: 'wb_bridge', name: 'Bridge World' }

    const gameStore = useGameStore()
    gameStore.createSession({ title: '桥接会话', worldbookId: 'wb_bridge' })
    gameStore.messages = []
    gameStore.chatHistory = [
      { role: 'system', content: '系统提示' },
      { role: 'user', content: '我推开钟楼的门。' }
    ]
    gameStore.resetAuthoringObserverRuntime()

    vi.mocked(runNarrativeAgentTurn).mockResolvedValueOnce({
      kind: 'final_ready',
      text: '潮水漫过台阶，林昭推开了门。',
      calls: [],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
    })

    await gameStore.generateAIResponse()

    const events = gameStore.getAuthoringObserverEvents()
    expect(events).toHaveLength(1)
    expect(String(events[0].documentRevision)).toMatch(/:doc-r\d+$/)
    const lastAssistant = [...gameStore.messages].reverse().find((message) => message.role === 'assistant')
    expect(events[0].text).toBe(String(lastAssistant?.cleanContent || lastAssistant?.content || '').trim())
    expect(Array.isArray(events[0].sourceRefs)).toBe(true)

    // Regex-derived state updates are deterministic parses, not AI extractions.
    gameStore.extractGoalState('目标：找到失踪的账册。')
    expect(gameStore.goals.at(-1)?.source).toBe('derived-parse')

    vi.restoreAllMocks()

}
})
  describe('authoring memory triggers', () => {
    it("emits the prose-commit trigger only after persistence succeeds（合并4例）", async () => {
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const worldStore = useWorldStore()
      worldStore.activeWorldbook = { id: 'wb_trigger', name: 'Trigger World' }

      const gameStore = useGameStore()
      gameStore.createSession({ title: '触发会话', worldbookId: 'wb_trigger' })
      gameStore.messages = []
      gameStore.chatHistory = [
        { role: 'system', content: '系统提示' },
        { role: 'user', content: '我推开钟楼的门。' }
      ]
      gameStore.resetAuthoringObserverRuntime()

      // 持久化失败路径：空正文直接返回，不发射任何触发。
      await gameStore.commitAuthoringProseResult({ text: '', sourceRefs: ['chapter:1'] })
      expect(gameStore.getAuthoringMemoryTriggerEvents()).toHaveLength(0)

      vi.mocked(runNarrativeAgentTurn).mockResolvedValueOnce({
        kind: 'final_ready',
        text: '林昭在钟楼顶层点起了灯。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      })

      await gameStore.generateAIResponse()

      const events = gameStore.getAuthoringMemoryTriggerEvents()
      expect(events.length).toBeGreaterThanOrEqual(1)
      const proseCommit = events.find((event) => event.type === 'prose-commit')
      expect(proseCommit).toBeTruthy()
      expect(String(proseCommit.revision)).toMatch(/:doc-r\d+$/)

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

try {
      const worldStore = useWorldStore()
      worldStore.activeWorldbook = { id: 'wb_book_mismatch', name: 'Mismatch World' }
      const gameStore = useGameStore()
      gameStore.createSession({ title: '书内提交', worldbookId: 'wb_book_mismatch' })
      gameStore.resetAuthoringObserverRuntime()

      // 页面以 selectedBookId 作为项目标识写入，而不是 active worldbook ID。
      const scheduleResult = gameStore.noteAuthoringTextCommit({
        text: '林昭答应在天亮前返回钟楼。',
        sourceRefs: ['chapter:ch-1'],
        revision: 'doc-r9',
        memoryProjectId: 'book-77',
        sessionId: gameStore.currentSessionId || ''
      })
      expect(scheduleResult.accepted).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 4600))

      const stored = listMemoryCandidates({ status: 'pending', scopeId: 'book-77' })
      expect(stored.length).toBeGreaterThanOrEqual(1)
      expect(stored[0].sourceRevision).toBe('doc-r9')
      expect(stored[0].derivedBy).toBe('prose-commit')
    } finally {
      // Cleanup below is shared with both success and failure paths.
    }

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const gameStore = useGameStore()
    gameStore.createSession({ title: '记住确认', worldbookId: 'wb_confirm' })
    gameStore.resetAuthoringObserverRuntime()
    const remembered = await gameStore.rememberAuthoringSelection({
      content: '林昭害怕密闭空间。',
      projectId: 'book-confirm',
      sourceRefs: ['chapter:ch-9'],
      sourceRevision: 'doc-r5'
    })
    expect(remembered.candidate).toMatchObject({
      status: 'pending',
      sourceRevision: 'doc-r5',
      sourceRefs: ['chapter:ch-9']
    })
    localStorage.setItem(
      STORAGE_KEYS.MEMORY_CANDIDATES,
      JSON.stringify([remembered.candidate])
    )
    const confirmed = confirmMemoryCandidate(remembered.candidate.id)
    expect(confirmed).toMatchObject({ status: 'active', authority: 'accepted' })

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

vi.useFakeTimers()
    try {
      const worldStore = useWorldStore()
      worldStore.activeWorldbook = { id: 'wb_gate', name: 'Gate World' }
      const gameStore = useGameStore()
      gameStore.createSession({ title: '门禁会话', worldbookId: 'wb_gate' })
      gameStore.resetAuthoringObserverRuntime()

      gameStore.setAuthoringMemoryAgentEnabled(false)
      const blocked = gameStore.noteAuthoringTextCommit({
        text: '关闭 Agent 后的正文提交。',
        sourceRefs: ['chapter:g1'],
        revision: 'doc-g1',
        memoryProjectId: 'book-gate'
      })
      expect(blocked).toMatchObject({ accepted: false, reason: 'agent-disabled' })
      await vi.advanceTimersByTimeAsync(5000)
      expect(listMemoryCandidates({ scopeId: 'book-gate' })).toHaveLength(0)

      gameStore.setAuthoringMemoryAgentEnabled(true)
      const allowed = gameStore.noteAuthoringTextCommit({
        text: '重新打开 Agent 后的正文提交，林昭答应了请求。',
        sourceRefs: ['chapter:g2'],
        revision: 'doc-g2',
        memoryProjectId: 'book-gate'
      })
      expect(allowed.accepted).toBe(true)
      await vi.advanceTimersByTimeAsync(5000)
      expect(listMemoryCandidates({ status: 'pending', scopeId: 'book-gate' }).length).toBeGreaterThanOrEqual(1)
    } finally {
      vi.useRealTimers()
    }

    vi.restoreAllMocks()

}
})

  it("keeps explicit remembers scoped to the provided project id（合并4例）", async () => {
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const gameStore = useGameStore()
    gameStore.createSession({ title: '显式记住', worldbookId: 'wb_other' })
    gameStore.resetAuthoringObserverRuntime()
    const result = await gameStore.rememberAuthoringSelection({
      content: '林昭害怕密闭空间。',
      projectId: 'book-42',
      sourceRefs: ['chapter:ch-2:r1']
    })
    expect(result.candidate).toMatchObject({ scopeId: 'book-42', status: 'pending' })

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

vi.useFakeTimers()
    try {
      const worldStore = useWorldStore()
      worldStore.activeWorldbook = { id: 'wb_boundary', name: 'Boundary World' }
      const gameStore = useGameStore()
      gameStore.createSession({ title: '边界会话', worldbookId: 'wb_boundary' })
      gameStore.resetAuthoringObserverRuntime()

      const first = await gameStore.noteAuthoringBoundary({
        scopeKey: 'chapter:old',
        text: '林昭在旧章节的最后一句正文。',
        sourceRefs: ['chapter:old'],
        revision: 'doc-old-1',
        memoryProjectId: 'book-b'
      })
      expect(first.handled).toBe(true)
      const duplicate = await gameStore.noteAuthoringBoundary({
        scopeKey: 'chapter:old',
        text: '林昭在旧章节的最后一句正文。',
        sourceRefs: ['chapter:old'],
        revision: 'doc-old-1',
        memoryProjectId: 'book-b'
      })
      expect(duplicate.handled).toBe(false)
      // boundary 必须真正执行：与后续 prose-commit 不同调度键，不会被取消。
      await vi.advanceTimersByTimeAsync(4500)
      const stored = listMemoryCandidates({ status: 'pending', scopeId: 'book-b' })
      expect(stored.length).toBe(1)
      expect(stored[0].sourceRevision).toBe('doc-old-1')
    } finally {
      vi.useRealTimers()
    }

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

vi.useFakeTimers()
    try {
      const worldStore = useWorldStore()
      worldStore.activeWorldbook = { id: 'wb_reset', name: 'Reset World' }
      const gameStore = useGameStore()
      gameStore.createSession({ title: '重置会话', worldbookId: 'wb_reset' })
      gameStore.resetAuthoringObserverRuntime()

      const handled = await gameStore.noteAuthoringBoundary({
        scopeKey: 'chapter:old',
        text: '旧章节的最后一句正文，等待边界派生。',
        sourceRefs: ['chapter:old'],
        revision: 'doc-old-9',
        memoryProjectId: 'book-reset'
      })
      expect(handled.handled).toBe(true)

      // 切换/重置会话：boundary 独立键任务也必须被取消。
      gameStore.resetAuthoringObserverRuntime()
      await vi.advanceTimersByTimeAsync(5000)
      expect(listMemoryCandidates({ scopeId: 'book-reset' })).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }

    vi.restoreAllMocks()

}
{

    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(runGenerationTask).mockReset()
    vi.mocked(runGenerationStreamTask).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockReset()
    vi.mocked(runNarrativeAgentTurn).mockImplementation(async ({ tools }) => {
      if (tools?.length === 1 && tools[0]?.name === 'submit_narrative_beat_plan') {
        return {
          kind: 'tool_calls',
          calls: [{
            id: 'default-beat-plan',
            name: 'submit_narrative_beat_plan',
            arguments: {
              responseObligation: '回应玩家',
              causalSteps: ['承接当前动作'],
              revealOrChange: '当前动作产生可观察后果',
              endCondition: '人物确认眼前的结果'
            }
          }],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
        }
      }
      return {
        kind: 'final_ready',
        text: '暮湾钟楼仍然沉默。',
        calls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })
    vi.mocked(runGenerationStreamTask).mockImplementation(async ({ callbacks }) => {
      callbacks?.onChunk?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      callbacks?.onComplete?.({ content: ':::narration\n暮湾钟楼仍然沉默。' })
      return { content: ':::narration\n暮湾钟楼仍然沉默。' }
    })
    vi.spyOn(console, 'debug').mockImplementation(() => {})

const gameStore = useGameStore()
      gameStore.createSession({ title: '撤销会话', worldbookId: 'wb_undo' })
      gameStore.resetAuthoringObserverRuntime()

      await gameStore.handleAuthoringProseUndo({
        sourceRefs: ['chapter:1:node:7'],
        revision: 'rev-3'
      })
      const events = gameStore.getAuthoringMemoryTriggerEvents()
      expect(events.some((event) => event.type === 'invalidation')).toBe(true)

    vi.restoreAllMocks()

}
})

    it('persists observer provenance and publishes the normalized settled contract', async () => {
      localStorage.clear()
      setActivePinia(createPinia())
      vi.useFakeTimers()
      const gameStore = useGameStore()
      const settled = []
      const unsubscribe = gameStore.subscribeAuthoringObserverResults((payload) => settled.push(payload))
      try {
        gameStore.resetAuthoringObserverRuntime()
        const receipt = await gameStore.commitAuthoringProseResult({
          text: '林昭信任顾远。随后发现密道。',
          sourceRefs: ['chapter:chapter-observer:unit:unit-observer'],
          memoryProjectId: 'book-observer',
          documentId: 'document-observer',
          chapterId: 'chapter-observer',
          unitId: 'unit-observer',
          unitRevision: 7,
          sourceDocumentRevision: 'source-r21'
        })

        await vi.advanceTimersByTimeAsync(4500)

        const event = gameStore.getAuthoringDerivedState()
          .find((item) => item.kind === 'event' && item.documentId === 'document-observer')
        expect(event).toMatchObject({
          schemaVersion: 1,
          derivedAt: expect.any(Number),
          documentId: 'document-observer',
          projectId: 'book-observer',
          chapterId: 'chapter-observer',
          unitId: 'unit-observer',
          unitRevision: 7,
          documentRevision: 'source-r21',
          status: 'applied',
          target: {
            type: 'document',
            id: 'document-observer',
            projectId: 'book-observer',
            documentId: 'document-observer',
            chapterId: 'chapter-observer',
            unitId: 'unit-observer',
            unitRevision: 7,
            revision: expect.stringMatching(/^document-observer:doc-r\d+$/),
            sourceDocumentRevision: 'source-r21'
          },
          provenance: expect.objectContaining({
            schemaVersion: 1,
            derivedAt: expect.any(Number),
            documentId: 'document-observer',
            documentRevision: 'source-r21'
          })
        })
        expect(event.provenance.target).toEqual(event.target)
        expect(gameStore.getAuthoringDerivedState()).toContainEqual(expect.objectContaining({
          kind: 'relation',
          subject: '林昭',
          object: '顾远',
          subjectId: '',
          objectId: '',
          status: 'candidate',
          identityStatus: 'unresolved',
          documentId: 'document-observer'
        }))
        expect(settled).toContainEqual(expect.objectContaining({
          status: 'completed',
          key: 'document-observer:unit:unit-observer',
          target: event.target,
          result: expect.objectContaining({ status: 'completed', target: event.target }),
          error: null
        }))
        expect(receipt.observerSchedule.scheduleKey).toBe('document-observer:unit:unit-observer')
      } finally {
        unsubscribe()
        gameStore.resetAuthoringObserverRuntime()
        vi.useRealTimers()
      }
    })
  })
})
