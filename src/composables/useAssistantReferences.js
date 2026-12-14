import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, shallowRef, unref, watch } from 'vue'
import { parseAssistantFiles, REFERENCE_LIMIT } from '../services/agents/authoring/assistantReferences.js'
import { workspaceBinding } from '../services/storage/workspaceBinding.js'

export function useAssistantReferences(props, emit) {
  const referencePicker = ref('')
  const referenceQuery = ref('')
  const referenceSearch = ref(null)
  const fileInput = ref(null)
  const fileLoading = ref(false)
  const fileError = ref('')
  const catalogue = shallowRef({})
  const catalogueError = ref('')
  let controller
  let selectionOwner

  function loadCatalogue(section) {
    catalogueError.value = ''
    try {
      catalogue.value = props.assistant?.agentContext?.({ section }) || {}
    } catch (error) {
      catalogue.value = {}
      catalogueError.value = error.message
    }
  }
  const referenceCandidates = computed(() => {
    if (!referencePicker.value) return []
    const entries = catalogue.value[referencePicker.value + 'Entries'] || []
    const query = referenceQuery.value.trim().toLocaleLowerCase()
    return entries.filter(entry => !query || [entry.title, ...(entry.aliases || [])].some(value => value?.toLocaleLowerCase().includes(query)))
  })
  function selectCategory(section) {
    referencePicker.value = section
    referenceQuery.value = ''
    // A delayed <details> close can follow an @ input event. Only reset the
    // picker here. The shared catalogue belongs to the active conversation.
    if (!section) return
    loadCatalogue(section)
    nextTick(() => referenceSearch.value?.focus({ preventScroll: true }))
  }

  const references = computed(() => props.agentState.refs || [])
  const atLimit = computed(() => references.value.length >= REFERENCE_LIMIT)
  function referenceSelected(entry) {
    return references.value.some(ref => ref.id === entry.id && ref.type === entry.type)
  }
  function removeReference(entry) {
    props.assistant.setAgentReferences(references.value.filter(ref => ref.id !== entry.id || ref.type !== entry.type))
    fileError.value = ''
  }
  function addReferences(entries) {
    const selected = new Map(references.value.map(entry => [entry.type + ':' + entry.id, entry]))
    for (const entry of entries) selected.set(entry.type + ':' + entry.id, entry)
    if (selected.size > REFERENCE_LIMIT) { fileError.value = '每轮最多引用 8 项。'; return false }
    fileError.value = ''
    if (props.assistant?.setAgentReferences([...selected.values()]) === false) return false
    if (props.agentState.enabled) emit('select-intent', 'agent')
    return true
  }
  function toggleReference(entry) {
    if (referenceSelected(entry)) removeReference(entry)
    else addReferences([entry])
  }
  function openAttachment() {
    selectionOwner = workspaceBinding()
    fileInput.value.click()
  }
  async function attachFiles(event) {
    const files = Array.from(event.target.files)
    event.target.value = ''
    if (!files.length || !selectionOwner || selectionOwner !== workspaceBinding() || fileLoading.value) return
    if (files.length > REFERENCE_LIMIT) { fileError.value = '每轮最多引用 8 项。'; return }
    controller = new AbortController()
    const { signal } = controller
    fileError.value = ''
    fileLoading.value = true
    try {
      const attachments = await parseAssistantFiles(files, signal)
      if (!signal.aborted && selectionOwner === workspaceBinding()) addReferences(attachments)
    } catch (error) {
      if (!signal.aborted) fileError.value = error.message
    } finally {
      if (!signal.aborted) { fileLoading.value = false; controller = null }
    }
  }
  function reset() {
    controller?.abort()
    selectionOwner = null
    fileLoading.value = false
    fileError.value = ''
    catalogue.value = {}
    catalogueError.value = ''
    selectCategory('')
  }
  watch(() => props.projectId, reset)
  watch(() => unref(props.assistant?.sessions)?.find(row => row.active)?.sessionId, (_, previous) => {
    // The first attachment materializes the draft's session without changing its owner.
    if (previous) reset()
  })
  onDeactivated(reset)
  onBeforeUnmount(reset)
  return {
    catalogue, catalogueError, loadCatalogue, referencePicker, referenceQuery, referenceSearch, referenceCandidates, selectCategory,
    references, atLimit, referenceSelected, toggleReference, addReferences, removeReference,
    fileInput, fileLoading, fileError, openAttachment, attachFiles
  }
}
