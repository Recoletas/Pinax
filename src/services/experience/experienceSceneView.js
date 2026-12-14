import { getRoleplayActorCard, getRoleplayResourceView, getRoleplayScenarioView } from './roleplay/roleplayWorkflow.js'

function name(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function calendarLabel(date) {
  const parts = [
    name(date?.eraName),
    ...[['year', '年'], ['month', '月'], ['day', '日']]
      .filter(([key]) => date?.[key] != null && String(date[key]).trim())
      .map(([key, unit]) => String(date[key]).trim() + unit)
  ]
  return parts.join(' ')
}

const clueLabels = { unknown: '未知', hinted: '有迹可循', witnessed: '已目击', obtained: '已取得', verified: '已确认', leveraged: '已运用', public: '已公开', spent: '已用尽' }

export function buildExperienceSceneView(store, demoScene = null) {
  if (demoScene) {
    return {
      demo: true, place: name(demoScene.title), time: '', player: '', cast: (demoScene.characters || []).map(item => name(item.name)).filter(Boolean),
      resources: [], holdings: [], clueCount: 0, clues: [], latestEvent: ''
    }
  }
  const scenario = getRoleplayScenarioView(store)
  const thread = store.sceneThread
  const map = store.worldMapState
  const currentScene = name(map?.currentScene)
  const scene = name(scenario?.currentScene?.title)
  const threadAtCurrentScene = !scene && thread
    && (!map?.placeId || map.placeId === thread.place?.placeId)
    && (!currentScene || name(thread.place?.scene) === currentScene)
  const actor = getRoleplayActorCard(store)
  const player = name(actor?.name) || name(store.writingCharacter?.name)
  const ledger = store.roleplaySession?.resources
  const resources = store.roleplaySession?.mode === 'rules' ? getRoleplayResourceView(store) : null
  const branch = store.activeBranchId || 'main'
  const lastChanges = new Map()
  for (const entry of ledger?.deltas || []) {
    if (entry.branchId && !['main', branch].includes(entry.branchId)) continue
    lastChanges.set(entry.resource, entry)
  }
  const items = resources?.items || {}
  const world = store.structuredWorld
  const entities = new Map(world?.entities.map(row => [row.id, row]))
  const events = new Map(world?.events.map(row => [row.id, row.summary]))
  const worldClues = (world?.slots || []).filter(slot => slot.kind === 'clue-stage' && slot.value !== 'unknown')
    .map(slot => ({ id: slot.ownerId, name: entities.get(slot.ownerId).name, stage: clueLabels[slot.value], summary: events.get(slot.lastEventId) }))
  const worldResources = (world?.slots || []).filter(slot => !slot.id.startsWith('rules:') && !['clue-stage', 'flag'].includes(slot.kind))
    .map(slot => ({ key: slot.id, label: entities.get(slot.ownerId).name + ' · ' + slot.id, value: slot.value, min: slot.min, max: slot.max, reason: events.get(slot.lastEventId) }))
  return {
    demo: false,
    place: scene || currentScene || name(map?.currentCity) || name(map?.currentRegion),
    time: calendarLabel(store.writingTime),
    player: ['User', '主角'].includes(player) ? '' : player,
    cast: threadAtCurrentScene
      ? [...new Set((thread.cast || []).map(member => name(member.name)).filter(Boolean))]
      : [],
    resources: [...worldResources, ...Object.entries(resources?.values || {}).map(([key, value]) => {
      const change = lastChanges.get(key)
      return { ...value, key, delta: change?.amount, reason: events.get(world?.slots.find(slot => slot.id === 'rules:' + key)?.lastEventId) || '' }
    })],
    holdings: [...(world?.edges || []).filter(edge => !edge.validUntilTurn && edge.kind === 'held-by' && !edge.fromId.startsWith('rules:item:'))
      .map(edge => ({ key: edge.id, label: entities.get(edge.fromId).name + ' · ' + entities.get(edge.toId).name, count: 1 })), ...Object.entries(items).filter(([, item]) => item.count > 0).map(([key, item]) => ({ key, ...item }))],
    clueCount: scenario?.availableSceneClueActions?.length || 0,
    clues: [...worldClues, ...(scenario?.discoveredClues || []).flatMap(clue => !worldClues.some(row => row.id === 'rules:clue:' + clue.id) && clue.name && clue.name !== clue.id ? [clue] : [])],
    latestEvent: world?.events.at(-1)?.summary || name(scenario?.recentEvents?.at(-1)?.text)
  }
}
