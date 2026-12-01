import process from 'node:process'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const exec = promisify(execFile)
const options = { windowsHide: true, timeout: 9000, maxBuffer: 128 * 1024 }
const bins = ['codex', 'agy']
const setup = 'export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$PATH"; '

export function installationFromFile(file) {
  const unc = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)\\(.+)$/i.exec(file)
  const host = unc?.[1] || ''
  const binary = unc ? '/' + unc[2].split('\\').join('/') : file
  const name = path.win32.basename(binary).toLowerCase().replace(/\.exe$/, '')
  if (!bins.includes(name)) throw new Error('请选择 codex 或 agy 可执行文件。')
  return { name, host, binary }
}

export async function probe({ host, name, binary }) {
  let program
  let args = []
  let node = 'node'
  if (host || process.platform !== 'win32') {
    const shell = host ? 'wsl.exe' : 'bash'
    const prefix = host ? ['-d', host, '--exec', 'bash'] : []
    const result = await exec(shell, [...prefix, '-lc', setup + 'command -v "$1" && command -v node', 'pinax', binary || name], options)
    ;[binary, node] = result.stdout.trim().split(/\r?\n/).slice(-2)
    if (!binary?.startsWith('/') || !node?.startsWith('/')) throw new Error('请检查助手和 Node.js 的安装。')
    program = shell
    args = [...prefix, '-lc', setup + 'exec "$@"', 'pinax', binary]
  } else {
    await exec('node', ['--version'], options)
    binary ||= (await exec('where.exe', [name + '.exe'], options)).stdout.trim().split(/\r?\n/)[0]
    program = binary
  }
  const { stdout } = await exec(program, [...args, '--version'], options)
  return { id: JSON.stringify([host, name]), name, host, binary, node, program, args, version: stdout.trim().slice(0, 100) }
}

export async function discover(imports = []) {
  const hosts = ['']
  if (process.platform === 'win32') {
    try {
      const { stdout } = await exec('wsl.exe', ['-l', '-q'], { ...options, encoding: 'buffer' })
      hosts.push(...stdout.toString('utf16le').replace(/^\uFEFF/, '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('docker-desktop')))
    } catch { /* WSL is optional. */ }
  }
  const candidates = hosts.flatMap(host => bins.map(name => imports.find(item => item.host === host && item.name === name) || { host, name }))
  const found = await Promise.allSettled(candidates.map(probe))
  return found.filter(item => item.status === 'fulfilled').map(item => item.value)
}

export async function runtimeModels(runtime) {
  const codex = runtime.name === 'codex'
  const { stdout } = await exec(runtime.program, [...runtime.args, ...(codex ? ['debug', 'models'] : ['models'])], {
    ...options, timeout: 30000, maxBuffer: 16 * 1024 * 1024
  })
  const models = codex
    ? JSON.parse(stdout).models.filter(model => model.visibility === 'list').map(model => ({ id: model.slug, name: model.display_name || model.slug }))
    : stdout.trim().split(/\r?\n/).filter(line => line.includes('\t')).map(line => {
      const [id, name] = line.split('\t')
      return { id: id.trim(), name: name.trim() }
    })
  if (!models.length) throw new Error('助手没有返回可选模型。请检查 CLI 版本和登录状态。')
  return models
}

export async function runtimePath(runtime, file) {
  if (!runtime.host) return file
  const { stdout } = await exec('wsl.exe', ['-d', runtime.host, '--exec', 'wslpath', '-a', '-u', file], options)
  return stdout.trim()
}
