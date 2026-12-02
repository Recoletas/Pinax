import { createHash, randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
// A newly started runtime may need the preceding discussion. Reserve the budget
// for recent dialogue; the current request and all its attachments stay intact.
export function passageConversation(question, conversation) {
  if (!conversation || conversation === question) return question
  if (!conversation.endsWith(question)) return question
  const history = conversation.slice(0, -question.length)
  if (history.length <= 2400) return conversation
  const summaryStart = history.indexOf('此前对话摘要：\n')
  const nextTurn = summaryStart < 0 ? -1 : history.slice(summaryStart).search(/\n(?:作者|助手)：/u)
  const summary = summaryStart < 0 ? '' : history.slice(summaryStart, nextTurn < 0 ? undefined : summaryStart + nextTurn).slice(0, 1620)
  return '此前对话节选，仅供理解意图：\n' + (summary ? summary + '\n' : '') + '…' + history.slice(-(2400 - summary.length)) + question
}

// Older saved and queued questions carry only the visible quote blocks.
function quotedPassages(question) {
  const refs = []
  let rest = question
  while (refs.length < 8) {
    const match = /^([^\n]+)·选段\n((?:> [^\n]*(?:\n|$))+)/u.exec(rest)
    if (!match) break
    refs.push({ title: match[1], text: match[2].trimEnd().replace(/^> /gm, '') })
    rest = rest.slice(match[0].length).trimStart()
  }
  return refs
}

export async function passageNeighborhoods({ chapter, chapterId, passages, question, lookupTitle, readChapter }) {
  const refs = passages?.length ? passages : quotedPassages(question)
  const sources = new Map([[chapterId, chapter]])
  const excerpts = []
  for (const [index, ref] of refs.slice(0, 8).entries()) {
    if (typeof ref?.text !== 'string' || !ref.text.trim()) continue
    const id = ref.chapterId || (ref.title && await lookupTitle(ref.title))
    if (!id) continue
    if (!sources.has(id)) sources.set(id, await readChapter(id))
    const source = sources.get(id)
    if (!source) continue
    const range = /^(\d+)-(\d+)$/u.exec(ref.locator || '')
    const text = source.text
    let start = range ? Number(range[1]) : -1
    if (!range || Number(range[2]) !== start + ref.text.length || !text.startsWith(ref.text, start)) {
      start = text.indexOf(ref.text)
      if (start < 0 || text.indexOf(ref.text, start + 1) >= 0) continue
    }
    const end = start + ref.text.length
    // Limit the total even if all eight attachment slots are filled.
    const width = Math.min(360, Math.floor(1080 / refs.length))
    const before = text.slice(Math.max(0, start - width), start).split(/\n+/u).slice(-4).join('\n')
    const after = text.slice(end, end + width).split(/\n+/u).slice(0, 4).join('\n')
    excerpts.push({ 引用: index + 1, 章节: source.relativePath, chapterId: id, offset: start, 前: before, 后: after })
  }
  return excerpts
}

async function replaceSnapshot(directory, name, value) {
  const file = join(directory, name)
  await writeFile(file + '.next', JSON.stringify(value), { mode: 0o600 })
  await rename(file + '.next', file)
}

export async function prepareReviewContext(warm, chapter, settings, references, question, { hasSelection = false, neighborhoods = [], chapterEditsAllowed = false, writingDirection = '' } = {}) {
  const chapterVersion = JSON.stringify([chapter.itemId, chapter.relativePath, chapter.contentHash])
  const settingsVersion = JSON.stringify([
    settings.map(entry => [entry.name, createHash('sha256').update(entry.content).digest('hex')]),
    references.map(file => [file.relativePath, file.contentHash])
  ])
  const chapterChanged = warm.chapterVersion !== chapterVersion
  const settingsChanged = warm.settingsVersion !== settingsVersion
  const nonce = question ? null : randomUUID()
  if (chapterChanged || nonce) await replaceSnapshot(warm.temp, 'chapter.json', { text: chapter.text, nonce })
  if (settingsChanged) {
    const entries = settings.concat(references.map(file => ({ name: file.relativePath, content: file.text })))
    await replaceSnapshot(warm.temp, 'settings.json', entries)
  }
  let source = '当前章的正文可用 read_chapter 按需查阅。'
  if (nonce) source = '请先不带参数调用 Pinax read_chapter 阅读本轮整章原稿，以这个版本为准。'
  else if (hasSelection) source = '点评或改写选段时，先读紧邻的上下段，依据其中确实写出的动作、想法或细节给出判断和改法。所附邻文不够时，用工具自行查原稿。已能读到的上下文不要让作者再贴，也不要把已发生的情节写成假设。扩大阅读范围时用 read_chapter，按摘录的 chapterId 和 offset 定位。'
  const settingGuidance = !settings.length && !references.length ? '本书未附设定或参考资料，作品依据请查正文。' : settingsChanged && warm.settingsVersion !== undefined
    ? '设定资料已更新。凡回答依赖设定，请用 find_settings 核实最新条目。'
    : '只有判断依赖设定时才用 find_settings。'
  return {
    chapterVersion, settingsVersion, nonce,
    prompt: [chapterEditsAllowed
      ? '你是 Pinax 写作助手。只使用本书工具查阅材料。作者明确要求修改正文时，使用 submit_chapter_edits 提交正文改动。'
      : '你是 Pinax 写作助手。只查阅当前作品提供的资料，保留所有文件原样。',
      writingDirection
        ? '本轮以这份最新创作方向和规划为准。规划线索不代表已发生的事实。\n' + writingDirection
        : '本轮无单独设置的创作方向或相关伏笔，勿沿用旧轮的作品方向。',
      question && '把作者的聊天消息当作提问或指令，按语义作答。口语、缩写、笔误可以从上下文理解。仅在作者明确要求校对时检查指定文本的拼写。',
      '当前章节为《' + chapter.relativePath + '》。' + settingGuidance, source,
      chapterEditsAllowed && '作者要求改稿时，先读相关原稿，再调用 submit_chapter_edits。before 逐字照抄，同一句多次出现时用 read_chapter 的命中 offset。答复交代具体改了什么或为什么这样写。比如「删掉两处点心的描写，保留人物端茶的动作。」避免重复任务名称或描述工具调用。是否待采纳或已保存由 Pinax 根据实际结果显示；若工具无法完成，说明具体原因。',
      '涉及作品事实时，自行判断缺哪条依据并去查，无需作者指定工具。已给的片段足够就直接答。找人物、物件、伏笔可从 search_chapters 开始，用命中的章节和位置读原段；问题限于前文或人物当时的见闻时用 scope=previous，并核对当前场景之前的原文。线索未命中时换短词、别称，或看目录选章。原文足以回答就结束查阅，无须逐个核对无关名词。把查到的细节用进回答；仍有歧义时说明查过什么，只问作者才能决定的部分。',
      hasSelection && neighborhoods.length > 0 && '选段前后的原稿摘录（按引用顺序编号，空白的一侧可能是章节边界）：\n' + JSON.stringify(neighborhoods),
      question || '核对本章的人物见闻、时序和设定一致性。每项提供短引文、依据和建议。'].filter(Boolean).join('\n\n')
  }
}
