import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useAuthoringQuickWordCatalog } from '../composables/useAuthoringQuickWordCatalog.js'
import { mount } from '@vue/test-utils'
import AuthoringSceneRail from '../components/authoring/AuthoringSceneRail.vue'
import AuthoringRehearsalScene from '../components/authoring/AuthoringRehearsalScene.vue'
import AuthoringOutlinePanel from '../components/authoring/AuthoringOutlinePanel.vue'
import AuthoringInspectorDetail from '../components/authoring/AuthoringInspectorDetail.vue'
import AuthoringExceptionReview from '../components/authoring/AuthoringExceptionReview.vue'
import AuthoringMemoryReview from '../components/authoring/AuthoringMemoryReview.vue'
import AuthoringMemoryNotice from '../components/authoring/AuthoringMemoryNotice.vue'
import AuthoringSceneCuration from '../components/authoring/AuthoringSceneCuration.vue'
import AuthoringSceneCurationPreview from '../components/authoring/AuthoringSceneCurationPreview.vue'
import {
  createAuthoringInspectorState,
  openAuthoringInspectorDetail,
  returnFromAuthoringInspectorDetail,
  toggleAuthoringInspectorDual
} from '../services/authoring/authoringInspectorRoute.js'
import { buildAuthoringCaretContext, buildAuthoringSettingContext, extractAuthoringCaretWindow } from '../services/authoring/authoringSettingContext.js'
import { deriveAuthoringSceneClues, recognizeAuthoringSceneMentions } from '../services/agents/authoring/authoringSceneRecognition.js'
import { normalizeWritingAnnotation } from '../services/writing/writingAnnotations.js'
import { resolveWritingWorldbookReference } from '../services/writing/writingWorldbookReferences.js'
import { buildWritingWorldbookMentions } from '../services/writing/writingWorldbookMentions.js'
import { createWritingDocument } from '../services/writing/writingDocumentSchema.js'
import {
  buildWorldbookQuickWords,
  resolveAuthoringQuickWordPrefix,
  resolveAuthoringQuickWordSuggestions
} from '../services/authoring/authoringQuickWords.js'
import { buildAuthoringSceneLocationProjection } from '../services/agents/authoring/authoringSceneLocationProjection.js'

// worldbook scene closure Task 8：左侧“当前场”稿件原生索引契约。
// 标题 当前场；无逐人 行动者/对象 按钮；单一 调整 动作；
// 投影状态四态；最多四人 + 一条未决事件后收 +N；无 pill / 横滚。

function makeProjection(overrides = {}) {
  return {
    schemaVersion: 2,
    projectId: 'book-1',
    chapterId: 'chapter-9',
    revision: 'rev-1',
    activeUnitId: 'unit-b',
    worldbookId: 'wb-1',
    worldbookStatus: 'bound',
    anchorStatus: 'explicit',
    viewpointCharacter: { id: 'char_lina', name: '莉娜' },
    activeActor: null,
    dialogueTarget: { id: 'char_collector', name: '收债人' },
    location: { id: 'place-tax-office', name: '旧港税务所', region: '北海联邦 · 旧港' },
    time: { id: 'time_crisis', label: '危机纪元 227年 9月 15日' },
    presentCharacters: [
      { id: 'char_lina', name: '莉娜' },
      { id: 'char_edgar', name: '艾德加' }
    ],
    activeRelations: [],
    unresolvedEvents: [
      { id: 'event-seal', label: '伪造印章的来源', sourceRefs: ['plot-journal:j2'] }
    ],
    emergenceCandidates: [],
    unreadChanges: { characters: 0, location: 0, time: 0, events: 1, emergence: 0 },
    sourceRefs: [],
    ...overrides
  }
}

function mountRail(projection = makeProjection(), props = {}) {
  return mount(AuthoringSceneRail, {
    props: { projection, ...props }
  })
}

describe('authoring scene rail', () => {
  it('emits author edits, history requests and scene selections', async () => {
    const outline = mount(AuthoringOutlinePanel, {
      props: {
        projectFilter: 'causes',
        projectNodes: [
          { id: 'project-a', title: '人物线节点', intent: '莉娜决定追查。', status: 'drafted', chapterRefs: ['chapter-9'], explorationRefs: [{ documentId: 'exp-1', role: 'alternative', state: 'proposed' }] },
          { id: 'project-b', title: '无关节点', intent: '港口下雨。', status: 'drafted', chapterRefs: [] }
        ],
        projectEdges: [{ id: 'edge-a', kind: 'causes', fromNodeId: 'project-a', toNodeId: 'missing-node' }],
        projectConflicts: [{ fingerprint: '冲突节点::同一内容', title: '冲突节点', occurrences: [{ chapterId: 'chapter-9' }] }],
        chapters: [{ id: 'chapter-9', title: '石柱下的星图' }],
        explorations: [{ id: 'exp-1', title: '税务所的另一种入口' }]
      }
    })
    expect(outline.findAll('.authoring-outline-row.is-project')).toHaveLength(1)
    expect(outline.text()).toContain('人物线节点')
    expect(outline.text()).not.toContain('无关节点')
    expect(outline.text()).not.toContain('当前只读')
    expect(outline.text()).toContain('冲突节点')
    const sourceChapter = outline.find('.authoring-outline-conflict-chapters button')
    expect(sourceChapter.text()).toBe('第一章 石柱下的星图')
    await sourceChapter.trigger('click')
    expect(outline.emitted('open-project-chapter')?.[0]).toEqual(['chapter-9'])
    await outline.find('.authoring-outline-row.is-project').trigger('click')
    expect(outline.get('.is-project-detail textarea[aria-label="大纲内容"]').element.value).toBe('莉娜决定追查。')
    expect(outline.find('.is-project-detail').text()).toContain('已移除节点')
    expect(outline.find('.is-project-detail').text()).toContain('税务所的另一种入口')
    const projectLinks = outline.findAll('.authoring-outline-project-links button')
    expect(projectLinks).toHaveLength(2)
    await projectLinks[0].trigger('click')
    await projectLinks[1].trigger('click')
    expect(outline.emitted('open-project-chapter')?.at(-1)).toEqual(['chapter-9'])
    expect(outline.emitted('open-project-exploration')?.[0]).toEqual(['exp-1'])
    expect(outline.find('.is-project-detail').exists()).toBe(true)

    const dangling = mount(AuthoringOutlinePanel, {
      props: {
        dual: true,
        projectNodes: [{
          id: 'dangling', title: '残留引用', intent: '等待整理。', status: 'planned',
          chapterRefs: ['missing-chapter'],
          explorationRefs: [{ documentId: 'missing-exploration', state: 'proposed' }]
        }]
      }
    })
    await dangling.find('.authoring-outline-row.is-project').trigger('click')
    const danglingLinks = dangling.findAll('.authoring-outline-project-links button')
    expect(danglingLinks).toHaveLength(2)
    expect(danglingLinks.every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    expect(dangling.text()).toContain('引用已失效')
    await danglingLinks[0].trigger('click')
    await danglingLinks[1].trigger('click')
    expect(dangling.emitted('open-project-chapter')).toBeUndefined()
    expect(dangling.emitted('open-project-exploration')).toBeUndefined()

    const memoryNotice = mount(AuthoringMemoryNotice, {
      props: { notice: { text: '已安静提取候选', count: 1, reviewable: false } }
    })
    expect(memoryNotice.find('button').exists()).toBe(false)
    await memoryNotice.setProps({ notice: { text: '有 1 条记忆冲突待确认', count: 1, reviewable: true } })
    await memoryNotice.find('button').trigger('click')
    expect(memoryNotice.emitted('review')).toHaveLength(1)

    const staleDetail = mount(AuthoringInspectorDetail, {
      props: { detail: { kind: 'character', id: 'missing-character' }, model: null }
    })
    expect(staleDetail.text()).toContain('这条详情已不在当前场')
    const staleActions = staleDetail.findAll('.writing-inspector-detail__actions button')
    expect(staleActions.length).toBeGreaterThan(0)
    expect(staleActions.every((button) => button.attributes('disabled') !== undefined)).toBe(true)

    const activeDetail = mount(AuthoringInspectorDetail, {
      props: {
        detail: { kind: 'character', id: 'character-1' },
        model: { id: 'character-1', name: '莉娜', sections: [] }
      }
    })
    await activeDetail.find('.writing-inspector-detail__actions button').trigger('click')
    expect(activeDetail.emitted('set-actor')?.[0]).toEqual(['character-1'])

    const locationBridge = buildAuthoringSceneLocationProjection({
      projectId: 'book-1',
      chapterId: 'chapter-9',
      writingUnitId: 'unit-b',
      location: { id: 'place-tax-office', name: '旧港税务所' },
      worldbook: {
        id: 'wb-1', name: '雾港纪事', entries: [{
          id: 'place-tax-office', type: 'location', name: '旧港税务所',
          mapBinding: { status: 'confirmed', placeId: 'place:tax-office', mapAssetId: 'map-mist', x: 18, y: 29 },
          metadata: { place: { parentRef: { targetName: '北海联邦 · 旧港' }, relations: [{ type: 'adjacent', targetName: '钟楼广场' }] } }
        }]
      }
    })
    expect(locationBridge).toMatchObject({
      availability: 'ready', sourceRef: 'worldbook-entry:place-tax-office',
      mapStatus: 'confirmed', mapStatusLabel: '已落图', placeId: 'place:tax-office'
    })
    expect(locationBridge.mapRoute.query).toMatchObject({
      bookId: 'book-1', worldbookId: 'wb-1', entryId: 'place-tax-office', placeId: 'place:tax-office'
    })
    expect(JSON.stringify(locationBridge)).not.toContain('"x":18')
    expect(JSON.stringify(locationBridge)).not.toContain('"y":29')
    const locationDetail = mount(AuthoringInspectorDetail, {
      props: {
        detail: { kind: 'location', id: 'place-tax-office' },
        model: { id: 'place-tax-office', name: '旧港税务所', sections: [], locationBridge }
      }
    })
    expect(locationDetail.get('[data-test="scene-location-map-bridge"]').text()).toContain('已落图')
    expect(locationDetail.text()).toContain('相邻 钟楼广场')
    await locationDetail.get('[data-test="scene-location-map-bridge"] button').trigger('click')
    expect(locationDetail.emitted('open-map')?.[0]).toEqual([{ kind: 'location', id: 'place-tax-office' }])
    expect(locationDetail.find('.writing-inspector-detail__actions button').text()).toBe('查看世界书地点')

    const unboundLocation = buildAuthoringSceneLocationProjection({
      projectId: 'book-1', location: { id: 'place-unbound' },
      worldbook: { id: 'wb-1', entries: [{ id: 'place-unbound', type: 'location', name: '孤塔' }] }
    })
    expect(unboundLocation).toMatchObject({ mapStatus: 'unbound', mapStatusLabel: '未落图', canOpenMap: true })

    const exceptionReview = mount(AuthoringExceptionReview, {
      props: {
        open: true,
        exceptions: [{ id: 'exception-1', reason: 'locked-conflict', summary: '正文与锁定设定不一致。' }]
      }
    })
    await exceptionReview.find('.authoring-exception-review__dismiss').trigger('click')
    expect(exceptionReview.emitted('close')).toHaveLength(1)
    expect(exceptionReview.find('.authoring-exception-review').exists()).toBe(false)

    const memoryReview = mount(AuthoringMemoryReview, {
      props: {
        open: true,
        candidates: [{ id: 'memory-1', content: '旧港税务所已经关闭。', conflictsWith: ['memory-0'] }]
      }
    })
    await memoryReview.find('[data-action="merge-candidate"]').trigger('click')
    expect(memoryReview.emitted('merge')?.[0]).toEqual(['memory-1'])

    const curation = mount(AuthoringSceneCuration, {
      props: {
        draft: {
          unitId: 'unit-1', presentCharacterIds: [], viewpointCharacterId: '', locationId: '',
          time: { label: '', period: '' }
        },
        worldbookStatus: 'bound',
        characterCandidates: [
          { id: 'char-lina', name: '莉娜' },
          { id: 'char-edgar', name: '艾德加' }
        ],
        locationCandidates: [
          { id: 'place-port', name: '旧港' },
          { id: 'place-tower', name: '孤塔' }
        ]
      }
    })
    await curation.find('.scene-curation__person-toggle').trigger('click')
    expect(curation.text()).toContain('设为在场')
    await curation.find('.scene-curation__candidate-actions .is-current').trigger('click')
    const selectedDraft = curation.emitted('update-draft')?.at(-1)?.[0]
    expect(selectedDraft.presentCharacterIds).toEqual(['char-lina'])
    await curation.setProps({ draft: selectedDraft })
    await curation.find('.scene-curation__viewpoint').trigger('click')
    expect(curation.emitted('update-draft')?.at(-1)?.[0]).toMatchObject({
      presentCharacterIds: ['char-lina'],
      viewpointCharacterId: 'char-lina'
    })
    const updateCountBeforeRunIntent = curation.emitted('update-draft')?.length
    await curation.findAll('.scene-curation__person-toggle')[1].trigger('click')
    let characterScopeButtons = curation.findAll('.scene-curation__people .scene-curation__scope-btn')
    await characterScopeButtons.find((button) => button.text() === '让他下一段入场').trigger('click')
    await characterScopeButtons.find((button) => button.text() === '仅带入本次推演').trigger('click')
    await curation.find('.scene-curation__option').trigger('click')
    const locationScopeButtons = curation.findAll('.scene-curation__options .scene-curation__scope-btn')
    await locationScopeButtons.find((button) => button.text() === '下一段转到这里').trigger('click')
    expect(curation.emitted('run-intent')).toEqual([
      [{ mode: 'next-passage', entityKind: 'character', entityId: 'char-edgar' }],
      [{ mode: 'run-only', entityKind: 'character', entityId: 'char-edgar' }],
      [{ mode: 'next-passage', entityKind: 'location', entityId: 'place-port' }]
    ])
    expect(curation.emitted('update-draft')).toHaveLength(updateCountBeforeRunIntent)
    expect(curation.get('[data-test=curation-save]').text()).toBe('保存')
    expect(curation.text()).not.toContain('保存并推演')
    expect(curation.find('[role="listbox"]').exists()).toBe(false)
    expect(curation.find('.scene-curation__person-toggle').text()).toContain('在场')
    const runIntentCountAtCapacity = curation.emitted('run-intent')?.length
    await curation.setProps({
      draft: {
        ...selectedDraft,
        presentCharacterIds: Array.from({ length: 8 }, (_, index) => `character-${index}`),
        viewpointCharacterId: ''
      },
      characterCandidates: [{ id: 'character-ninth', name: '第九人' }]
    })
    await curation.find('.scene-curation__person-toggle').trigger('click')
    await curation.findAll('.scene-curation__people .scene-curation__scope-btn')
      .find((button) => button.text() === '让他下一段入场').trigger('click')
    expect(curation.emitted('run-intent')).toHaveLength(runIntentCountAtCapacity)
    expect(curation.text()).toContain('在场人物最多 8 位，请先移除一位。')
    await curation.setProps({ draft: { ...selectedDraft, originAxis: 'worldbook-mismatch' } })
    expect(curation.text()).toContain('来自旧世界书')

    const curationDetail = mount(AuthoringInspectorDetail, {
      props: {
        detail: { kind: 'scene-edit', id: 'unit-1' },
        curation: selectedDraft,
        worldbookStatus: 'bound',
        characterCandidates: [{ id: 'char-edgar', name: '艾德加' }],
        locationCandidates: []
      }
    })
    await curationDetail.find('.scene-curation__person-toggle').trigger('click')
    await curationDetail.findAll('.scene-curation__scope-btn')
      .find((button) => button.text() === '让他下一段入场').trigger('click')
    expect(curationDetail.emitted('run-intent')?.[0]).toEqual([{
      mode: 'next-passage', entityKind: 'character', entityId: 'char-edgar'
    }])

    const preview = mount(AuthoringSceneCurationPreview, {
      props: {
        draft: { ...selectedDraft, presentCharacterIds: ['char-lina', 'char-edgar'], locationId: 'place-tower' },
        baseline: { ...selectedDraft, locationId: 'place-port' },
        characterCandidates: [{ id: 'char-lina', name: '莉娜' }, { id: 'char-edgar', name: '艾德加' }],
        locationCandidates: [{ id: 'place-port', name: '旧港' }, { id: 'place-tower', name: '孤塔' }]
      }
    })
    expect(preview.text()).toContain('人物、地点与时间')
    expect(preview.text()).toContain('莉娜→莉娜、艾德加')
    expect(preview.text()).toContain('旧港→孤塔')
    expect(preview.text()).toContain('在右侧保存这些调整')
  })

  it('keeps contextual setting selection bounded and restores the inspector', async () => {
    const worldbook = {
      id: 'wb-1',
      entries: [
        { id: 'char_lina', name: '莉娜', type: 'character', content: '旧港调查员。', keys: ['莉娜'], metadata: { updatedAt: 12 } },
        { id: 'place-tax-office', name: '旧港税务所', type: 'location', content: '废弃的税务大厅。', keys: ['税务所'] },
        { id: 'rule-1', name: '魔法代价', type: 'rule', content: '每次施法都会遗失记忆。', keys: ['施法'] },
        ...Array.from({ length: 30 }, (_, index) => ({ id: `extra-${index}`, name: `背景${index}`, type: 'lore', content: '无关背景。' }))
      ]
    }
    const document = { content: [{ attrs: { unitId: 'u1' }, content: [
      { attrs: { nodeId: 'n1' }, text: '莉娜进入税务所。' },
      { attrs: { nodeId: 'n2' }, text: '门外一片寂静。' },
      { attrs: { nodeId: 'n3' }, text: '她想起施法的代价。' },
      { attrs: { nodeId: 'n4' }, text: '旧港税务所尚在前方。' }
    ] }] }
    const caretContext = buildAuthoringCaretContext(document, { nodeId: 'n4', cursorLocalOffset: 1 })
    const context = buildAuthoringSettingContext({ worldbook, document, caretContext, sceneProjection: makeProjection(), limit: 12 })
    expect(context.total).toBeLessThanOrEqual(12)
    expect(context.groups[0]).toMatchObject({ key: 'paragraph', label: '当前文本块', items: [{ id: 'place-tax-office' }] })
    expect(context.groups.flatMap((group) => group.items.map((item) => item.id))).toEqual(['place-tax-office', 'rule-1'])
    expect(context.groups.flatMap((group) => group.items.map((item) => item.id))).not.toContain('extra-20')

    const caretText = extractAuthoringCaretWindow({
      currentNodeText: '莉娜停在门口。很远的段落才提到旧港税务所。', cursorLocalOffset: 2
    }, { before: 4, after: 4 })
    expect(caretText).toBe('莉娜')
    const localDocument = { content: [{ attrs: { unitId: 'u2' }, content: [{ attrs: { nodeId: 'local' }, text: '莉娜停在门口。很远的段落才提到旧港税务所。' }] }] }
    const localCaret = buildAuthoringCaretContext(localDocument, { nodeId: 'local', cursorLocalOffset: 2 })
    const caretIds = buildAuthoringSettingContext({ worldbook, document: localDocument, caretContext: localCaret }).groups
      .flatMap((group) => group.items.map((item) => item.id))
    expect(caretIds).toContain('char_lina')
    expect(caretIds).toContain('place-tax-office')

    const clueWorld = { id: 'wb-clue', entries: [
      { id: 'books', type: 'location', name: '钟表街书屋' },
      { id: 'well', type: 'location', name: '北坡四号井' },
      { id: 'school', type: 'organization', name: '圣吉莫教会学校' },
      { id: 'lina', type: 'character', name: '莉娜' },
      { id: 'fork', type: 'item', name: '纯银音叉' },
      { id: 'fire', type: 'event', name: '旧港大火' },
      { id: 'law', type: 'rule', name: '禁火令' },
      { id: 'map', type: 'source', name: '码头手册' }
    ] }
    const hint = (blocks, anchor = {}) => deriveAuthoringSceneClues({
      unitId: 'live-unit', sceneBlocks: blocks.map(text => ({ text }))
    }, clueWorld, { worldbookId: 'wb-clue', ...anchor }).location
    expect(hint(['他走进钟表街的书屋。'])).toMatchObject({ id: 'books', name: '钟表街书屋', located: true })
    expect(hint(['老板低头数着书。', '他走进钟表街的书屋。'])).toMatchObject({ distance: 1, id: 'books' })
    expect(hint(['他想起北坡四号井，也想起钟表街书屋。'])).toBeNull()
    expect(hint(['他走进书房。'])).toMatchObject({ id: '', name: '书房' })
    expect(hint(['他走进圣吉莫教会学校。'])).toMatchObject({ id: '', relatedEntryId: 'school', name: '圣吉莫教会学校' })
    expect(hint(['他走进钟表街的书屋。'], { anchorStatus: 'explicit', location: { id: 'well', name: '北坡四号井' } })).toBeNull()
    expect(hint(['他走进钟表街的书屋。'], { anchorStatus: 'worldbook-mismatch' })).toBeNull()
    const allClues = deriveAuthoringSceneClues({
      unitId: 'live-unit',
      sceneBlocks: [{ text: '莉娜拿起银音叉，读了码头手册，随后谈起圣吉莫教会学校、旧港大火和禁火令。' }]
    }, clueWorld, { worldbookId: 'wb-clue' })
    expect(new Set(allClues.related.map(clue => clue.kind))).toEqual(new Set(['character', 'item', 'event', 'rule', 'organization', 'source']))
    expect(allClues.location).toBeNull()
    const sceneLines = { unitId: 'live-unit', sceneBlocks: [
      { text: '他想起昨日的傍晚，也提到北坡四号井。' },
      { text: '清晨，莉娜拿起银音叉，走进钟表街的书屋。' }
    ] }
    const sceneClues = deriveAuthoringSceneClues(sceneLines, clueWorld, { worldbookId: 'wb-clue' })
    expect(sceneClues.time).toMatchObject({ name: '清晨' })
    expect(sceneClues.location).toMatchObject({ name: '钟表街书屋' })
    expect(sceneClues.people.map(person => person.name)).toEqual(['莉娜'])
    expect(deriveAuthoringSceneClues(sceneLines, clueWorld, {
      worldbookId: 'wb-clue', time: { label: '暮时' }, presentCharacters: [{ id: 'lina', name: '莉娜' }]
    })).toMatchObject({ time: null, people: [] })
    const projectionWithClues = makeProjection({ time: null, location: null, presentCharacters: [], viewpointCharacter: null, dialogueTarget: null })
    const clueRail = mount(AuthoringSceneRail, { props: { projection: projectionWithClues, sceneClues } })
    try {
      expect(clueRail.get('.scene-rail__status').text()).toBe('钟表街书屋（线索）')
      expect(clueRail.text()).not.toContain('相关：')
      await clueRail.get('.scene-rail__toggle').trigger('click')
      const rows = clueRail.get('.scene-rail__expanded').text()
      for (const label of ['清晨（线索）', '莉娜（线索）', '钟表街书屋（线索）']) expect(rows).toContain(label)
      expect(clueRail.find('.scene-rail__status').exists()).toBe(false)
    } finally { clueRail.unmount() }

    expect(recognizeAuthoringSceneMentions({
      blocks: [{ text: '他走进圣吉莫教会学校。' }], worldbook: clueWorld
    })).toEqual([])


    const scopedDocument = { content: [
      { attrs: { unitId: 'previous-scene' }, content: [{ attrs: { nodeId: 'old' }, text: '税务所还开着。' }] },
      { attrs: { unitId: 'current-scene' }, content: [
        { attrs: { nodeId: 'one' }, text: '施法之后，北门仍关闭。' },
        { attrs: { nodeId: 'two' }, text: '艾德加守在灰塔，港口关闭。' },
        { attrs: { nodeId: 'three' }, text: '背景20发生在后面。' }
      ] }
    ] }
    worldbook.entries.push(
      { id: 'person', name: '艾德加', type: 'character' },
      { id: 'gate', name: '北门', type: 'location' },
      { id: 'tower-a', name: '灰塔', type: 'location' },
      { id: 'tower-b', name: '灰塔', type: 'organization' },
      { id: 'port', name: '港口', type: 'location' },
      { id: 'always', name: '用第一人称', type: 'style', injection: { mode: 'constant' } }
    )
    const options = { sceneAnchors: [{ id: 'next', unitId: 'current-scene' }] }
    const includeEntry = entry => entry.type !== 'character'
    const idsFor = state => state.groups.flatMap(group => group.items.map(item => item.id))
    const current = (selection, extra = {}) => buildAuthoringSettingContext({
      worldbook, document: scopedDocument, includeEntry,
      caretContext: buildAuthoringCaretContext(scopedDocument, selection, options), ...extra
    })
    expect(idsFor(current({ nodeId: 'one', cursorLocalOffset: 0 }))).toEqual(['rule-1', 'gate', 'always'])
    expect(current({ nodeId: 'two', cursorLocalOffset: 0 }).groups.map(group => group.key)).toEqual(['paragraph', 'nearby', 'ambiguous', 'constraints'])
    expect(idsFor(current({ nodeId: 'two', cursorLocalOffset: 0 }))).toEqual(['port', 'gate', 'rule-1', 'tower-a', 'tower-b', 'always'])
    const across = current({ startNodeId: 'one', endNodeId: 'two', selectionLocalStart: 5, selectionLocalEnd: 9, empty: false })
    expect(idsFor(across)).toEqual(['gate', 'tower-a', 'tower-b', 'always'])
    const crossScene = { startNodeId: 'old', endNodeId: 'two', selectionLocalStart: 0, selectionLocalEnd: 8, empty: false }
    expect(buildAuthoringCaretContext(scopedDocument, crossScene)).toMatchObject({ unitId: 'current-scene', nodeId: 'two' })
    expect(buildAuthoringCaretContext(scopedDocument, { ...crossScene, focusNodeId: 'old' })).toMatchObject({ unitId: 'previous-scene', nodeId: 'old' })
    expect(buildAuthoringCaretContext(scopedDocument, { nodeId: 'one', hasExplicitPosition: false })).toMatchObject({ unitId: '', blocks: [] })
    expect(buildAuthoringCaretContext({ ...scopedDocument, revision: 3 }, { nodeId: 'one', documentRevision: 2 })).toMatchObject({ unitId: '', blocks: [] })

    const projected = makeProjection({ activeUnitId: 'current-scene' })
    const rail = mountRail(projected)
    const rehearsal = mount(AuthoringRehearsalScene, { props: { projection: projected } })
    try {
      expect(rail.attributes('data-current-scene-unit')).toBe('current-scene')
      expect(rehearsal.attributes('data-current-scene-unit')).toBe('current-scene')
      const unplaced = makeProjection({ activeUnitId: null, location: null, time: null, presentCharacters: [] })
      await rail.setProps({ projection: unplaced })
      await rehearsal.setProps({ projection: unplaced })
      expect(rail.get('.scene-rail__status').text()).toBe('尚未定位正文')
      expect(rehearsal.get('summary').text()).toContain('尚未定位正文')
    } finally { rail.unmount(); rehearsal.unmount() }

    expect(idsFor(current({ nodeId: 'two', cursorLocalOffset: 0 }, {
      sceneProjection: makeProjection({ activeUnitId: 'previous-scene', worldbookId: 'wb-1' })
    }))).not.toContain('place-tax-office')
    expect(current({ nodeId: 'one', cursorLocalOffset: 0 }, {
      sceneProjection: makeProjection({ activeUnitId: 'current-scene', worldbookId: 'wb-1' })
    }).groups.find(group => group.key === 'scene')).toMatchObject({ key: 'scene', items: [{ id: 'place-tax-office' }] })

    const mentions = buildWritingWorldbookMentions({
      content: [{ attrs: { unitId: 'u1' }, content: [{ attrs: { nodeId: 'n1' }, text: '莉娜走进旧港税务所。' }] }]
    }, worldbook)
    expect(mentions).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: 'n1', entryId: 'char_lina', start: 0, end: 2 }),
      expect.objectContaining({ nodeId: 'n1', entryId: 'place-tax-office', text: '旧港税务所' })
    ]))
    const longestMention = buildWritingWorldbookMentions({
      content: [{ attrs: { unitId: 'u1' }, content: [{ attrs: { nodeId: 'n2' }, text: '旧港税务所' }] }]
    }, {
      id: 'wb-1',
      entries: [
        { id: 'short', name: '税务所' },
        { id: 'long', name: '旧港税务所' }
      ]
    })
    expect(longestMention).toEqual([expect.objectContaining({ entryId: 'long', text: '旧港税务所', start: 0, end: 5 })])
    const ambiguousMention = buildWritingWorldbookMentions({
      content: [{ attrs: { unitId: 'u1' }, content: [{ attrs: { nodeId: 'n3' }, text: '林舟走进大厅。' }] }]
    }, {
      id: 'wb-1',
      entries: [
        { id: 'lin-a', name: '林舟', keys: ['林先生'], type: 'character' },
        { id: 'lin-b', name: '林舟', keys: ['林医生'], type: 'character' }
      ]
    })
    expect(ambiguousMention).toEqual([expect.objectContaining({
      entryId: '', entryIds: ['lin-a', 'lin-b'], ambiguous: true, entryType: 'ambiguous'
    })])

    const base = createAuthoringInspectorState({ tool: 'worldbook', mode: 'search', query: '旧港' })
    const detail = openAuthoringInspectorDetail(base, 'char_lina')
    expect(returnFromAuthoringInspectorDetail(detail)).toMatchObject({ mode: 'search', query: '旧港', selectedId: '' })
    expect(toggleAuthoringInspectorDual(base, false).dual).toBe(false)

    const annotation = normalizeWritingAnnotation({
      id: 'a1', body: '核对人物身份', chapterId: 'chapter-9',
      target: { unitId: 'unit-b', nodeId: 'node-1', start: 0, end: 2 },
      references: [{ kind: 'worldbook-entry', worldbookId: 'wb-1', entryId: 'char_lina', entryRevision: 10, labelSnapshot: '旧名' }]
    })
    expect(annotation.references[0].entryId).toBe('char_lina')
    expect(resolveWritingWorldbookReference(annotation.references[0], worldbook)).toMatchObject({ status: 'stale', label: '莉娜' })

    const outline = mount(AuthoringOutlinePanel, { props: { dual: true, chapterTitle: '石柱下的星图', items: [
      { id: 'o1', title: '发现星图', content: '莉娜在石柱下发现星图。', source: { type: 'manual' } },
      { id: 'o2', title: '转动石柱', content: '穹顶亮起第一颗星。', source: { type: 'narrative-asset' } }
    ] } })
    await outline.find('.authoring-outline-row').trigger('click')
    expect(outline.emitted('insert')).toBeUndefined()
    expect(outline.get('.authoring-outline-detail textarea[aria-label="大纲内容"]').element.value).toBe('莉娜在石柱下发现星图。')
    await outline.find('.authoring-outline-detail__primary button').trigger('click')
    expect(outline.emitted('insert')?.[0]?.[0]).toMatchObject({ id: 'o1' })
  })

  it('opens the scene editor and the requested character, location or event', async () => {
    const rail = mountRail()
    expect(rail.attributes('aria-label')).toBe('当前')
    expect(rail.find('[data-test="scene-edit"]').exists()).toBe(false)
    await rail.get('.scene-rail__toggle').trigger('click')
    await rail.get('[data-test="scene-edit"]').trigger('click')
    expect(rail.emitted('edit')).toHaveLength(1)
    for (const [label, kind, id] of [
      ['人物', 'character', 'char_lina'],
      ['地点', 'location', 'place-tax-office'],
      ['事件', 'event', 'event-seal']
    ]) {
      await rail.get(`[aria-label="查看${label}详情"]`).trigger('click')
      expect(rail.emitted('open-detail').at(-1)).toEqual([{ kind, id }])
    }
    await rail.setProps({ projection: makeProjection({
      presentCharacters: Array.from({ length: 6 }, (_, i) => ({ id: 'extra-' + i, name: '船员' + i })),
      unresolvedEvents: [1, 2, 3].map(id => ({ id: 'e' + id, label: '事件' + id, sourceRefs: [] }))
    }) })
    expect(rail.get('[data-section="events"] .ws-codex-section__latest').text()).toBe('事件1')
    expect(rail.findAll('.ws-codex-section__count').map(item => item.text())).toEqual(['1', '8', '1', '3'])
    rail.unmount()
  })

  it('shows the location first and offers binding only for missing or unbound projects', async () => {
    const rail = mountRail()
    for (const [overrides, label] of [
      [{ anchorStatus: 'explicit' }, '当前落笔处'],
      [{ anchorStatus: 'inherited' }, '沿用前文'],
      [{ anchorStatus: 'no-anchor' }, '待设置'],
      [{ anchorStatus: 'worldbook-mismatch' }, '需重新确认']
    ]) {
      await rail.setProps({ projection: makeProjection(overrides) })
      expect(rail.get('.scene-rail__status').text()).toBe('旧港税务所')
      await rail.setProps({ projection: makeProjection({ ...overrides, location: null }) })
      expect(rail.get('.scene-rail__status').text()).toBe(label)
    }
    const toggle = rail.get('.scene-rail__toggle')
    for (const [worldbookStatus, label] of [['unbound', '未关联世界书'], ['missing', '世界书已缺失']]) {
      await rail.setProps({ projection: makeProjection({ worldbookStatus, location: null }) })
      expect(rail.get('.scene-rail__status').text()).toBe(label)
      await toggle.trigger('click')
      await rail.get('[data-test="scene-bind"]').trigger('click')
      await toggle.trigger('click')
    }
    expect(rail.emitted('bind-worldbook')).toHaveLength(2)
    await toggle.trigger('click')
    await rail.setProps({ projection: makeProjection({
      viewpointCharacter: null, dialogueTarget: null, presentCharacters: [], location: null,
      time: null, unresolvedEvents: [], emergenceCandidates: []
    }) })
    expect(rail.find('[data-test="scene-bind"]').exists()).toBe(false)
    await rail.get('[aria-label="从世界书添加在场人物"]').trigger('click')
    expect(rail.emitted('edit')).toHaveLength(1)
    await rail.get('[aria-label="推演本场"]').trigger('click')
    expect(rail.emitted('advance-with')[0]).toEqual([''])
    rail.unmount()
  })

  it('suggests enabled names at the caret and prioritizes recent choices', async () => {
    const worldbook = ref({
      entries: [
        { id: 'char-lina', type: 'character', name: '林昭', keysSecondary: ['阿昭'], content: '巡夜人。' },
        { id: 'place-port', type: 'location', name: '旧港税务所', content: '北岸旧港的税务机关。' },
        { id: 'place-dock', type: 'location', name: '旧港码头', content: '潮船停靠处。' }
      ]
    })
    const catalog = buildWorldbookQuickWords(worldbook.value)
    expect(catalog.some((item) => item.text === '林昭' && item.sourceKind === 'character')).toBe(true)
    expect(catalog.some((item) => item.text === '旧港税务所' && item.sourceKind === 'setting')).toBe(true)
    const enabledIds = catalog.filter((item) => ['林昭', '旧港税务所', '旧港码头'].includes(item.text)).map((item) => item.id)
    const prefix = resolveAuthoringQuickWordPrefix({ empty: true, currentNodeText: '他望向旧港', cursorLocalOffset: 5 }, catalog, enabledIds)
    expect(prefix).toBe('旧港')
    expect(resolveAuthoringQuickWordSuggestions({ catalog, enabledIds, prefix }).map((item) => item.text)).toEqual(['旧港税务所', '旧港码头'])
    const dockId = catalog.find((item) => item.text === '旧港码头').id
    expect(resolveAuthoringQuickWordSuggestions({ catalog, enabledIds, recentIds: [dockId], prefix }).map((item) => item.text)).toEqual(['旧港码头', '旧港税务所'])
    expect(resolveAuthoringQuickWordPrefix({ empty: true, currentNodeText: '林', cursorLocalOffset: 1 }, catalog, enabledIds)).toBe('林')
    expect(resolveAuthoringQuickWordPrefix({ empty: true, currentNodeText: '林', cursorLocalOffset: 1 }, catalog, [])).toBe('')
    expect(resolveAuthoringQuickWordPrefix({ empty: false, currentNodeText: '林', cursorLocalOffset: 1 }, catalog, enabledIds)).toBe('')
    const scope = effectScope()
    const key = ref('main:chapter1')
    const doc = ref(createWritingDocument('潮汐钟。潮汐钟。'))
    const panelOpen = ref(false)
    const composing = ref(false)
    vi.useFakeTimers()
    try {
      const live = scope.run(() => useAuthoringQuickWordCatalog({
        worldbook, document: doc, scopeKey: () => key.value, panelOpen,
        selection: ref({ empty: true, currentNodeText: '旧港', cursorLocalOffset: 2 }),
        enabledIds: ref(enabledIds), recentIds: () => [dockId], canSuggest: () => !composing.value
      }))
      const terms = () => live.catalog.value.map(item => item.text)
      expect(live.suggestions.value[0].text).toBe('旧港码头')
      composing.value = true
      expect(live.suggestions.value).toEqual([])
      await vi.advanceTimersByTimeAsync(449)
      expect(terms()).not.toContain('潮汐钟')
      doc.value = createWritingDocument('白石桥。白石桥。')
      await nextTick()
      await vi.advanceTimersByTimeAsync(450)
      expect(terms()).toContain('白石桥')
      expect(terms()).not.toContain('潮汐钟')
      doc.value = createWritingDocument('雪松林。雪松林。')
      panelOpen.value = true
      await nextTick()
      expect(terms()).toContain('雪松林')
      worldbook.value.entries.push({ id: 'forest', name: '雪松林' })
      expect(terms().filter(term => term === '雪松林')).toHaveLength(1)
      panelOpen.value = false
      key.value = 'dual:chapter2'
      doc.value = createWritingDocument('海风塔。海风塔。')
      await nextTick()
      expect(live.catalog.value.some(item => item.sourceKind === 'extracted')).toBe(false)
      key.value = 'main:chapter3'
      doc.value = createWritingDocument('红叶镇。红叶镇。')
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(terms()).toContain('红叶镇')
      expect(terms()).not.toContain('海风塔')
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })
})
