// Static analysis and playback share the same transition function.
function choicesAt(node, flags) {
  return node.choices.filter(choice => Object.entries(choice.when || {}).every(([key, value]) => flags[key] === value))
}

function advance(flags, choice) {
  return { ...flags, ...choice.set }
}

function invalid(message) {
  throw new Error(message)
}

export function inspectInteractiveStory(graph) {
  if (!graph || typeof graph.title !== 'string' || !graph.title.trim() || !Array.isArray(graph.nodes)
      || !graph.nodes.length || graph.nodes.length > 256) invalid('故事需要标题和 1 至 256 个场景')
  const flags = graph.flags ?? {}
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!record(flags) || Object.keys(flags).length > 12) invalid('故事最多支持 12 个布尔状态')
  const validFlags = values => record(values) && Object.entries(values).every(([key, value]) =>
    Object.hasOwn(flags, key) && /^[\w\p{L}-]+$/u.test(key) && typeof value === 'boolean')
  if (!validFlags(flags)) invalid('状态名称或初值无效')
  const nodes = new Map()
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id.trim() || nodes.has(node.id)
        || typeof node.text !== 'string' || !node.text.trim() || !Array.isArray(node.choices)
        || node.choices.length > 32) invalid('场景编号、正文或选项无效')
    nodes.set(node.id, node)
  }
  if (!nodes.has(graph.start)) invalid('开场不存在')
  for (const node of nodes.values()) {
    const labels = new Set()
    for (const choice of node.choices) {
      if (!choice || !nodes.has(choice.to) || typeof choice.label !== 'string' || !choice.label.trim()
          || labels.has(choice.label.trim()) || !validFlags(choice.when ?? {}) || !validFlags(choice.set ?? {})) invalid(node.id + ' 的选项无效')
      labels.add(choice.label.trim())
    }
  }
  const keys = Object.keys(flags)
  const stateKey = (id, state) => JSON.stringify([id, ...keys.map(key => state[key])])
  const reached = new Set(), taken = new Set(), seen = new Set()
  const queue = []
  function visit(id, state) {
    const key = stateKey(id, state)
    if (seen.has(key)) return
    if (seen.size >= 32768) invalid('可达状态超过检查上限 32768')
    seen.add(key)
    queue.push([id, state])
  }
  visit(graph.start, flags)
  for (let index = 0; index < queue.length; index++) {
    const [id, state] = queue[index]
    const node = nodes.get(id)
    reached.add(id)
    const choices = choicesAt(node, state)
    if (!choices.length && node.choices.length) invalid(id + ' 有可达状态没有可选行动')
    const destinations = new Set()
    for (const choice of choices) {
      taken.add(choice)
      const next = advance(state, choice)
      const target = stateKey(choice.to, next)
      if (destinations.has(target)) invalid(id + ' 的多个选项产生完全相同的结果')
      destinations.add(target)
      visit(choice.to, next)
    }
  }
  for (const node of nodes.values()) {
    if (!reached.has(node.id)) invalid('无法到达场景 ' + node.id)
    for (const choice of node.choices) if (!taken.has(choice)) invalid('无法触发选项 ' + choice.label)
  }
  return { scenes: reached.size, states: seen.size }
}

function play(graph, choicesAt, advance) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  let flags = { ...graph.flags }
  document.title = graph.title
  document.querySelector('h1').textContent = graph.title
  function show(id) {
    const node = nodes.get(id)
    document.querySelector('p').textContent = node.text
    const actions = document.querySelector('nav')
    actions.replaceChildren()
    function button(label, run) {
      const button = document.createElement('button')
      button.textContent = label
      button.onclick = run
      actions.append(button)
    }
    for (const choice of choicesAt(node, flags)) button(choice.label, () => {
      flags = advance(flags, choice)
      show(choice.to)
    })
    if (!node.choices.length) button('从头体验', () => { flags = { ...graph.flags }; show(graph.start) })
  }
  show(graph.start)
}

export function exportInteractiveStory(graph) {
  inspectInteractiveStory(graph)
  const data = JSON.stringify(graph).replaceAll('<', '\\u003c')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title></title>
<style>html{color-scheme:light dark}body{max-width:40em;margin:8vh auto;padding:1rem;font:18px/1.8 system-ui}p{white-space:pre-wrap}nav{display:grid;gap:.6em}button{font:inherit;text-align:start;padding:.5em 1em;cursor:pointer}</style>
<main><h1></h1><p aria-live="polite"></p><nav aria-label="行动"></nav></main><script type="application/json" id="story">${data}</script>
<script>(${play})(JSON.parse(document.querySelector('#story').textContent),${choicesAt},${advance})</script></html>`
}
