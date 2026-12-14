import { describe, expect, it, vi } from 'vitest'
import { createSettingsPageDispatcher } from '../services/agents/settings/settingsTaskDispatcher.js'
import { createSettingsImportWorkflow } from '../services/agents/settings/settingsImportWorkflow.js'
import { createSettingsGenerationWorkflow } from '../services/agents/settings/settingsGenerationWorkflow.js'
import { createSettingsPlaceWorkflow } from '../services/agents/settings/settingsPlaceWorkflow.js'
import { createSettingsResearchWorkflow } from '../services/agents/settings/settingsResearchWorkflow.js'
import { buildWorldbookLocationMarkers, buildMapNativePlaceInventory, buildWorldbookPlaceInventory } from '../services/ai/worldbookMapBridge.js'
import { createSettingsMaintenanceWorkflow } from '../services/agents/settings/settingsMaintenanceWorkflow.js'
import { buildWorldbookMapBasis, constrainMapConfigToWorldbook } from '../services/ai/worldbookMapGeneration.js'
import { parseVoronoiMapConfig } from '../services/ai/voronoiMapAdapter.js'

function settings(adapters) {
  const { dispatch } = createSettingsPageDispatcher({ adapters })
  return (taskId, intent = {}) => dispatch(taskId, {
    project: { id: 'wb-1', revision: 'r2' },
    target: { type: 'setting-field', id: 'geography.climate', revision: 'r3' },
    intent
  })
}

describe('settings assistant', () => {
  it('parses locally and sends only the chosen source for extraction', async () => {
    const chunks = [{ id: 'c1', text: '港口资料' }, { id: 'c2', text: '未选中的资料' }]
    const extract = vi.fn(async () => ({ entries: [{ name: '潮汐港' }] }))
    const run = settings({
      settingsImport: createSettingsImportWorkflow({ parseLocal: async () => ({ chunks }), extract })
    })
    const parsed = await run('source.parse', { files: ['fixture'] })
    expect(parsed.actions).toEqual([{ type: 'cache-write', payload: { chunks } }])
    expect(extract).not.toHaveBeenCalled()

    const [source] = parsed.actions[0].payload.chunks
    const draft = await run('settings.import.extract', {
      blocks: [{ kind: 'references', content: source.text }], targetCount: 8
    })
    expect(draft.actions).toEqual([{ type: 'setting-draft', payload: { entries: [{ name: '潮汐港' }] } }])
    expect(extract).toHaveBeenCalledWith(expect.objectContaining({ sourceText: expect.stringContaining('港口资料'), targetCount: 8 }))
    expect(extract.mock.calls[0][0].sourceText).not.toContain('未选中的资料')
    extract.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'))
    expect(await run('settings.import.extract')).toMatchObject({ status: 'failed', error: { code: 'AGENT_ABORTED' } })
  })

  it('routes drafts through the settings page and preserves field failures and the base revision', async () => {
    const partial = new Map([['climate', { ok: false, reason: '校验失败' }], ['coast', { ok: true, text: '岩岸' }]])
    const run = settings({
      settingsGeneration: createSettingsGenerationWorkflow({
        generateFoundation: async () => '港城',
        generateCandidates: async () => '北岬',
        generateField: async ({ request }) => request.intent.fieldKey,
        generateCharacter: async () => '守灯人',
        generateSection: async () => partial,
        reviseDraft: async () => '潮汐港'
      })
    })
    for (const [id, payload] of [
      ['settings.foundation.generate', '港城'], ['settings.candidates.extract', '北岬'],
      ['settings.field.complete', 'climate'], ['settings.character.complete', '守灯人'],
      ['settings.section.complete', partial], ['settings.draft.revise', '潮汐港']
    ]) {
      const result = await run(id, { fieldKey: 'climate' })
      expect(result.actions, id).toEqual([{ type: 'setting-draft', baseRevision: 'r3', payload }])
    }
    expect((await run('authoring.continue')).error.code).toBe('AGENT_TASK_UNKNOWN')
    expect((await run('source.parse')).error.code).toBe('AGENT_WORKFLOW_UNAVAILABLE')
  })

  it('keeps place suggestions tied to the selected evidence', async () => {
    const run = settings({
      settingsPlace: createSettingsPlaceWorkflow({
        extractPlaces: async () => [
          { name: '旧码头', sourceRefs: ['source:c1'] },
          { name: '灯塔', evidence: ['source:c2'] }
        ],
        fleshOutPlace: async () => ({ name: '旧码头', climate: '潮湿' })
      })
    })
    const result = await run('settings.places.extract', { blocks: [{ kind: 'references', content: '旧码头', sourceRefs: ['source:c1'] }] })
    expect(result.actions).toMatchObject([
      { type: 'setting-draft', payload: { name: '旧码头' }, sourceRefs: ['source:c1'] },
      { type: 'setting-draft', payload: { name: '灯塔' }, sourceRefs: [] }
    ])
    const fleshed = await run('settings.place.fleshout', { placeId: 'p1' })
    expect(fleshed.actions).toMatchObject([{ type: 'setting-draft', baseRevision: 'r3', payload: { climate: '潮湿' } }])
  })

  it('returns sourced claims and read-only plans and audits', async () => {
    const planQueries = vi.fn(async () => ['港城 历史'])
    const collectClaims = vi.fn(async () => [{ text: '港口建于旧历三年', sourceRefs: ['url:1'] }])
    const audit = vi.fn(async () => [{ issue: '年代冲突' }])
    const run = settings({
      settingsResearch: createSettingsResearchWorkflow({ planQueries, collectClaims }),
      settingsMaintenance: createSettingsMaintenanceWorkflow({ audit })
    })
    expect(await run('settings.research.plan')).toMatchObject({ actions: [], suggestions: ['港城 历史'] })
    expect((await run('settings.research.claims')).actions).toMatchObject([{ type: 'setting-draft', sourceRefs: ['url:1'] }])
    expect(await run('settings.maintenance.audit')).toMatchObject({ actions: [], suggestions: [{ issue: '年代冲突' }] })

    planQueries.mockRejectedValueOnce(Object.assign(new Error(), { code: 'SEARCH_TIMEOUT' }))
    collectClaims.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'))
    audit.mockRejectedValueOnce(Object.assign(new Error(), { code: 'WORLDBOOK_REVISION_STALE' }))
    for (const [taskId, code] of [
      ['settings.research.plan', 'AGENT_TIMEOUT'],
      ['settings.research.claims', 'AGENT_ABORTED'],
      ['settings.maintenance.audit', 'AGENT_TARGET_STALE']
    ]) {
      expect(await run(taskId), taskId).toMatchObject({ status: 'failed', actions: [], error: { code } })
    }
  })

  it('binds confirmed places and preserves the scale of the author’s map', async () => {
    const map = {
      width: 600, height: 400, seed: 'authored-place-audit',
      cells: { length: 2, p: [100, 100, 400, 250], h: [30, 32], s: [10, 70], state: [1, 1] },
      burgs: [{ i: 0 }, { i: 1, name: 'Crownhaven', x: 100, y: 100, cell: 0, population: 80, capital: true, state: 1 }],
      states: [{ i: 0 }, { i: 1, name: 'Aethoria' }]
    }
    const generic = { id: 'places', entries: [{ id: 'town', type: 'location', name: '新城', content: '一处待定位的小城。' }] }
    const oldCandidate = { id: 'old', worldbookId: 'places', worldbookEntryId: 'town', source: 'worldbook', sourceEntryId: 'worldbook:town', name: '新城', x: 100, y: 100, mapObjectId: 'burg:1', bindingStatus: 'auto-matched', bindingMethod: 'relation' }
    expect(buildWorldbookLocationMarkers(generic, map)).toEqual([])
    expect(buildWorldbookLocationMarkers(generic, map, [oldCandidate])).toEqual([])
    expect(buildMapNativePlaceInventory(map, generic, [oldCandidate])[0].status).toBe('previewed')
    const confirmed = { ...oldCandidate, bindingStatus: 'confirmed' }
    expect(buildWorldbookLocationMarkers(generic, map, [confirmed])[0].bindingStatus).toBe('confirmed')
    expect(buildMapNativePlaceInventory(map, generic, [confirmed])[0].status).toBe('linked')
    const lighthouse = { id: 'places', entries: [{ id: 'light', type: 'location', name: '北岬灯塔', content: '雾港以北两公里的建筑物，并非城市。' }] }
    expect(buildWorldbookPlaceInventory(lighthouse, { mapData: map })[0].kind).toBe('site')
    expect(buildWorldbookLocationMarkers(lighthouse, map)).toEqual([])
    const exact = { id: 'places', entries: [{ id: 'same', type: 'location', name: 'Crownhaven', content: '已命名聚落。' }] }
    expect(buildWorldbookLocationMarkers(exact, map)[0].bindingMethod).toBe('exact')
    const manual = { ...oldCandidate, bindingMethod: 'manual-pending', bindingMapSeed: map.seed, x: 180, y: 140 }
    expect(buildWorldbookLocationMarkers(generic, map, [manual])[0])
      .toMatchObject({ x: 180, y: 140, bindingStatus: 'auto-matched', bindingMethod: 'manual-pending' })
    expect(buildWorldbookLocationMarkers(generic, { ...map, seed: 'next-map' }, [manual])).toEqual([])
    const localBasis = buildWorldbookMapBasis({ id: 'local', structuredSettings: { world: { geography: '雾港是一座小港，只画港口与北侧两公里海岸；北岬灯塔位于岩岬。' } }, entries: [] })
    expect(localBasis).toMatchObject({ ok: true, scope: 'local', namingStyle: 'chinese', coastal: true })
    expect(localBasis.overview).toContain('北岬灯塔')
    const localConfig = constrainMapConfigToWorldbook({ stateCount: 8, burgDensity: 1, namingStyle: 'european', burgNames: ['Crownhaven'] }, localBasis)
    expect(localConfig).toMatchObject({ geographicScope: 'local', authoredPlacesOnly: true, width: 1200, height: 800, pointCount: 12000, stateCount: 0, burgDensity: 0, namingStyle: 'chinese', heightmapTemplate: 'peninsula', burgNames: [], kmPerPixel: 0.005 })
    const worldBasis = buildWorldbookMapBasis({ worldDescription: '整张世界地图由三个大陆和八个国家构成，其中有海岸小镇。' })
    expect(worldBasis.scope).toBe('world')
    for (const kind of ['port', 'town', 'village', 'site']) {
      const book = { entries: [{ id: kind, type: 'location', name: 'Northcape', kind, scale: 'unknown', content: '作者确认的地点。' }] }
      const basis = buildWorldbookMapBasis(book)
      expect(basis.scope, kind).toBe('local')
      expect(basis.locations[0].name).toBe('Northcape')
      expect(buildWorldbookMapBasis(book, { scope: 'world' }).scope).toBe('world')
    }
    for (const overview of ['故事在白沙渔村。', '故事发生在一个港湾内。', 'The story takes place in a village.']) {
      expect(buildWorldbookMapBasis({ structuredSettings: { world: { geography: overview } } }).scope).toBe('local')
    }
    expect(buildWorldbookMapBasis({ entries: [{ id: 'region', type: 'location', name: '白沙地区', kind: 'region', content: '范围包括沿海渔村与内陆高原。' }] }).scope).toBe('world')
    expect(constrainMapConfigToWorldbook({ stateCount: 8, burgDensity: 1 }, worldBasis)).toMatchObject({ stateCount: 8, burgDensity: 1 })
    expect(buildWorldbookMapBasis({ description: '自动创建的默认世界书' }).ok).toBe(false)
    expect(() => constrainMapConfigToWorldbook({}, { ok: false, reason: '缺少地理来源' })).toThrow('缺少地理来源')
    expect(parseVoronoiMapConfig({ stateCount: 0, burgDensity: 0 }).config).toMatchObject({ stateCount: 0, burgDensity: 0 })
    const { generateMap, generateMapAsync } = await import('../services/world-map/engine/generate.ts')
    const smallMapConfig = { ...localConfig, width: 400, height: 300, pointCount: 500, seed: 'authored-local-regression' }
    for (const terrain of [generateMap(smallMapConfig), await generateMapAsync(smallMapConfig)]) {
      expect(Array.from(terrain.cells.h).filter(height => height >= 20).length).toBeGreaterThan(50)
      expect(terrain.states.filter(state => state.i > 0)).toHaveLength(0)
      expect(terrain.burgs.filter(burg => burg.i > 0)).toHaveLength(0)
      expect(terrain.rivers.filter(river => river.name)).toHaveLength(0)
    }
    const fullWorld = generateMap({ width: 400, height: 300, pointCount: 500, seed: 'world-scope-regression', stateCount: 3, burgDensity: 0.7, namingStyle: 'chinese' })
    expect(fullWorld.states.filter(state => state.i > 0).length).toBeGreaterThan(0)
    expect(fullWorld.burgs.filter(burg => burg.i > 0).length).toBeGreaterThan(0)
    const { renderScaleBarLayer } = await import('../services/world-map/engine/renderer.ts')
    const scaleContext = Object.fromEntries(['clearRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'save', 'restore'].map(name => [name, vi.fn()]))
    const scaleCanvas = { getContext: () => scaleContext }
    renderScaleBarLayer(scaleCanvas, { width: 1200, height: 800 }, { kmPerPixel: 0.005, stylePreset: 'topographic' })
    expect(scaleContext.fillText).toHaveBeenCalledWith('1公里', expect.any(Number), expect.any(Number))
    expect(scaleContext.fillRect.mock.calls[0][2]).toBeLessThan(250)
    scaleContext.fillText.mockClear()
    renderScaleBarLayer(scaleCanvas, { width: 1200, height: 800 }, { kmPerPixel: 0.001, stylePreset: 'topographic' })
    expect(scaleContext.fillText).toHaveBeenCalledWith('200米', expect.any(Number), expect.any(Number))
  })

  it('reuses a working structured-output protocol and rejects invalid place drafts', async () => {
    const { runStructuredGeneration } = await import('../../server/services/structuredGenerationRunner.js')
    const placeDraft = { name: '北岬灯塔', kind: 'site', scale: 'local', description: '雾港以北的海岸灯塔。', evidence: '北岬灯塔位于雾港以北。', aliases: [], parentRef: '', factionRef: '', terrainHints: ['coast'], relations: [] }
    const toolResponse = { ok: true, status: 200, json: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'submit_setting_draft', input: { places: [placeDraft] } }] }) }
    const providerFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '```json\n{"places":\n```' }] }) })
      .mockResolvedValue(toolResponse)
    const extractionRequest = {
      schemaVersion: 1, schemaId: 'setting-places.v1', requestId: 'place-protocol-fallback',
      provider: { id: 'anthropic', format: 'anthropic', baseUrl: 'https://example.test/anthropic', apiKey: 'test-key', model: 'test-model' },
      target: { worldbookId: 'places', worldbookRevision: 'r1', sectionKey: 'world', fieldKeys: ['geography'] },
      context: { sourceExcerpts: placeDraft.evidence }, options: { maxTokens: 3000 }
    }
    const protocolCache = new Map()
    const extractedResult = await runStructuredGeneration(extractionRequest, { fetchImpl: providerFetch, cache: protocolCache })
    expect(extractedResult).toMatchObject({ mode: 'forced-tool', drafts: { places: [expect.objectContaining({ name: '北岬灯塔' })] } })
    expect(providerFetch).toHaveBeenCalledTimes(2)
    const firstBody = JSON.parse(providerFetch.mock.calls[0][1].body)
    const secondBody = JSON.parse(providerFetch.mock.calls[1][1].body)
    expect(firstBody.output_config).toBeTruthy()
    expect(secondBody.tool_choice).toEqual({ type: 'tool', name: 'submit_setting_draft' })
    expect(secondBody.max_tokens).toBe(firstBody.max_tokens)
    await runStructuredGeneration({ ...extractionRequest, requestId: 'place-cached-protocol' }, { fetchImpl: providerFetch, cache: protocolCache })
    expect(JSON.parse(providerFetch.mock.calls[2][1].body).tool_choice).toBeTruthy()
    const fullDocument = JSON.stringify({ places: [placeDraft] })
    const textReply = (value, stop_reason = 'end_turn') => ({ ok: true, status: 200, json: async () => ({ stop_reason, content: [{ type: 'text', text: value }] }) })
    const textCache = new Map()
    const textFetch = vi.fn().mockResolvedValue(textReply(`\x60\x60\x60json\n${fullDocument}\n\x60\x60\x60`))
    const textResult = await runStructuredGeneration(extractionRequest, { fetchImpl: textFetch, cache: textCache })
    expect(textResult).toMatchObject({ mode: 'text-json', drafts: { places: [expect.objectContaining({ name: '北岬灯塔' })] } })
    await runStructuredGeneration(extractionRequest, { fetchImpl: textFetch, cache: textCache })
    const textBody = JSON.parse(textFetch.mock.calls[1][1].body)
    expect(textBody.output_config).toBeUndefined()
    expect(textBody.tools).toBeUndefined()
    expect(textBody.messages[0].content).toContain('JSON Schema')
    const forcedTextResult = await runStructuredGeneration(extractionRequest, { fetchImpl: textFetch, cache: new Map(protocolCache) })
    expect(forcedTextResult.mode).toBe('text-json')
    for (const invalid of [`说明\n${fullDocument}`, `${fullDocument}\n${fullDocument}`, `\x60\x60\x60json\n${fullDocument}`, `\x60\x60\x60json\n${JSON.stringify({ places: [{ ...placeDraft, kind: 'imaginary' }] })}\n\x60\x60\x60`]) {
      await expect(runStructuredGeneration(extractionRequest, { fetchImpl: vi.fn().mockResolvedValue(textReply(invalid)), cache: new Map() })).rejects.toThrow()
    }
  })
})
