import { summaryMessages, verifyAssistantSummary } from '../../../../shared/assistantSummaryPolicy.js'
import { modelMessage } from './assistantHistory.js'
import { assistantQuestionWithContext as coreQuestion, createAssistantContextSummarizer as createCoreSummarizer } from '@pinax/core/agent/assistantConversationContext'
import { runGenerationTask } from '../../generationService.js'
export { assistantContextMessages, assistantEditDecisions } from '@pinax/core/agent/assistantConversationContext'
export function assistantQuestionWithContext(question, messages, checkpoint) {
  return coreQuestion(question, messages.map(modelMessage), checkpoint)
}
export function createAssistantContextSummarizer({ runGenerationTask: generate }) {
  const summarize = createCoreSummarizer({ runGenerationTask: async request => {
    const baseMessages = summaryMessages(request.baseMessages)
    const result = await generate({ ...request, baseMessages, generationOptions: { ...request.generationOptions,
      max_input_chars: baseMessages.reduce((count, item) => count + item.content.length, 0) } })
    return { ...result, content: verifyAssistantSummary(result.content, request.baseMessages.at(-1).content) }
  } })
  return (messages, ...args) => summarize(messages.map(modelMessage), ...args)
}
export const summarizeAssistantContext = createAssistantContextSummarizer({ runGenerationTask })
