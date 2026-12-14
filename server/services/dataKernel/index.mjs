import { openKernelDatabase } from './database.mjs'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { parseWorldObject, worldObjectReviewContext } from '@pinax/core/domain/worldObjectContract'
import { decodeText, fileHash, kernelError, kernelPath } from './files.mjs'
import { mapReferences, parseJson, validateChapterOrder, validateNarrative } from './contracts.mjs'
import { validateNotes } from './chapterNotes.mjs'

import { indexSchema, narrativeRefsSchema } from './indexSchema.mjs'
import { countWritingText } from '../../../shared/writingTextMetrics.js'
const roots = [
  ['manuscript', 'manuscript'], ['objects', 'object'], ['narrative', 'narrative'],
  ['documents', 'document'], ['studio', 'studio']
]
const allowed = {
  manuscript: path => path === 'manuscript/order.json' || /\.(txt|md)$/iu.test(path),
  object: path => /^objects\/[^/]+\.md$/iu.test(path),
  narrative: path => /^narrative\/(?:chapters\/)?[^/]+\.json$/iu.test(path) || /^narrative\/explorations\/.+\.md$/iu.test(path),
  document: () => true,
  studio: path => /\.json$/iu.test(path)
}

function scan(root, directory, kind, files, ancestors = new Set()) {
  try {
    const path = kernelPath(root, directory)
    const real = statSync(path)
    if (!real.isDirectory()) return
    const identity = real.dev + ':' + real.ino
    if (ancestors.has(identity)) return
    const visited = new Set([...ancestors, identity])
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name.startsWith('.')) continue
      const relativePath = directory + '/' + entry.name
      if (entry.isDirectory()) {
        if (kind !== 'object') scan(root, relativePath, kind, files, visited)
        continue
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue
      try {
        const file = kernelPath(root, relativePath)
        const stats = statSync(file)
        if (stats.isDirectory() && kind !== 'object') scan(root, relativePath, kind, files, visited)
        else if (stats.isFile() && allowed[kind](relativePath)) {
          files.set(relativePath, { kind, relativePath, file, mtime: stats.mtimeMs, size: stats.size })
        }
      } catch (error) {
        files.set(relativePath, { kind, relativePath, mtime: -1, size: 0, error })
      }
    }
  } catch (error) {
    if (error.code === 'ENOENT') return
    if (error.code !== 'PATH_ESCAPE_DENIED') throw error
    files.set(directory, { kind, relativePath: directory, mtime: -1, size: 0, error })
  }
}

function parseFile(kind, relativePath, bytes, domains) {
  if (kind === 'document') return {}
  if (kind === 'object') return parseWorldObject(decodeText(bytes), { domains })
  if (relativePath === 'manuscript/order.json') validateChapterOrder(parseJson(decodeText(bytes), relativePath))
  else if (kind === 'manuscript') return { wordCount: countWritingText(decodeText(bytes)) }
  if (kind === 'narrative' && relativePath.startsWith('narrative/chapters/')) {
    const chapterId = relativePath.slice('narrative/chapters/'.length, -5)
    return { references: validateNotes(parseJson(decodeText(bytes), relativePath), chapterId) }
  }
  if (kind === 'narrative' && /^narrative\/[^/]+\.json$/u.test(relativePath)) {
    const name = relativePath.slice('narrative/'.length, -5)
    return { references: validateNarrative(name, parseJson(decodeText(bytes), relativePath)) }
  }
  if (relativePath === 'studio/map.json') return { references: mapReferences(parseJson(decodeText(bytes), relativePath)) }
  return {}
}

function diagnostic(error) {
  return JSON.stringify({ code: error.code || 'PARSE_ERROR', message: error.message, ...error.details })
}

export function openIndex(root, indexPath, { read = readFileSync } = {}) {
  const db = openKernelDatabase(indexPath)
  try {
    db.transaction(() => {
      const current = db.pragma('user_version', { simple: true })
      if (current === 3) return
      if (current > 3) throw kernelError('INDEX_VERSION_UNSUPPORTED', 'Rebuild the derived index with this Kernel version')
      if (current === 0) {
        db.exec(indexSchema)
        db.exec("INSERT INTO schema_migrations VALUES (1, '2026-12-11T00:00:00.000Z')")
      } else {
        if (current === 1) db.exec('ALTER TABLE project_files ADD COLUMN word_count INTEGER')
        db.exec('ALTER TABLE narrative_refs RENAME TO previous_refs')
        db.exec(narrativeRefsSchema)
        db.exec('INSERT INTO narrative_refs SELECT * FROM previous_refs; DROP TABLE previous_refs')
      }
      if (current < 2) db.exec("INSERT INTO schema_migrations VALUES (2, '2026-12-12T00:00:00.000Z')")
      db.exec("INSERT INTO schema_migrations VALUES (3, '2026-12-13T00:00:00.000Z'); PRAGMA user_version = 3")
    }).immediate()
  } catch (error) {
    db.close()
    throw error
  }

  const prepare = sql => db.prepare(sql)
  const fileRows = prepare('SELECT * FROM project_files')
  const lookupSource = prepare('SELECT object_id FROM object_sources WHERE relative_path = ?')
  const removeFile = prepare('DELETE FROM project_files WHERE relative_path = ?')
  const putFile = prepare('INSERT INTO project_files VALUES (@relativePath, @kind, @mtime, @size, @hash, @error, @wordCount)')
  const putObjectSource = prepare('INSERT INTO object_sources VALUES (?, ?, ?)')
  const putReferenceSource = prepare('INSERT INTO reference_sources VALUES (?, ?)')
  const objectSources = prepare('SELECT * FROM object_sources WHERE object_id = ? ORDER BY relative_path')
  const deleteObject = prepare('DELETE FROM objects WHERE id = ?')
  const deleteFts = prepare('DELETE FROM objects_fts WHERE object_id = ?')
  const markError = prepare('UPDATE project_files SET parse_error = ? WHERE relative_path = ?')
  const putObject = prepare(`INSERT INTO objects VALUES (
    @id, @relativePath, @type, @title, @status, @canonical_facts, @in_universe_notes,
    @open_questions, @author_notes, @rawBody, @updatedAt
  )`)
  const putFts = prepare('INSERT INTO objects_fts (object_id,title,aliases,raw_body) VALUES (?, ?, ?, ?)')
  const facetFields = ['aliases', 'domains', 'tags']
  const putFacets = Object.fromEntries(facetFields.map(field => [field, prepare('INSERT INTO object_' + field + ' VALUES (?, ?)')]))
  const putRelation = prepare('INSERT INTO object_relations VALUES (?, ?, ?, ?, ?, ?, ?)')
  const referenceRows = prepare('SELECT payload FROM reference_sources ORDER BY relative_path')
  const putRef = prepare('INSERT OR IGNORE INTO narrative_refs VALUES (@sourceKind, @sourceId, @targetKind, @targetId)')
  const selectObjects = prepare('SELECT * FROM objects ORDER BY id')
  const selectObject = prepare('SELECT * FROM objects WHERE id = ?')
  const selectSource = prepare('SELECT s.payload, f.content_hash, s.relative_path FROM object_sources s JOIN project_files f USING(relative_path) WHERE s.object_id = ?')
  const selectRefs = prepare("SELECT source_kind AS sourceKind, source_id AS sourceId, target_kind AS targetKind, target_id AS targetId FROM narrative_refs WHERE target_kind = 'object' AND target_id = ? ORDER BY source_kind, source_id")
  const relationColumns = 'source_id AS sourceId, relation_type AS relationType, target_id AS targetId, period, stance, covert, confidence'
  const edgesFrom = prepare('SELECT ' + relationColumns + ' FROM object_relations WHERE source_id = ? ORDER BY relation_type, target_id')
  const edgesTo = prepare('SELECT ' + relationColumns + ' FROM object_relations WHERE target_id = ? ORDER BY relation_type, source_id')
  const dangling = prepare('SELECT ' + relationColumns + ' FROM object_relations WHERE target_id NOT IN (SELECT id FROM objects) ORDER BY source_id, relation_type, target_id')
  const errors = prepare('SELECT relative_path AS relativePath, parse_error FROM project_files WHERE parse_error IS NOT NULL ORDER BY relative_path')
  const manuscriptMetadata = prepare("SELECT byte_length AS bytes, content_hash AS contentHash, word_count AS wordCount, mtime_ms AS modifiedAt FROM project_files WHERE relative_path = ? AND kind = 'manuscript' AND parse_error IS NULL")
  const escapeLike = value => value.replace(/[~%_]/gu, char => '~' + char)

  function refreshObject(id) {
    deleteObject.run(id)
    deleteFts.run(id)
    const sources = objectSources.all(id)
    if (sources.length > 1) {
      const error = diagnostic(kernelError('DUPLICATE_OBJECT_ID', 'Duplicate object ID: ' + id, { id }))
      for (const source of sources) markError.run(error, source.relative_path)
      return
    }
    const source = sources[0]
    if (!source) return
    const { object, rawBody } = JSON.parse(source.payload)
    markError.run(null, source.relative_path)
    putObject.run({ ...object, rawBody, relativePath: source.relative_path })
    putFts.run(id, object.title, (object.aliases || []).join('\n'), rawBody)
    for (const field of facetFields) {
      for (const value of object[field] || []) putFacets[field].run(id, value)
    }
    for (const relation of object.relations || []) {
      putRelation.run(id, relation.type, relation.target, relation.period ?? '', relation.stance ?? '',
        Number(relation.covert ?? false), relation.confidence ?? 'established')
    }
  }

  const getDomains = prepare("SELECT value FROM index_configuration WHERE key='domains'")
  const setDomains = prepare("INSERT OR REPLACE INTO index_configuration VALUES ('domains', ?)")
  const sync = db.transaction(({ domains, force = new Set() } = {}) => {
    const domainKey = JSON.stringify([...domains].sort())
    const reparseObjects = getDomains.get()?.value !== domainKey
    if (reparseObjects) setDomains.run(domainKey)
    const scanned = new Map()
    for (const [directory, kind] of roots) scan(root, directory, kind, scanned)
    const existing = new Map(fileRows.all().map(row => [row.relative_path, row]))
    const dirtyObjects = new Set()
    let refsChanged = false
    function remove(path, kind) {
      const id = lookupSource.get(path)?.object_id
      if (id) dirtyObjects.add(id)
      if (['narrative', 'studio'].includes(kind)) refsChanged = true
      removeFile.run(path)
    }
    for (const [path, previous] of existing) if (!scanned.has(path)) remove(path, previous.kind)
    for (const [path, file] of scanned) {
      const previous = existing.get(path)
      const backfill = file.kind === 'manuscript' && path !== 'manuscript/order.json' && previous?.word_count === null && !previous.parse_error
      if (previous && previous.mtime_ms === file.mtime && previous.byte_length === file.size &&
          !backfill && !force.has(path) && !(reparseObjects && file.kind === 'object')) continue
      if (previous) remove(path, file.kind)
      let output
      let problem
      let hash = ''
      try {
        if (file.error) throw file.error
        const bytes = read(file.file)
        hash = fileHash(bytes)
        output = parseFile(file.kind, path, bytes, domains)
      } catch (error) { problem = diagnostic(error) }
      putFile.run({ ...file, hash, error: problem || null, wordCount: output?.wordCount ?? null })
      if (output?.object) {
        putObjectSource.run(path, output.object.id, JSON.stringify(output))
        dirtyObjects.add(output.object.id)
      }
      if (output?.references?.length) {
        putReferenceSource.run(path, JSON.stringify(output.references))
        refsChanged = true
      }
    }
    for (const id of [...dirtyObjects].sort()) refreshObject(id)
    if (refsChanged) {
      db.exec('DELETE FROM narrative_refs')
      for (const row of referenceRows.all()) for (const ref of JSON.parse(row.payload)) putRef.run(ref)
    }
  })

  function getPublicObject(id) {
    const row = selectObject.get(id)
    if (!row || row.status === 'deprecated') return null
    const source = selectSource.get(id)
    const { title, type, aliases, tags, domains, status, canonical_facts } = JSON.parse(source.payload).object
    const visible = other => edge => !edge.covert && edge.confidence === 'established'
      && selectObject.get(edge[other])?.status === 'canon'
    return { id, title, type, aliases, tags, domains, status, relativePath: source.relative_path, contentHash: source.content_hash,
      canonical_facts: status === 'canon' ? canonical_facts : '',
      outbound: status === 'canon' ? edgesFrom.all(id).filter(visible('targetId')) : [],
      inbound: status === 'canon' ? edgesTo.all(id).filter(visible('sourceId')) : [] }
  }

  function getObject(id, graphDepth) {
    const row = selectObject.get(id)
    if (!row) return null
    const source = selectSource.get(id)
    const graph = { nodes: [], edges: [] }
    const pending = [[id, 0]]
    const visited = new Set([id])
    const seenEdges = new Set()
    for (const [nextId, depth] of pending) {
      const node = selectObject.get(nextId)
      if (!node) continue
      graph.nodes.push({ id: nextId, title: node.title, type: node.type })
      if (depth === graphDepth) continue
      for (const edge of [...edgesFrom.all(nextId), ...edgesTo.all(nextId)]) {
        const key = JSON.stringify(edge)
        if (!seenEdges.has(key)) graph.edges.push(edge)
        seenEdges.add(key)
        const peer = edge.sourceId === nextId ? edge.targetId : edge.sourceId
        if (visited.has(peer)) continue
        visited.add(peer)
        pending.push([peer, depth + 1])
      }
    }
    return {
      ...JSON.parse(source.payload).object, relativePath: source.relative_path, contentHash: source.content_hash,
      outbound: edgesFrom.all(id), inbound: edgesTo.all(id), narrativeRefs: selectRefs.all(id), graph
    }
  }

  function query({ q, type, domain, tag, status, name, exactName, visibleOnly, canonSearch, limit, offset, includeTotal }) {
    const conditions = []
    const args = {}
    if (q) {
      if (Array.from(q).length >= 3) {
        conditions.push('o.id IN (SELECT object_id FROM objects_fts WHERE objects_fts MATCH @query)')
        args.query = '"' + q.replaceAll('"', '""') + '"'
      } else {
        conditions.push("o.id IN (SELECT object_id FROM objects_fts WHERE title LIKE @query ESCAPE '~' OR aliases LIKE @query ESCAPE '~' OR raw_body LIKE @query ESCAPE '~')")
        args.query = '%' + escapeLike(q) + '%'
      }
      if (canonSearch) {
        conditions.push("o.status = 'canon'")
        conditions.push(`(o.title LIKE @canonPhrase ESCAPE '~' OR o.canonical_facts LIKE @canonPhrase ESCAPE '~'
          OR EXISTS (SELECT 1 FROM object_aliases a WHERE a.object_id = o.id AND a.alias LIKE @canonPhrase ESCAPE '~'))`)
        args.canonPhrase = '%' + escapeLike(q) + '%'
      }
    }
    for (const [key, value] of Object.entries({ type, status, domain, tag })) {
      if (value === undefined) continue
      args[key] = value
      const facet = { domain: 'object_domains', tag: 'object_tags' }[key]
      conditions.push(facet ? `o.id IN (SELECT object_id FROM ${facet} WHERE ${key} = @${key})` : `o.${key} = @${key}`)
    }
    if (name) {
      const match = exactName ? '= @name COLLATE NOCASE' : "LIKE @name ESCAPE '~'"
      conditions.push(`(o.title ${match} OR EXISTS (SELECT 1 FROM object_aliases a WHERE a.object_id = o.id AND a.alias ${match}))`)
      args.name = exactName ? name : '%' + escapeLike(name) + '%'
    }
    if (visibleOnly) conditions.push("o.status <> 'deprecated'")
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''
    const items = prepare(`SELECT o.id, o.title, o.type, o.status, o.relative_path AS relativePath, f.content_hash AS contentHash,
      (SELECT json_group_array(alias ORDER BY alias) FROM object_aliases WHERE object_id = o.id) AS aliases,
      (SELECT json_group_array(domain ORDER BY domain) FROM object_domains WHERE object_id = o.id) AS domains,
      (SELECT json_group_array(tag ORDER BY tag) FROM object_tags WHERE object_id = o.id) AS tags
      FROM objects o JOIN project_files f USING(relative_path)${where} ORDER BY o.title, o.id LIMIT @limit OFFSET @offset`).all({ ...args, limit, offset })
      .map(row => ({ ...row, aliases: JSON.parse(row.aliases), domains: JSON.parse(row.domains), tags: JSON.parse(row.tags) }))
    if (!includeTotal) return items
    const { total } = prepare('SELECT COUNT(*) AS total FROM objects o' + where).get(args)
    return { items, total }
  }

  return {
    sync: options => sync.immediate(options),
    close: () => db.close(),
    getObject, getPublicObject, query,
    worldbookRevision() {
      const rows = prepare(`SELECT o.id, f.content_hash FROM objects o JOIN project_files f USING(relative_path)
        WHERE o.status = 'canon' ORDER BY o.title, o.id`).all()
      return fileHash(JSON.stringify(rows.map(row => [row.id, row.content_hash])))
    },
    directory(nonCanonical) {
      const rows = prepare(`SELECT s.payload, f.relative_path AS relativePath, f.content_hash AS contentHash FROM objects o JOIN project_files f USING(relative_path)
        JOIN object_sources s USING(relative_path) WHERE (o.status <> 'canon') = ? ORDER BY o.title, o.id`).all(Number(nonCanonical)).map(row => ({ ...JSON.parse(row.payload).object, relativePath: row.relativePath, contentHash: row.contentHash }))
      const ids = new Set(rows.map(row => row.id))
      return rows.map(({ id, type, title, status, updatedAt, aliases, tags, domains, profile, canonical_facts, relations, relativePath, contentHash }) => ({
        id, type, title, status, updatedAt, aliases, tags, domains, profile, canonical_facts, relativePath, contentHash,
        relations: nonCanonical ? [] : (relations || []).filter(edge => ids.has(edge.target) && !edge.covert && (edge.confidence || 'established') === 'established')
      }))
    },
    isCanonical(id) {
      return selectObject.get(id)?.status === 'canon'
    },
    reviewContext: () => worldObjectReviewContext(selectObjects.all()),
    listDanglingRelations: () => dangling.all(),
    listErrors: () => errors.all().map(({ relativePath, parse_error }) => ({ relativePath, ...JSON.parse(parse_error) })),
    documents() {
      return prepare("SELECT relative_path AS id, byte_length AS bytes, content_hash AS contentHash FROM project_files WHERE kind = 'document' AND parse_error IS NULL ORDER BY relative_path").all()
    },
    chapterMetadata: path => manuscriptMetadata.get(path),
    sourcePaths: id => objectSources.all(id).map(row => row.relative_path)
  }
}
