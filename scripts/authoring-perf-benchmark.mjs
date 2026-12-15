// Run after vite build: node scripts/authoring-perf-benchmark.mjs
// Optional BASE points to a running preview. Uses synthetic books in fresh browser contexts.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { createWritingAnnotation } from '../src/services/writing/writingAnnotations.js'

// PERF_ANNOTATIONS=0,100,1000 runs the long chapter with the comments panel closed and open.
const densities = process.env.PERF_ANNOTATIONS?.split(',').map(Number)
const scenarios = densities ? densities.flatMap(count => {
  assert(Number.isInteger(count) && count >= 0 && count <= 1000)
  return [false, true].map(open => [`annotations-${count}-${open ? 'open' : 'closed'}`, 1000, 34, count, open])
}) : [
  ['short', 30, 32], ['medium', 300, 32], ['same-text-length', 60, 160],
  ['same-paragraph-count', 300, 112], ['long', 1000, 34]
]
const output = process.env.PERF_OUT_DIR || 'tmp/perf-reports'
const keys = Number(process.env.PERF_TYPING_KEYS || 25)
const moves = Number(process.env.PERF_ARROW_MOVES || 25)
const interval = Number(process.env.PERF_KEY_INTERVAL_MS || 60)
const rounds = Number(process.env.PERF_ROUNDS || 1)
assert([keys, moves, rounds].every(n => Number.isSafeInteger(n) && n > 0))
assert(Number.isFinite(interval) && interval >= 0)
const editorSelector = '.writing-notebook-editor__surface .ProseMirror'

function summarize(samples, expected) {
  assert.equal(samples.length, expected, 'missing or extra browser events')
  const sorted = samples.toSorted((a, b) => a - b)
  const mid = (expected - 1) / 2
  return {
    count: expected,
    medianMs: (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2,
    p95Ms: sorted[Math.ceil(expected * 0.95) - 1]
  }
}

function installProbes(selector) {
  localStorage.setItem('pinax_agent_runtime_policy_v1', JSON.stringify({ enabled: false }))
  window.readManuscript = () => {
    const clone = document.querySelector(selector)?.cloneNode(true)
    if (!clone) return null
    clone.querySelectorAll('.writing-unit-gap, .writing-inline-suggestion, .writing-unit-menu').forEach(node => node.remove())
    return clone.textContent.replace(/\u200b/g, '')
  }
  const probe = window.writingPerf = { input: [], keydown: [], paste: [], tasks: [], writes: [], locks: [], json: {} }
  window.addEventListener('click', e => {
    if (e.target.closest?.('[role="treeitem"]')) probe.chapterClick = performance.now()
  }, true)
  for (const event of ['paste', 'input', 'keydown']) {
    window.addEventListener(event, e => {
      if (!e.target.closest?.(selector) || (event === 'keydown' && e.key !== 'ArrowLeft')) return
      const start = performance.now()
      requestAnimationFrame(() => probe[event].push(performance.now() - start))
    }, true)
  }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) probe.tasks.push({ start: entry.startTime, ms: entry.duration })
  }).observe({ type: 'longtask' })

  const request = navigator.locks.request.bind(navigator.locks)
  navigator.locks.request = (name, ...args) => {
    if (name !== 'pinax-writing-books-save') return request(name, ...args)
    const callback = args.pop()
    const queued = performance.now()
    return request(name, ...args, async lock => {
      const start = performance.now()
      try { return await callback(lock) }
      finally { probe.locks.push({ waitMs: start - queued, heldMs: performance.now() - start }) }
    })
  }
  for (const op of ['parse', 'stringify']) {
    const original = JSON[op]
    JSON[op] = function (...args) {
      const start = performance.now()
      const result = original.apply(this, args)
      const chars = (op === 'parse' ? args[0] : result)?.length
      if (chars >= 50_000) {
        const cost = probe.json[op] ??= { chars: 0, ms: 0 }
        cost.chars += chars
        cost.ms += performance.now() - start
      }
      return result
    }
  }
  const save = Storage.prototype.setItem
  Storage.prototype.setItem = function (key, value) {
    const start = performance.now()
    const result = save.call(this, key, value)
    if (/^(writing_books$|writing_recovery_drafts_v1|pinax:writing-changes:)/.test(key)) {
      probe.writes.push({ key, chars: String(value).length, ms: performance.now() - start, at: start })
    }
    return result
  }
}

async function exerciseAnnotations(page, count, open) {
  // Only the disposable single-book context created by measure() is used here.
  const books = await page.evaluate(() => JSON.parse(localStorage.getItem('writing_books')))
  const chapter = books[0].chapters[0]
  const targets = chapter.editorDocument.content.flatMap(unit => unit.content
    .filter(node => node.content?.[0]?.text?.startsWith('第'))
    .map(node => ({ unit, node })))
  assert.equal(targets.length, 1000)
  chapter.annotations = Array.from({ length: count }, (_, i) => {
    const { unit, node } = targets[Math.floor(i * targets.length / count)]
    return createWritingAnnotation({
      chapterId: chapter.id, unitId: unit.attrs.unitId, unitRevision: unit.attrs.unitRevision,
      nodeId: node.attrs.nodeId, nodeRevision: node.attrs.nodeRevision,
      selector: { start: 0, end: 2, exact: node.content[0].text.slice(0, 2) },
      body: '合成批注 ' + i
    })
  })
  await page.evaluate(value => localStorage.setItem('writing_books', JSON.stringify(value)), books)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator(editorSelector).first().waitFor()
  await page.waitForFunction(n => document.querySelectorAll('.writing-annotation-anchor').length === n, count)
  const panel = page.locator('[data-authoring-inspector="annotations"]')
  if (await panel.isVisible() !== open) await page.locator('button[data-authoring-tool="annotations"]').click()
  await panel.waitFor({ state: open ? 'visible' : 'hidden' })
  const scroll = await page.locator('.wall__dossier-scroll').evaluate(async el => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    el.scrollTop = 0
    const samples = []
    let last = await frame()
    for (let i = 0; i < 30; i++) {
      el.scrollTop += 120
      const now = await frame()
      samples.push(now - last)
      last = now
    }
    if (!el.scrollTop) throw new Error('manuscript did not scroll')
    return samples
  })
  return summarize(scroll, 30)
}

async function measure(page, base, [id, paragraphs, width, count, open]) {
  const seed = '潮水漫过石阶，林昭站在港边看灯。远处钟楼传来回响，守卫在门廊停下脚步。'
  const lines = Array.from({ length: paragraphs }, (_, i) =>
    ('第' + (i + 1) + '段' + seed.repeat(Math.ceil(width / seed.length))).slice(0, width))
  const editor = page.locator(editorSelector).first()
  const title = page.locator('input[aria-label="章节标题"]')
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.addInitScript(installProbes, editorSelector)
  await page.goto(base + '/authoring', { waitUntil: 'domcontentloaded' })
  await page.locator('.wall__pin-cta', { hasText: /新建书稿|建立第一本书/ }).first().click()
  await page.fill('.modal input[placeholder="输入书籍名称"]', '性能基准')
  await page.click('.modal-footer .btn-primary')
  const create = page.locator('.wall__pin-cta', { hasText: '建立第一章' })
  await create.or(editor).first().waitFor()
  if (await create.isVisible()) await create.click()
  await title.fill('第一章 雾港')
  await editor.click()
  await page.waitForTimeout(800)
  const scripts = await page.evaluate(() => {
    const resources = performance.getEntriesByType('resource').filter(r => /\.js($|\?)/.test(r.name))
    return { count: resources.length, decodedBytes: resources.reduce((n, r) => n + r.decodedBodySize, 0) }
  })
  await page.evaluate(() => { window.writingPerf.writes = [] })
  await page.evaluate(text => navigator.clipboard.writeText(text), lines.join('\n\n'))
  await page.keyboard.press('ControlOrMeta+v')
  await page.waitForFunction(() => window.writingPerf.paste.length)
  const stats = await editor.evaluate(el => ({ chars: window.readManuscript().length, paragraphs: el.querySelectorAll('p').length }))
  assert.equal(stats.chars, paragraphs * width, 'paste failed or editor contains extra text')
  const saved = () => page.waitForFunction(() => window.writingPerf.writes.some(w => w.key === 'writing_books' || w.key.startsWith('pinax:writing-changes:')))
  await saved()
  const pasteToRafMs = await page.evaluate(() => window.writingPerf.paste[0])
  let scrollFrames
  if (count != null) {
    scrollFrames = await exerciseAnnotations(page, count, open)
    await editor.click()
  }
  await page.keyboard.press('ControlOrMeta+End')
  await page.waitForTimeout(250)
  const reset = () => page.evaluate(() => {
    Object.assign(window.writingPerf, { start: performance.now(), json: {}, writes: [], locks: [], keydown: [], input: [] })
  })
  const sample = async (key, count) => {
    await reset()
    for (let i = 0; i < count; i++) {
      await page.keyboard.press(key)
      await page.waitForTimeout(interval)
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
    if (key === 'a') await saved()
    return page.evaluate(() => {
      const { start, tasks, ...data } = window.writingPerf
      return { ...data, longTasks: tasks.filter(task => task.start >= start).map(task => task.ms) }
    })
  }
  const arrow = await sample('ArrowLeft', moves)
  const typing = await sample('a', keys)
  const text = await page.evaluate(() => window.readManuscript())
  assert.equal(text.length, stats.chars + keys)
  const directory = page.locator('[data-test="project-directory"]')
  await directory.getByLabel('新建内容', { exact: true }).click()
  await directory.getByRole('button', { name: '章节', exact: true }).click()
  await page.waitForFunction(() => window.readManuscript() === '')
  const started = performance.now()
  await page.getByRole('treeitem', { name: /雾港/ }).click()
  // Playwright may wait for a freshly created directory entry to settle before dispatching the click.
  const restored = () => page.waitForFunction(expected => window.readManuscript() === expected && performance.now(), text)
  const restoredAt = await restored()
  const switchMs = performance.now() - started
  const switchFromClickMs = await restoredAt.evaluate(end => end - window.writingPerf.chapterClick)
  assert(Number.isFinite(switchFromClickMs) && switchFromClickMs >= 0)
  const reload = performance.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await restored()
  const reloadMs = performance.now() - reload
  assert.deepEqual(errors, [])
  return {
    id, paragraphs, width, stats, scripts, switchMs, switchFromClickMs, reloadMs, pasteToRafMs, scrollFrames,
    arrowToRaf: summarize(arrow.keydown, moves), inputToRaf: summarize(typing.input, keys),
    arrowLongTasks: arrow.longTasks, inputAndSaveLongTasks: typing.longTasks,
    storage: { json: typing.json, locks: typing.locks, writes: typing.writes }
  }
}

const results = []
const browser = await chromium.launch()
let server
try {
  if (!process.env.BASE) server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  const base = process.env.BASE || 'http://127.0.0.1:' + server.httpServer.address().port
  for (let round = 1; round <= rounds; round++) {
    for (const scenario of scenarios) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, permissions: ['clipboard-write', 'clipboard-read'] })
      try {
        await context.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ status: 503, body: 'offline' }))
        const result = await measure(await context.newPage(), base, scenario)
        results.push({ round, ...result })
        console.log(round, result.id, result.inputToRaf, result.arrowToRaf)
      } finally { await context.close() }
    }
  }
  await mkdir(output, { recursive: true })
  const file = join(output, 'authoring-perf-' + Date.now() + '.json')
  await writeFile(file, JSON.stringify({ browser: browser.version(), interval, results }, null, 2))
  console.log(file)
} finally {
  await browser.close()
  server?.httpServer.close()
}
