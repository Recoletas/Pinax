import { check, nonempty, parseJson, record, validateHash } from './contracts.mjs'
import { checkHash, decodeText, fileHash, kernelError, kernelPath, publishFile, readFileState } from './files.mjs'

const paths = {
  media: 'assets/media.json', illustrations: 'studio/illustrations.json',
  poetry: 'studio/poetry-images.json', materials: 'studio/assets.json'
}
const manifestPath = 'assets/binaries.json'
const owned = (root, path) => kernelPath(root, path, { privateFile: true })
const encode = items => JSON.stringify(items, null, 2) + '\n'
const version = row => row ? fileHash(JSON.stringify(row)) : null
const mediaFolders = new Map([['image', 'images'], ['audio', 'audio'], ['video', 'video']])
const normalizeKind = mime => mediaFolders.get(mime.split('/')[0]) || 'documents'
const pathFor = row => 'assets/' + normalizeKind(row.mimeType) + '/' + row.sha256
const validId = id => nonempty(id) && id.length <= 512 && !/[\\/]/u.test(id) && !['.', '..'].includes(id)
const validMime = type => typeof type === 'string' && /^[\w.+-]+\/[\w.+-]+$/u.test(type)

function readItems(root, path) {
  const { bytes, hash } = readFileState(owned(root, path))
  const items = bytes ? parseJson(decodeText(bytes), path) : []
  check(Array.isArray(items), path, '媒体目录必须是数组')
  return { items, contentHash: hash }
}

function validateItems(items, kind, projectId) {
  check(Array.isArray(items), kind, '无效的媒体目录')
  const ids = new Set()
  for (const item of items) {
    check(record(item) && validId(item.id) && !ids.has(item.id), kind, '媒体标识无效或重复')
    ids.add(item.id)
    check(!item.projectId || item.projectId === projectId, 'projectId', '素材属于其他作品', 'PROJECT_CHANGED')
    check(!item.data && !item.binary && !item.blob, kind, '媒体文件不能嵌入目录')
  }
}

function catalog(root, kind, projectId) {
  check(typeof kind === 'string' && Object.hasOwn(paths, kind), 'kind', '无效的素材目录')
  const list = readItems(root, paths[kind])
  validateItems(list.items, kind, projectId)
  return list
}

function bindings(root) {
  const list = readItems(root, manifestPath)
  const ids = new Set()
  for (const item of list.items) {
    check(record(item) && validId(item.id) && !ids.has(item.id) && validMime(item.mimeType) &&
      Number.isSafeInteger(item.byteLength) && item.byteLength >= 0, 'binary', '媒体绑定格式错误')
    validateHash(item.sha256)
    ids.add(item.id)
  }
  return list
}

export function queryAssets(root, projectId, operation, { kind, id }) {
  if (operation === 'asset.list') return catalog(root, kind, projectId)
  const list = bindings(root)
  if (operation === 'asset.listBinary') return list.items.map(item => item.id)
  check(validId(id), 'id', '无效的媒体标识')
  const row = list.items.find(item => item.id === id)
  if (!row) return null
  const path = pathFor(row)
  const { bytes } = checkHash(owned(root, path), row.sha256, path)
  return { ...row, contentHash: version(row), base64: bytes.toString('base64') }
}

function saveCatalog(root, projectId, { kind, items, expectedHash }) {
  const list = catalog(root, kind, projectId)
  check(list.contentHash === expectedHash, kind, '素材目录已更新，请重新载入', 'CONFLICT')
  validateItems(items, kind, projectId)
  const text = encode(items)
  const relativePath = paths[kind]
  return { changes: [{ relativePath, text, expectedHash }], result: { relativePath, contentHash: fileHash(text) } }
}

export function prepareAssetWrite(root, projectId, operation, input) {
  const { id, expectedHash } = input
  validateHash(expectedHash, { nullable: true })
  if (operation === 'asset.save') return saveCatalog(root, projectId, input)
  check(validId(id), 'id', '无效的媒体标识')
  const index = bindings(root)
  const prior = index.items.find(item => item.id === id)
  check(version(prior) === expectedHash, 'expectedHash', '媒体版本已变更', 'CONFLICT')
  const rows = index.items.filter(item => item.id !== id)
  let row
  if (operation === 'asset.putBinary') {
    const { mimeType, base64 } = input
    check(validMime(mimeType), 'mimeType', '无效的媒体类型')
    const bytes = input.bytes instanceof Uint8Array ? input.bytes :
      typeof base64 === 'string' ? Buffer.from(base64, 'base64') : null
    check(bytes && (base64 === undefined || bytes.toString('base64') === base64), 'bytes', '无效的二进制媒体')
    row = { id, mimeType, sha256: fileHash(bytes), byteLength: bytes.byteLength }
    const relativePath = pathFor(row)
    const target = owned(root, relativePath)
    const existing = readFileState(target)
    if (existing.bytes === null) {
      // Publish the immutable content first. A crash can leave unreferenced
      // content but never a visible binding to a partial file.
      publishFile(root, owned(root, '.pinax/tmp'), { relativePath, expectedHash: null, text: bytes })
    } else if (existing.hash !== row.sha256) throw kernelError('CONFLICT', '媒体内容校验不一致', { relativePath })
    rows.push(row)
  }
  const changes = [{ relativePath: manifestPath, expectedHash: index.contentHash, text: encode(rows) }]
  if (prior && !rows.some(item => pathFor(item) === pathFor(prior))) {
    owned(root, pathFor(prior))
    changes.push({ relativePath: pathFor(prior), text: null, expectedHash: prior.sha256 })
  }
  return { changes, result: { id, contentHash: version(row) } }
}
