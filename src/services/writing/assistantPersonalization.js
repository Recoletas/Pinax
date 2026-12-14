import { authorPreferenceLines } from '../../../shared/projectWritingContext.mjs'
import { listMemoryCandidates, queueMemoryCandidate } from '../memory/memoryCandidates.js'
import { withWritingBooksLock } from '../storage/writingBooksLock.js'
import { readStyleProfile } from './authorStyleProfile.js'
import { requireWorkspace } from '../storage/workspaceBinding.js'
import { kernelRequest } from './kernelWritingBook.js'

export function readAuthorPreferences() {
  if (requireWorkspace().storage === 'data-kernel') {
    const { text } = kernelRequest('author.readPreferences', { format: 'editor' })
    return authorPreferenceLines(text).map((content, index) => ({ id: 'author-' + index, content }))
  }
  return listMemoryCandidates({ scope: 'global-author', status: 'active' })
    .filter(row => row.kind === 'author-preference' && row.authority === 'accepted')
    .sort((a, b) => (b.importanceOverride ?? b.importance ?? 0) - (a.importanceOverride ?? a.importance ?? 0) ||
      Number(b.updatedAt || b.createdAt) - Number(a.updatedAt || a.createdAt))
    .slice(0, 5)
}

export function readPersonalizationRequest(question) {
  const text = String(question || '').trim()
  if (!text || text.length > 800 || /[?？]/u.test(text)) return null
  const explicit = /^(?:请)?(?:你)?(?:记住|记一下|把这条记下来)[：:，,\s]*(.+)$/u.exec(text)
  const requested = explicit?.[1] || text
  const focus = /^(?:(?:把)?(?:本书)?(?:最近|当前)(?:创作)?重点(?:设为|改成|改为|是|[：:])|(?:接下来|之后|未来)(?:的)?(?:[一二两三四五六七八九十\d几]+章)?(?:重点|主要|着重))\s*(.+)$/u.exec(requested)
  if (focus) return { kind: 'focus', content: requested }
  const correction = /^(?:(?:以后|今后|往后|平时|从现在起)[，,\s]*(?:尽量|一律|都)?(?:别|不要|少|不用|禁用|避免|用|多|保持)|(?:不要|别)(?:再|总是|老是|每次)|禁用)\S/u
  const stylistic = /写|叙述|措辞|表达|用词|套话|描写|对白|对话|形容词|心理|内心|总结|句子|短句|长句|句长|人称|段落|文风|引号|「|“|‘|["']/u
  if ((correction.test(requested) || (explicit && /偏好|喜欢|习惯|尽量|不要|别|少用|多用|只用|一律|保持/u.test(requested))) && stylistic.test(requested)) {
    return { kind: 'preference', content: requested.slice(0, 350) }
  }
  return null
}

export function queueAuthorPreference(content, { projectId, sessionId, messageIds, reason }) {
  return queueMemoryCandidate({
    kind: 'author-preference', scope: 'global-author', status: 'pending', content,
    sourceRefs: messageIds.map(id => 'assistant-conversation:' + encodeURIComponent(projectId) + '/' + encodeURIComponent(sessionId) + '/' + encodeURIComponent(id)),
    metadata: { projectId, sessionId, reason }
  })
}

export function forbiddenWordFromSelection(selection) {
  const word = String(selection || '').trim()
  return word && word.length <= 32 && !/[\n。、；！？]/u.test(word) ? word : ''
}

export async function saveBookPersonalization(bookId, { focus, expectedFocus, words, expectedWords, addWord } = {}) {
  const { updateWritingBook } = await import('./writingBooksRepository.js')
  return withWritingBooksLock(() => updateWritingBook(bookId, book => {
    const profile = readStyleProfile(book)
    if (expectedFocus !== undefined && (book.currentFocus || '') !== expectedFocus) return false
    if (expectedWords && JSON.stringify(expectedWords) !== JSON.stringify(profile.forbiddenWords)) return false
    if (focus !== undefined) book.currentFocus = focus.trim().slice(0, 800)
    if (words !== undefined || addWord) {
      const proposed = words ?? [...profile.forbiddenWords, addWord]
      profile.forbiddenWords = [...new Set(proposed.map(word => word.trim()).filter(Boolean))]
      book.styleProfile = profile
    }
  }))
}
