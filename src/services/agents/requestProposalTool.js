import { sendNarrativeAgentStepStream } from '../api.js'

// Proposal tools return arguments to the owning workflow. Only that workflow can commit.
export async function requestProposalTool({ name, inputSchema, messages, settings, signal }) {
  const result = await sendNarrativeAgentStepStream({
    messages, settings, signal, tools: [{ name, description: '提交这一轮的结构化提议', inputSchema }],
    options: { toolChoice: 'required' }
  })
  if (result.calls?.length !== 1 || result.calls[0].name !== name) {
    throw Object.assign(new Error('需要一次 ' + name + ' 提议'), { code: 'ERR_WORLD_INPUT' })
  }
  return result.calls[0].arguments
}
