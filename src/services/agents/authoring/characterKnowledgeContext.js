import { readCharacterKnowledgeEvidence } from "../../memory/ledger/knowledgeLedger.js"
import { normalizeScopeRef, encodeScopeKey } from "../../memory/ledger/ledgerContract.js"

// Waiting may be cancelled without interrupting an already running read-only
// database request. Its late result is observed, but never reaches generation.
function readUntilCancelled(read, input, signal) {
  const cancelled = () => signal.reason || new DOMException('已停止', 'AbortError')
  if (signal?.aborted) return Promise.reject(cancelled())
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancelled())
    signal?.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => {
      if (signal?.aborted) throw cancelled()
      return read(input)
    }).then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort))
  })
}

function requestedActors(projection, turn) {
  const actors = new Map()
  const members = [projection.viewpointCharacter, projection.activeActor, projection.dialogueTarget, ...(projection.presentCharacters || [])].filter(Boolean)
  const add = (id, role) => {
    const key = String(id || '')
    const member = members.find(item => String(item.id) === key)
    if (!key || !member) return
    if (actors.has(key)) actors.get(key).roles.push(role)
    else actors.set(key, { actorId: key, actorName: String(member.name || ''), roles: [role] })
  }
  add(projection.viewpointCharacter?.id, 'viewpoint')
  add(turn?.actorId, turn?.kind === 'dialogue' ? 'speaker' : 'actor')
  if (turn?.kind === 'dialogue') add(turn.targetId, 'listener')
  return [...actors.values()]
}

// Only selected evidence is annotated; actor identities and references are
// captured before IO so a UI switch cannot rename an in-flight request.
export async function readAuthoringCharacterKnowledge({ projectId, projection, turn, manifest, signal, read = readCharacterKnowledgeEvidence } = {}) {
  if (!projectId || projection?.projectId !== projectId || manifest?.target?.projectId !== projectId) return { status: 'not-applicable', block: null }
  const requested = requestedActors(projection, turn)
  if (!requested.length) return { status: 'not-applicable', block: null }
  const frozenManifest = JSON.parse(JSON.stringify(manifest))
  const scope = normalizeScopeRef({ domain: 'book', bookId: projectId }).scope
  const result = await readUntilCancelled(read, { scope, actorKeys: requested.map(actor => actor.actorId) }, signal)
  const knowledge = result?.knowledge
  if (!knowledge?.ok || knowledge.scopeKey !== encodeScopeKey(scope)) return { status: 'unavailable', block: null }
  const allowed = new Map()
  for (const block of frozenManifest.blocks || []) {
    for (const ref of block.sourceRefs || []) {
      if (!allowed.has(ref)) allowed.set(ref, [])
      allowed.get(ref).push(block)
    }
  }
  const sourceRefs = new Set(), actors = [], actorStatuses = []
  for (const requestedActor of requested) {
    const actor = knowledge.actors?.[requestedActor.actorId]
    if (actor?.mode !== 'character') {
      actorStatuses.push({ ...requestedActor, status: 'unrecorded' })
      continue
    }
    const facts = []
    for (const fact of actor.facts || []) {
      const evidence = result.evidenceByFact?.[fact.factVersionId] || []
      const accepted = evidence.filter(item => {
        if (item.scopeKey !== knowledge.scopeKey || !item.quote?.trim() || !item.sourceRevision) return false
        const ref = item.sourceKind === 'chapter-quote' ? `chapter:${item.sourceId}` : ''
        return (allowed.get(ref) || []).some(block => {
          const revision = block.dependencyRevisions?.[ref] || frozenManifest.dependencies?.[ref] || block.revision
          const matches = String(revision || '') === String(item.sourceRevision) && String(block.text || '').includes(item.quote)
          if (matches) sourceRefs.add(ref)
          return matches
        })
      })
      if (!accepted.length) continue
      facts.push({ factVersionId: fact.factVersionId, claim: fact.claim, belief: fact.belief, knownVia: fact.knownVia, knownAtStory: fact.knownAtStory, supersededForCharacter: fact.supersededForCharacter, evidenceIds: accepted.map(item => item.id) })
    }
    actorStatuses.push({ ...requestedActor, status: facts.length ? 'included' : 'no-authorized-evidence' })
    if (facts.length) actors.push({ ...requestedActor, facts })
  }
  if (!actors.length) return { status: actorStatuses.every(actor => actor.status === 'unrecorded') ? 'unrecorded' : 'no-authorized-evidence', block: null, actorStatuses, snapshotVersion: knowledge.snapshotVersion }
  return {
    status: 'included', actorStatuses, snapshotVersion: knowledge.snapshotVersion,
    block: { kind: 'character-knowledge', sourceRefs: [...sourceRefs], content: {
      note: '各人物的消息与信念分别列出，不能互相共享。保留怀疑和旧消息；没有记录不等于一无所知。以下按当前记录读取，不证明此前场景已经知情。',
      snapshotVersion: knowledge.snapshotVersion, actors
    } }
  }
}
