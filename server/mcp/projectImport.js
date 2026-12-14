import fs from 'node:fs'
import path from 'node:path'
import { parseWorldObject, validateWorldObject } from '@pinax/core/domain/worldObjectContract'
import { withKernelProject } from '../services/dataKernel/projectAccess.mjs'
import { validateNarrative } from '../services/dataKernel/contracts.mjs'
import { projectSummary, resolveProject } from './localProjects.js'
import { importItems, objectIdForTitle, rulePath } from './imports.js'

const MAX_SOURCE_FILES = 400
const MAX_SOURCE_FILE_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_BYTES = 32 * 1024 * 1024

// 源目录顶层名 → 类别；Pinax 标准目录名与常见别名（kit 式）都在这里。
const CATEGORY_BY_DIR = Object.freeze({
  正文: 'chapter',
  objects: 'worldbook',
  documents: 'source',
  大纲: 'outline',
  世界书: 'worldbook',
  规则: 'rule',
  约束: 'rule',
  构思: 'idea',
  资料: 'source',
  素材: 'source',
  参考: 'source',
  归档: 'source',
  日志: 'log'
})

const CHAPTER_HEADING = /^\s*(?:#{1,6}\s*)?(?:第\s*([0-9零一二三四五六七八九十百千两]+)\s*[章节回]\s*[·・:：、,，.。_\-—]?\s*([^\n]{0,60})|([0-9]{1,3})\s*[._\-—]\s*([^\n]{1,60}))/u
const CHAPTER_DIR_NAME = /第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回]/u
const OUTLINE_NAME = /大纲|梗概|细纲|分集|节拍/u
const PROSE_NAME = /^(?:小说|正文|原稿|初稿)(?:[.。_-].*)?$/u
const TITLE_NOISE = /^[\s·・:：、,，.。_\-—"'「」『』《》〈〉“”‘’]+|[”“‘’'「」『』《》〈〉\s]+$/gu

const CHINESE_DIGITS = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 两: 2 }
// Explicit classification for JSON-headed source manuscripts imported with wrap.
const KIND_BY_PREFIX = Object.freeze({
  人物: 'entity', 角色: 'entity', 地点: 'entity', 地理: 'entity', 场景: 'entity',
  组织: 'entity', 势力: 'entity', 物品: 'entity', 事件: 'event', 编年: 'event',
  设定: 'concept', 规则: 'concept', 概念: 'concept'
})

function failure(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra })
}

function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim()
}

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/')
}

/** 中文数字 → 阿拉伯数字（支持到千位；认不出返回 null，不猜）。 */
export function parseChapterNumber(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  if (/^\d+$/u.test(text)) return Number(text)
  if (!/^[零一二三四五六七八九十百千两]+$/u.test(text)) return null
  const unit = { 十: 10, 百: 100, 千: 1000 }
  let total = 0
  let current = 0
  for (const char of text) {
    if (CHINESE_DIGITS[char] !== undefined) current = CHINESE_DIGITS[char]
    else if (unit[char]) { total += (current || 1) * unit[char]; current = 0 }
    else return null
  }
  return total + current
}

function cleanTitle(value) {
  const text = normalizeText(String(value ?? '').replace(TITLE_NOISE, ''))
  return text.length >= 2 && /[^\p{P}\s]/u.test(text) ? text.slice(0, 60) : ''
}

const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/gu

/** 单个路径片段的安全化：非法字符与分隔符换成下划线，认不出安全名就返回空串。 */
function safeSegment(value) {
  const text = String(value ?? '').replace(ILLEGAL_NAME_CHARS, '_').replace(TITLE_NOISE, '').replace(/\s+/gu, ' ').trim()
  if (!text || text === '.' || text === '..') return ''
  return text.slice(0, 120)
}

/** 保留源目录层级的项目内相对名（每一段单独安全化）。 */
function safeRelative(tail, name) {
  const dirs = String(tail || '').split('/').map(safeSegment).filter(Boolean)
  const file = safeSegment(name) || '未命名'
  return [...dirs, file].join('/')
}

const BINARY_EXTENSION = /\.(?:jpg|jpeg|png|gif|webp|bmp|tiff|ico|mp3|mp4|m4a|wav|flac|aac|psd|clip|avi|mov|ttf|otf|woff2?|eot|zip|7z|rar|gz|tar|exe|dll|so|dylib|pdf|docx?|xlsx?|pptx?)$/iu
const TEXT_EXTENSION = /\.(?:md|txt|markdown|json)$/iu

function readSourceFile(file) {
  const text = fs.readFileSync(file, 'utf-8')
  if (Buffer.byteLength(text, 'utf-8') > MAX_SOURCE_FILE_BYTES) return null
  // 二进制/非文本：出现 NUL 直接判不可读，避免把乱码灌进项目。
  if (text.includes('\u0000')) return null
  return text
}

function walkSource(root, { maxDepth = 12 }) {
  const found = []
  const symlinks = []
  const tooDeep = []
  function visit(dir, depth, chain) {
    if (depth > maxDepth) { tooDeep.push(relative(root, dir)); return }
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of [...entries].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
      const file = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) { symlinks.push(relative(root, file)); continue }
      if (entry.isDirectory()) {
        if (entry.name === '.kb' || entry.name.startsWith('.')) continue
        // 作者目录里可能已经有桌面轨的 pinax/ 骨架（manuscript/assets/reference），不是导入对象。
        if (depth === 0 && entry.name === 'pinax') continue
        visit(file, depth + 1, [...chain, entry.name])
        continue
      }
      if (entry.isFile()) found.push({ file, relative: relative(root, file), chain: [...chain, entry.name] })
    }
  }
  if (fs.existsSync(root) && fs.statSync(root).isDirectory()) visit(root, 0, [])
  return { files: found, symlinks, tooDeep }
}

function stripExtension(name) {
  return name.replace(/\.(?:md|txt|markdown|json)$/iu, '').trim()
}

/** 从文件名/父目录/正文开头里取章节序号与标题；取不到返回 null（不编）。 */
function chapterShapeOf({ name, parents, text }) {
  const candidates = [stripExtension(name), ...parents.slice().reverse(), ...String(text || '').split('\n').slice(0, 8)]
  for (const candidate of candidates) {
    const line = String(candidate || '')
    const matched = CHAPTER_HEADING.exec(line)
    if (!matched) continue
    const number = parseChapterNumber(matched[1]) ?? parseChapterNumber(matched[3])
    const title = cleanTitle(matched[2] || matched[4] || '')
    if (number !== null || title) return { number, title: title || cleanTitle(stripExtension(line)) || line.trim().slice(0, 20) }
  }
  return null
}

function jsonFrontmatter(text) {
  const matched = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''))
  if (!matched) return null
  try {
    const parsed = JSON.parse(matched[1])
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function guessKind({ cleanName, parents }) {
  const prefix = String(cleanName || '').split(/[-_·]/u)[0]
  if (KIND_BY_PREFIX[prefix]) return KIND_BY_PREFIX[prefix]
  const parent = parents.slice(-1)[0]
  return KIND_BY_PREFIX[parent] || null
}

/** 单文件分类：只认确定性形态，认不出归 skip 并给出原因。 */
function classifyFile({ entry, text, worldbookMode, domains }) {
  const name = path.posix.basename(entry.relative)
  const parents = entry.chain.slice(0, -1)
  const topDir = entry.chain[0]
  const tail = parents.length ? parents.slice(1).join('/') : ''
  const cleanName = stripExtension(name)
  const category = CATEGORY_BY_DIR[topDir]

  if (BINARY_EXTENSION.test(name)) {
    return { decision: 'skip', reason: 'binary-not-importable', detail: '图片/音视频/字体/压缩包/PDF 不是文本导入对象，保留在源目录' }
  }

  if (/\.json$/iu.test(name)) {
    let parsed = null
    try { parsed = JSON.parse(text) } catch { parsed = null }
    if (!parsed) return { decision: 'skip', reason: 'json-invalid', detail: `JSON 解析失败（${entry.relative}）` }

    if ((topDir === '大纲' || topDir === 'narrative') && cleanName.toLowerCase() === 'outline') {
      try { validateNarrative('outline', parsed) }
      catch (error) { return { decision: 'skip', reason: 'outline-json-invalid', detail: error.message } }
      return { decision: 'outline-json', name: 'outline', target: 'narrative/outline.json', nodes: parsed.nodes.length, data: parsed }
    }
    if (topDir === '世界书' && /^(?:graph|manifest)$/iu.test(cleanName)) {
      return {
        decision: 'skip',
        reason: 'graph-owned-by-indexer',
        detail: '关系视图从对象关系自动生成。'
      }
    }
    if (parsed.docId && Array.isArray(parsed.chunks)) {
      return { decision: 'source-json', name: cleanName || '归档', target: `documents/归档/${safeSegment(cleanName) || '归档'}.json`, chunks: parsed.chunks.length, chars: normalizeText(text).length }
    }
    return { decision: 'skip', reason: 'json-not-routed', detail: `未识别的 JSON（${entry.relative}）；只有 大纲/outline.json 与归档格式（含 docId + chunks 数组）的 资料/归档/*.json 有固定去处，不导入外部索引或清单` }
  }

  if (!/\.(?:md|txt|markdown)$/iu.test(name)) {
    return { decision: 'skip', reason: 'not-text', detail: '只导入 md/txt/markdown/json' }
  }

  if (category === 'worldbook') {
    const isAuxiliary = /^0\d[-_]/u.test(name) || /^(?:README|纪律|台账|章账|索引|知识图谱)$/u.test(cleanName) || /^(?:README|纪律|台账|章账)$/u.test(name)
    if (isAuxiliary) {
      return { decision: 'auxiliary', name: cleanName || '世界书辅助', target: `documents/世界书辅助/${safeSegment(cleanName) || '世界书辅助'}.md`, chars: normalizeText(text).length }
    }
    const source = text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
    const external = worldbookMode === 'wrap' && topDir === '世界书' && jsonFrontmatter(source)
    let object
    try {
      if (external) {
        const title = cleanTitle(String(external.title || '')) || cleanName
        const type = guessKind({ cleanName, parents })
        const body = source.replace(/^---[ \t]*\n[\s\S]*?\n---/u, '').trim()
        if (!body || !type) return { decision: 'skip', reason: 'worldbook-unclassified', detail: '条目缺少明确类别或正文。' }
        object = validateWorldObject({
          id: objectIdForTitle(title), title, type, status: 'provisional',
          tags: external.tags ?? [], canonical_facts: body, updatedAt: new Date().toISOString()
        }, { domains })
      } else {
        object = parseWorldObject(source, { domains }).object
      }
    } catch (error) {
      return { decision: 'skip', reason: 'worldbook-not-conform', code: error.code, detail: error.message }
    }
    return { decision: 'worldbook', object, name: object.title, type: object.type,
      wrapped: Boolean(external), target: `objects/${object.id}.md` }
  }

  if (category === 'rule') {
    if (parents.length > 1) return { decision: 'skip', reason: 'rule-nested', detail: `约束只认单层文件（${entry.relative}）；请把内容并入一个文件或放到项目 约束/ 下` }
    return { decision: 'rule', name: cleanName, target: rulePath(cleanName), chars: normalizeText(text).length }
  }

  const inChapterDir = parents.some((dir) => CHAPTER_DIR_NAME.test(dir))
  if (category === 'chapter' || (!category && inChapterDir && PROSE_NAME.test(name))) {
    const shape = chapterShapeOf({ name, parents, text })
    if (!shape) {
      return { decision: 'skip', reason: 'chapter-unidentified', detail: `认不出章节序号与标题（${entry.relative}）；正文需要 第N章 标题或 NNN-标题 形态（文件名、章节目录名或正文开头任一命中），不替作者编号` }
    }
    if (!shape.number) {
      return { decision: 'skip', reason: 'chapter-unnumbered', detail: `有标题但认不出序号（${entry.relative}）；确认后请用 pinax_chapter_import 指定 chapterNumber` }
    }
    return { decision: 'chapter', number: shape.number, title: shape.title || `第${shape.number}章`, target: `manuscript/import-${shape.number}.md` }
  }

  if (inChapterDir) {
    const chapterDir = parents.slice().reverse().find((dir) => CHAPTER_DIR_NAME.test(dir))
    return {
      decision: 'material',
      name: cleanName,
      target: `documents/章节衍生/${safeSegment(chapterDir)}/${safeSegment(cleanName) || '衍生品'}.md`,
      chars: normalizeText(text).length,
      note: '章节目录内的非正文衍生品（剧本/分镜/提示词等），按参考文档收录；不想收可用 exclude 排除'
    }
  }

  if (category === 'outline' || (!category && OUTLINE_NAME.test(name))) {
    return { decision: 'outline', name: cleanName, target: `documents/大纲/${safeRelative(tail, cleanName)}.md`, chars: normalizeText(text).length }
  }
  if (category === 'idea') return { decision: 'idea', name: cleanName, target: `documents/构思/${safeRelative(tail, cleanName)}.md`, chars: normalizeText(text).length }
  if (category === 'source') return { decision: 'source', name: cleanName, target: `documents/${safeRelative(tail, cleanName)}.md`, chars: normalizeText(text).length }
  if (category === 'log') return { decision: 'log', name: cleanName, target: `documents/日志/${safeRelative(tail, cleanName)}.md`, chars: normalizeText(text).length }

  return {
    decision: 'skip',
    reason: 'unmapped',
    detail: `顶层目录「${topDir || path.posix.dirname(entry.relative)}」与文件名都没有固定类别（${entry.relative}）；需要导入请归入 正文/大纲/世界书/规则|约束/构思|素材/资料/日志 之一，或让章节文件位于 第N章-标题/ 目录并命名为 小说.md`
  }
}

function applyItem(writer, item) {
  switch (item.decision) {
    case 'rule': return writer.writeRule({ name: item.name, content: item.text })
    case 'worldbook': return writer.writeObject(item.object)
    case 'chapter': return writer.importChapter({ title: item.title, content: item.text, chapterNumber: item.number })
    case 'outline-json': return writer.writeOutline(item.data)
    default: return writer.writeDocument(item.target, item.text)
  }
}

export function importFolder({
  projectPath,
  projectId,
  sourcePath,
  dryRun = true,
  overwrite = false,
  maxFiles = MAX_SOURCE_FILES,
  include,
  exclude,
  worldbookMode = 'strict'
} = {}) {
  const resolved = resolveProject({ projectPath, projectId })
  const requestedSource = typeof sourcePath === 'string' ? sourcePath.trim() : ''
  if (!requestedSource) throw failure('ERR_SOURCE_REQUIRED', '请提供 sourcePath（要导入的目录绝对路径）。')
  if (!path.isAbsolute(requestedSource)) throw failure('ERR_PATH_NOT_ABSOLUTE', 'sourcePath 必须是绝对路径。')
  const mode = String(worldbookMode || 'strict').trim().toLowerCase()
  if (mode !== 'strict' && mode !== 'wrap') throw failure('ERR_WORLDBOOK_MODE', 'worldbookMode 只能是 strict 或 wrap。')
  const sourceRoot = path.resolve(requestedSource)
  if (!fs.existsSync(sourceRoot) || !fs.statSync(sourceRoot).isDirectory()) {
    throw failure('ERR_DIR_NOT_FOUND', `源目录不存在或不是目录：${sourceRoot}`)
  }
  const source = fs.realpathSync(sourceRoot)
  const inside = (parent, child) => {
    const relative = path.relative(parent, child)
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
  }
  if (inside(resolved.root, source) || inside(source, resolved.root)) {
    throw failure('ERR_SOURCE_IS_PROJECT', '源目录与作品目录不能相同或相互包含。')
  }

  const limit = Math.max(1, Math.min(2000, Number(maxFiles) || MAX_SOURCE_FILES))
  const includePatterns = (Array.isArray(include) ? include : []).map((p) => String(p)).filter(Boolean)
  const excludePatterns = (Array.isArray(exclude) ? exclude : []).map((p) => String(p)).filter(Boolean)
  const hits = (list, file) => list.some((pattern) => file.includes(pattern))

  const scanned = walkSource(sourceRoot, { maxDepth: 12 })
  const plan = []
  const skipped = []
  let bytesSeen = 0
  let considered = 0

  for (const entry of scanned.files) {
    if (considered >= limit) { skipped.push({ file: entry.relative, reason: 'over-limit', detail: `已达 maxFiles=${limit}，其余未处理` }); continue }
    if (includePatterns.length && !hits(includePatterns, entry.relative)) { skipped.push({ file: entry.relative, reason: 'filtered-out', detail: '按 include 白名单排除' }); continue }
    if (excludePatterns.length && hits(excludePatterns, entry.relative)) { skipped.push({ file: entry.relative, reason: 'filtered-out', detail: '按 exclude 排除' }); continue }
    const baseName = path.posix.basename(entry.relative)
    if (BINARY_EXTENSION.test(baseName)) {
      skipped.push({ file: entry.relative, reason: 'binary-not-importable', detail: '图片/音视频/字体/压缩包/PDF 不是文本导入对象，保留在源目录' })
      continue
    }
    if (!TEXT_EXTENSION.test(baseName)) {
      skipped.push({ file: entry.relative, reason: 'not-text', detail: '只导入 md/txt/markdown/json' })
      continue
    }
    const stat = fs.statSync(entry.file)
    if (stat.size > MAX_SOURCE_FILE_BYTES) {
      skipped.push({ file: entry.relative, reason: 'file-too-large', detail: `超过 ${MAX_SOURCE_FILE_BYTES} 字节单文件上限` })
      continue
    }
    if (bytesSeen + stat.size > MAX_TOTAL_BYTES) {
      skipped.push({ file: entry.relative, reason: 'total-too-large', detail: `累计超过 ${MAX_TOTAL_BYTES} 字节上限` })
      continue
    }
    considered++
    bytesSeen += stat.size
    const text = readSourceFile(entry.file)
    if (text === null) { skipped.push({ file: entry.relative, reason: 'unreadable', detail: '读取失败、超限或含二进制字节' }); continue }
    const classified = classifyFile({ entry, text, worldbookMode: mode, domains: resolved.manifest.domains })
    if (classified.decision === 'skip') {
      skipped.push({ file: entry.relative, reason: classified.reason, code: classified.code || null, detail: classified.detail || '' })
      continue
    }
    plan.push({
      source: entry.relative,
      bytes: stat.size,
      chars: classified.chars ?? normalizeText(text).length,
      ...classified,
      text
    })
  }

  // Keep repeated prose in distinct chapters. Only the same destination can be a duplicate.
  const seen = new Map()
  const deduped = []
  const collapsed = []
  for (const item of plan) {
    const previous = seen.get(item.target)
    if (previous) {
      if (previous.text === item.text) collapsed.push({ file: item.source, reason: 'duplicate-content', kept: previous.source })
      else skipped.push({ file: item.source, reason: 'same-slot', detail: previous.source })
      continue
    }
    seen.set(item.target, item)
    deduped.push(item)
  }
  deduped.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity))

  const byDecision = {}
  for (const item of deduped) byDecision[item.decision] = (byDecision[item.decision] || 0) + 1
  const byReason = {}
  for (const item of skipped) byReason[item.reason] = (byReason[item.reason] || 0) + 1

  const warnings = []
  if (scanned.symlinks.length) warnings.push(`已跳过 ${scanned.symlinks.length} 个符号链接。`)
  if (scanned.tooDeep.length) warnings.push(`有 ${scanned.tooDeep.length} 处层级超过 12 层。`)
  const report = {
    mode: dryRun ? 'plan' : 'apply', sourceRoot, project: projectSummary(resolved),
    scanned: scanned.files.length, considered, bytes: bytesSeen, importable: deduped.length,
    collapsedCount: collapsed.length, skippedCount: skipped.length,
    decisions: byDecision, skipReasons: byReason,
    items: deduped.map(({ source, decision, target, name, number, title, type, wrapped, chars }) =>
      ({ source, decision, target, name, number, title, type, wrapped, chars })),
    skipped, collapsed, warnings, written: [], writeFailures: []
  }
  if (dryRun) return report

  withKernelProject(resolved, (query, command) => {
    const writer = importItems(query, command, overwrite)
    for (const item of deduped) {
      try {
        const { file, ...result } = applyItem(writer, item)
        report.written.push({ source: item.source, target: file, ...result })
      } catch (error) {
        report.writeFailures.push({ source: item.source, target: item.target, code: error.code, detail: error.message })
      }
    }
  })
  report.writtenCount = report.written.length
  report.createdCount = report.written.filter(item => item.created).length
  report.reusedCount = report.written.filter(item => item.reused).length
  report.failedCount = report.writeFailures.length
  return report
}
