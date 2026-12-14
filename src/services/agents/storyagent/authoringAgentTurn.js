import { modelEditDecisions } from '../authoring/assistantHistory.js'
import { ASSISTANT_WRITING_METHODS, resolveWritingMethods } from '@pinax/core/agent/assistantWritingMethods'
import { createAuthoringAgentTurn } from '@pinax/core/agent/authoringAgentTurn'
import { getItem } from '../../../composables/useStorage.js'
import { toResolvedTextApiSettings } from '../../textProviderConfigStore.js'
import { recordPromptSnapshot } from '../promptSnapshot.js'
import { recordAgentRequestTrace } from '../agentRequestTrace.js'
const runTurn = createAuthoringAgentTurn({ getItem, toResolvedTextApiSettings, recordPromptSnapshot, recordAgentRequestTrace })

export function runAuthoringAgentTurn({ engine, revision, references, skills, authorQuestion, ...turn }) {
  const prepare = input => {
    const prepared = engine.prepare({ ...input, text: authorQuestion ?? turn.question,
      editDecisions: modelEditDecisions(input.editDecisions), pinnedRefs: references ?? input.pinnedRefs,
      skills: skills ? resolveWritingMethods([...skills, ...ASSISTANT_WRITING_METHODS.filter(row => turn.question.includes('@' + row.label))]) : input.skills })
    if (!revision) return prepared
    prepared.revisionSelections = revision.selections
    prepared.kernel?.serialization?.blocks?.push({ kind: 'assistant-revision', title: revision.title, text: revision.guidance })
    return prepared
  }
  const prepareProposal = async (...args) => {
    const proposal = await engine.prepareProposal(...args)
    return revision ? revision.assess(proposal) : proposal
  }
  const scopedEngine = Object.create(engine, { prepare: { value: prepare }, prepareProposal: { value: prepareProposal } })
  return runTurn({ engine: scopedEngine, ...turn })
}
