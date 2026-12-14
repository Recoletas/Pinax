// M07（nightly-20260918）：按原文修订冻结的提取结果缓存。
// 键 = 规范化（sourceRef, sourceRevision, 冻结原文）哈希——重复请求命中、
// 修订或原文变化不命中。缓存的是模型**原始解析输出**；逐项校验
//（validateMemoryExtractionResponse）每次调用重新执行，knownIdentities
// 变化不会吃到过期校验结果。新格式作品使用内存 LRU，结果不进入备份。
import { sha256HexOfText } from '../../contentHash'
import { workspacePort } from '../../storage/workspaceBinding.js'

const CACHE_KEY = 'memory_extraction_result_cache_v1'
const CACHE_LIMIT = 50
const cache = workspacePort({
  local: () => ({
    read: () => JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'),
    write: entries => localStorage.setItem(CACHE_KEY, JSON.stringify(entries)),
    clear: () => localStorage.removeItem(CACHE_KEY)
  }),
  kernel() {
    let rows = []
    return {
      read: () => structuredClone(rows),
      write: entries => { rows = structuredClone(entries) },
      clear: () => { rows = [] }
    }
  }
})

function readEntries() {
  return cache().read().filter(entry => entry && typeof entry.key === 'string' && entry.parsed)
}

function writeEntries(entries) {
  cache().write(entries.slice(0, CACHE_LIMIT))
}

// 缓存键包含提取策略版本；更新语义规则后不能重用旧提示词的模型结果。
export function extractionCacheKey({ sourceRef = '', sourceRevision = '', sourceText = '' } = {}) {
  // JSON 数组序列化定界，避免字符串拼接歧义；sha256 对确定文本稳定。
  return `sha256-${sha256HexOfText(JSON.stringify(['semantics-v2', String(sourceRef || ''), String(sourceRevision || ''), String(sourceText || '')]))}`
}

export function readCachedExtraction(key) {
  const entries = readEntries()
  const index = entries.findIndex(entry => entry.key === key)
  if (index < 0) return null
  const [entry] = entries.splice(index, 1)
  entries.unshift(entry)
  writeEntries(entries)
  return { parsed: entry.parsed, cachedAt: entry.cachedAt || null }
}

export function writeCachedExtraction(key, parsed) {
  if (!key || !parsed) return
  const entries = readEntries().filter(entry => entry.key !== key)
  entries.unshift({ key, parsed, cachedAt: Date.now() })
  writeEntries(entries)
}

export function clearCachedExtractions() {
  cache().clear()
}
