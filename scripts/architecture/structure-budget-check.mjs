import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'

const root = resolve(import.meta.dirname, '../..')
const srcRoot = join(root, 'src')
const limits = new Map([
  ['src/components/writing/WritingNotebookEditor.vue', [1131, 25]],
  ['src/pages/WorldBookEditor.vue', [1268, 21]],
  ['src/pages/Authoring.vue', [6025, 88]],
  ['src/pages/Experience.vue', [100, 6]],
  ['src/composables/useWorkspaceHost.js', [450, 8]],
  ['src/stores/gameStore.js', [88, 16]]
])

function filesUnder(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

// readdirSync + join 在 Windows 上产出反斜杠路径，路径片段判断必须先归一化，
// 否则 src\__tests__ 匹配不到 '/__tests__/'，测试文件会被当成 production file
// 混进依赖图与 experimental edge / page-owner 统计。
function posixPath(path) {
  return sep === '/' ? path : path.split(sep).join('/')
}

function source(path) {
  return readFileSync(join(root, path), 'utf8')
}

function moduleEdges(code) {
  const edges = []
  const pattern = /(?:import\s+(?:[^'";]+?\s+from\s+)?|export\s+[^'";]+?\s+from\s+|import\s*\()(['"])([^'"]+)\1/g
  for (const match of code.matchAll(pattern)) edges.push(match[2])
  return edges
}

function resolveRelative(from, specifier) {
  if (!specifier.startsWith('.')) return ''
  const base = resolve(dirname(from), specifier)
  for (const candidate of [base, `${base}.js`, `${base}.vue`, join(base, 'index.js')]) {
    if (modules.has(candidate)) return candidate
  }
  return ''
}

const productionFiles = filesUnder(srcRoot).filter((path) => ['.js', '.vue'].includes(extname(path)) && !posixPath(path).includes('/__tests__/'))
const modules = new Set(productionFiles)
const graph = new Map(productionFiles.map((path) => [path, moduleEdges(readFileSync(path, 'utf8'))
  .map((edge) => resolveRelative(path, edge)).filter(Boolean)]))
const cycles = []
const visiting = new Set()
const visited = new Set()
function visit(node, stack = []) {
  if (visiting.has(node)) {
    const start = stack.indexOf(node)
    cycles.push([...stack.slice(start), node].map((path) => relative(root, path)))
    return
  }
  if (visited.has(node)) return
  visiting.add(node)
  for (const next of graph.get(node) || []) visit(next, [...stack, node])
  visiting.delete(node)
  visited.add(node)
}
for (const node of graph.keys()) visit(node)

const rows = [...limits].map(([path, [lineLimit, importLimit]]) => {
  const code = source(path)
  return { path, lines: code.split(/\r?\n/).length, imports: moduleEdges(code).length, lineLimit, importLimit }
})
const serviceRootLimit = 15
const serviceRootCount = readdirSync(join(srcRoot, 'services')).filter((name) => name.endsWith('.js')).length
const experimentalEdges = productionFiles.flatMap((path) => moduleEdges(readFileSync(path, 'utf8'))
  .filter((edge) => edge.includes('experimental/')).map((edge) => `${relative(root, path)} -> ${edge}`))
const repositoryEdges = productionFiles.filter((path) => posixPath(path).includes('/pages/')).flatMap((path) => moduleEdges(readFileSync(path, 'utf8'))
  .filter((edge) => /Repository|Storage|Store/.test(edge)).map((edge) => `${relative(root, path)} -> ${edge}`))

const report = line => process.stdout.write(line + '\n')
report('file/root\tlines/imports\tlimit')
for (const row of rows) report(`${row.path}\t${row.lines}/${row.imports}\t${row.lineLimit}/${row.importLimit}`)
report(`src/services root JS\t${serviceRootCount}\t${serviceRootLimit}`)
report(`production cycles\t${cycles.length}\t0`)
report(`production experimental edges\t${experimentalEdges.length}\t0`)
report(`page repository/storage imports\t${repositoryEdges.length}\treport-only`)
for (const cycle of cycles) report(`cycle: ${cycle.join(' -> ')}`)
for (const edge of experimentalEdges) report(`experimental: ${edge}`)
for (const edge of repositoryEdges) report(`page-owner: ${edge}`)

if (process.argv.includes('--enforce')) {
  const failed = rows.some((row) => row.lines > row.lineLimit || row.imports > row.importLimit)
    || serviceRootCount > serviceRootLimit || cycles.length > 0 || experimentalEdges.length > 0
  if (failed) process.exitCode = 1
}
