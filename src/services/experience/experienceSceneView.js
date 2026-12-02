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

function resourceChangeLabel(change, items) {
  if (!change) return ''
  if (change.sourceRef === 'outcome:partial') return '部分成功'
  if (change.sourceRef === 'outcome:failure') return '检定受挫'
  if (change.sourceRef === 'outcome:success') return '行动成功'
  if (change.sourceRef?.startsWith('item-use:')) {
    const item = items[change.sourceRef.slice('item-use:'.length)]
    return item?.label ? `使用${item.label}` : '使用消耗品'
  }
  return '资源调整'
}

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
  return {
    demo: false,
    place: scene || currentScene || name(map?.currentCity) || name(map?.currentRegion),
    time: calendarLabel(store.writingTime),
    player: ['User', '主角'].includes(player) ? '' : player,
    cast: threadAtCurrentScene
      ? [...new Set((thread.cast || []).map(member => name(member.name)).filter(Boolean))]
      : [],
    resources: Object.entries(resources?.values || {}).map(([key, value]) => {
      const change = lastChanges.get(key)
      return { ...value, key, delta: change?.amount, reason: resourceChangeLabel(change, items) }
    }),
    holdings: Object.entries(items).filter(([, item]) => item.count > 0).map(([key, item]) => ({ key, ...item })),
    clueCount: scenario?.availableSceneClueActions?.length || 0,
    clues: (scenario?.discoveredClues || []).flatMap(clue => clue.name && clue.name !== clue.id ? [clue] : []),
    latestEvent: name(scenario?.recentEvents?.at(-1)?.text)
  }
}
