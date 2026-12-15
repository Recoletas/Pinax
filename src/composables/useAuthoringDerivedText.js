import { computed } from 'vue'
import { writingTextMetrics } from '../../shared/writingTextMetrics.js'
import { markdownToPlainText } from '../services/writing/writingHtmlConversion.js'

// 纯文本复用现有的 Markdown 解析和 HTML 清洗。切换统计语言无需重新解析正文。
export function useAuthoringDerivedText(markdown, language) {
  const plainText = computed(() => markdownToPlainText(markdown.value))
  const metrics = computed(() => writingTextMetrics(plainText.value, language()))
  return {
    plainText,
    charCount: computed(() => plainText.value.length),
    wordCount: computed(() => metrics.value.count),
    countUnit: computed(() => metrics.value.unit)
  }
}
