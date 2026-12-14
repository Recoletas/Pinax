import { LEXICON_FILE_NAME, parseLexiconFile } from '../../../shared/lexiconFileContract.js'
import { writingRuleDocuments } from '../../../shared/projectWritingContext.mjs'
import { workspacePort } from '../storage/workspaceBinding.js'
import { createKernelClient } from '../writing/desktopProjectBridge.js'

export async function readDocumentBytes(query, { id, contentHash }) {
  const { base64 } = await query('document.read', { id, expectedHash: contentHash })
  return Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))
}

export async function readDocumentText(query, document) {
  return new TextDecoder('utf-8', { fatal: true }).decode(await readDocumentBytes(query, document))
}

const references = workspacePort({
  local: () => () => ({ localRules: [], lexicon: null }),
  kernel: owner => async bookId => {
    if (bookId !== owner.projectId) {
      throw Object.assign(new Error('本书已切换，请重新读取写作约束。'), { code: 'PROJECT_CHANGED' })
    }
    const query = createKernelClient(owner)
    const documents = await query('document.list')
    const dictionary = documents.find(row => row.id === 'documents/' + LEXICON_FILE_NAME)
    const localRules = await Promise.all(writingRuleDocuments(documents).map(async row => ({
      ...row, sourceRef: row.id, content: await readDocumentText(query, row)
    })))
    const lexicon = dictionary ? parseLexiconFile(await readDocumentText(query, dictionary)) : null
    return { localRules, lexicon }
  }
})

export function readProjectReferences(bookId) {
  return references()(bookId)
}
