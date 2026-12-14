import { WORLD_ENTRY_TYPES } from '@pinax/core/domain/worldObjectTypes'

export const categories = {
  character: '人物', location: '地点', organization: '组织', item: '物品',
  event: '事件', lore: '背景', rule: '规则', style: '文风', forbidden: '禁则', entity: '实体', concept: '概念'
}
const labels = new Map(Object.entries(categories).map(([type, label]) => [label, type]))

export function entryTypeForObject({ tags = [], type }) {
  return tags.map(tag => labels.get(tag)).find(key => key && WORLD_ENTRY_TYPES[key] === type) || type
}

const TYPE_TO_CAT = {
  character: '人物',
  location: '地理',
  organization: '势力',
  event: '编年',
  rule: '设定',
  style: '设定',
  lore: '设定',
  item: '设定',
  quest: '设定',
  general: '设定',
  forbidden: '设定',
  source: '资料'
}

export const entryCategory = type => TYPE_TO_CAT[type] || '设定'
