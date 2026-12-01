import { formatUiNumber, tr } from '../../i18n/index.js'

export function assistantUsageDetails(usage) {
  const parts = []
  const line = (label, value) => {
    if (Number.isFinite(value)) parts.push(tr(label, { n: formatUiNumber(value) }))
  }
  line('输入 {n}', usage.inputTokens)
  if (Number.isFinite(usage.cachedInputTokens) && usage.cachedInputTokens <= usage.inputTokens) {
    line('其中缓存命中 {n}', usage.cachedInputTokens)
    line('未缓存输入 {n}', usage.inputTokens - usage.cachedInputTokens)
  }
  line('输出 {n}', usage.outputTokens)
  line('其中推理 {n}', usage.reasoningTokens)
  return parts.join('\n')
}
