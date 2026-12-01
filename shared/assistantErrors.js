import { assistantErrorText as formatError } from '@pinax/core/agent/assistantErrors'
export { isAssistantContextOverflow } from '@pinax/core/agent/assistantErrors'

export function assistantErrorText(value) {
  const message = String(value?.message || value || '')
  return formatError(message.replace(/^Error invoking remote method 'pinax:chapter-review': (?:Error: )?/, ''))
}
