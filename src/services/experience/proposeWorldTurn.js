import { requestProposalTool } from '../agents/requestProposalTool.js'

export async function proposeWorldTurn({ state, narration, settings, signal, correction }) {
  const proposal = await requestProposalTool({ name: 'submit_world_turn', settings, signal, inputSchema: {
    type: 'object', required: ['summary', 'mutations'], properties: {
      summary: { type: 'string' }, mutations: { type: 'array', maxItems: 64, items: { type: 'object', properties: {
        op: { enum: ['entity', 'connect', 'disconnect', 'dispose', 'slot'] }, id: { type: 'string' }, kind: { type: 'string' },
        name: { type: 'string' }, fromId: { type: 'string' }, toId: { type: 'string' }, ownerId: { type: 'string' },
        value: {}, min: { type: 'number' }, max: { type: 'number' }, status: { type: 'string' }
      }, required: ['op', 'id'] } }
    }
  }, messages: [
    { role: 'system', content: [
      '提交当前叙述造成的世界变化，仅返回 JSON {summary, mutations}。没有变化时 mutations 为空数组。',
      '按依赖顺序提交。新增实体 {op:"entity",id,name,kind}，kind 为 character/place/item/clue/faction/rule/scene。',
      '关系 {op:"connect",id,kind,fromId,toId}；解除 {op:"disconnect",id}。每件物品必须有且仅有一条 held-by 或 located-at 边。',
      '转交物品同时解除旧边并添加新边。处置 {op:"dispose",id,status:"consumed"|"destroyed"|"lost"} 需解除归属。',
      '槽位 {op:"slot",id,ownerId,kind,value,min?,max?}。resource/stress/counter 为数值，flag 为布尔，clue-stage 顺序为 unknown hinted witnessed obtained verified leveraged public spent。',
      '沿用已有编号；只记已发生的事实。检定结果以冻结的回执为准。'
    ].join('\n') },
    { role: 'user', content: JSON.stringify({ entities: state.entities, edges: state.edges.filter(edge => !edge.validUntilTurn), slots: state.slots, narration, correction }) }
  ] })
  if (proposal?.mutations?.some?.(row => [row?.id, row?.fromId, row?.toId, row?.ownerId].some(id => /^(?:held:|stage:)?rules:/.test(id)))) {
    throw Object.assign(new Error('检定资源由冻结的检定回执维护，请移除对应变更'), { code: 'ERR_WORLD_RULES_OWNER' })
  }
  return proposal
}
