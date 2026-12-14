import { computed, ref } from 'vue'
import {
  createWorldbookMaintenanceServices,
  findWorldbookAuditTargets,
  WORLDBOOK_MAINTENANCE_MODES
} from '../services/worldbook/worldbookMaintenance'
import { createSettingsPageDispatcher } from '../services/agents/settings/settingsTaskDispatcher'
import { createSettingsMaintenanceWorkflow } from '../services/agents/settings/settingsMaintenanceWorkflow'

export function useWorldbookAiAssist({
  worldStore, activeWorldbook, worldbookForm, entries, selectedEntryIds, splitKeywords
}) {
  // 设定 Agent 调度入口：高级编辑维护统一走 canonical settings.maintenance.audit 任务。
  const settingsDispatcher = createSettingsPageDispatcher({
    adapters: {
      settingsMaintenance: createSettingsMaintenanceWorkflow(createWorldbookMaintenanceServices())
    }
  })
  const styleBusy = ref(false), styleMessage = ref('')

  async function describeSampleStyle() {
    const id = activeWorldbook.value.id, sample = worldbookForm.examples, previous = worldbookForm.writingStyle
    styleBusy.value = true
    styleMessage.value = ''
    try {
      const { sendChat, getResolvedApiSettings } = await import('../services/api.js')
      const reply = await sendChat([
        { role: 'system', content: '分析样文中反复出现的视角、词汇、对白、句长与段落节奏，写成作者可编辑的简短文风指导。把一次性的情节和人名留在样文中。只输出指导正文。' },
        { role: 'user', content: sample }
      ], null, null, await getResolvedApiSettings('utility'))
      if (id !== activeWorldbook.value?.id || sample !== worldbookForm.examples || previous !== worldbookForm.writingStyle) return
      if (!reply.content?.trim()) throw new Error('模型没有返回文风描述')
      worldbookForm.writingStyle = reply.content.trim()
      styleMessage.value = '文风草稿已填入，可编辑后保存。'
    } catch (error) { if (id === activeWorldbook.value?.id) styleMessage.value = error.message }
    finally { styleBusy.value = false }
  }
  const maintenanceOpen = ref(false)
  const maintenanceMode = ref(WORLDBOOK_MAINTENANCE_MODES.AUDIT)
  const maintenanceBrief = ref('')
  const maintenanceWorking = ref(false)
  const maintenanceApplying = ref(false)
  const maintenanceError = ref('')
  const maintenanceSummary = ref('')
  const maintenanceCandidates = ref([])
  const maintenanceRevision = ref('')
  const maintenanceTouchedEntryIds = ref(new Set())
  const maintenanceCompleted = ref(false)
  const maintenanceModes = [
    {
      value: WORLDBOOK_MAINTENANCE_MODES.CREATE,
      label: '新增设定',
      description: '按自然语言提出新内容'
    },
    {
      value: WORLDBOOK_MAINTENANCE_MODES.AUDIT,
      label: '审查整理',
      description: '找重复、重叠和冲突'
    },
    {
      value: WORLDBOOK_MAINTENANCE_MODES.REFINE,
      label: '完善选中',
      description: '围绕已选条目改写'
    }
  ]
  const maintenanceCandidateCount = computed(() => findWorldbookAuditTargets(entries.value, {
    brief: maintenanceBrief.value
  }).length)
  const maintenanceStale = computed(() => Boolean(maintenanceRevision.value)
    && String(activeWorldbook.value?.updatedAt || '') !== maintenanceRevision.value)
  const maintenancePlaceholder = computed(() => {
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.AUDIT) {
      return '可选：补充审查重点，例如“重点检查角色关系和历史年代是否冲突”。'
    }
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.REFINE) {
      return '例如：保留已有时间线，补充这个势力与北境盐路的利益关系，不要创造新年代。'
    }
    return '例如：增加一个控制北境盐路的商会，和霜港存在利益冲突，但不要改变已有历史。'
  })
  const maintenanceActionLabel = computed(() => {
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.AUDIT) return '开始审查'
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.REFINE) return '生成修改建议'
    return '生成新增候选'
  })
  const maintenanceCanRun = computed(() => {
    if (maintenanceWorking.value) return false
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.REFINE) {
      return selectedEntryIds.value.length > 0 && Boolean(maintenanceBrief.value.trim())
    }
    if (maintenanceMode.value === WORLDBOOK_MAINTENANCE_MODES.AUDIT) return maintenanceCandidateCount.value > 0
    return Boolean(maintenanceBrief.value.trim())
  })

  function toggleMaintenance() {
    maintenanceOpen.value = !maintenanceOpen.value
    if (!maintenanceOpen.value) return
    maintenanceError.value = ''
    maintenanceCompleted.value = false
  }

  function maintenanceActionLabelFor(action) {
    return {
      create: '新增候选',
      update: '改写建议',
      merge: '合并建议',
      retag: '整理标签',
      conflict: '潜在冲突',
      ignore: '建议保留'
    }[action] || '审查结果'
  }

  function prepareMaintenanceCandidate(candidate) {
    if (!candidate?.proposedEntry) return candidate
    return {
      ...candidate,
      editing: false,
      editor: {
        ...candidate.proposedEntry,
        keysText: candidate.proposedEntry.keys.join(', '),
        keysSecondaryText: candidate.proposedEntry.keysSecondary.join(', ')
      }
    }
  }

  function toggleMaintenanceCandidateEdit(candidate) {
    if (!candidate?.editor) return
    candidate.editing = !candidate.editing
  }

  function getMaintenanceCandidateProposal(candidate) {
    if (!candidate?.editor) return candidate?.proposedEntry || null
    return {
      name: String(candidate.editor.name || '').trim(),
      type: candidate.editor.type,
      keys: splitKeywords(candidate.editor.keysText),
      keysSecondary: splitKeywords(candidate.editor.keysSecondaryText),
      content: String(candidate.editor.content || '').trim(),
      group: String(candidate.editor.group || '').trim(),
      mode: candidate.editor.mode
    }
  }

  async function runMaintenance() {
    if (!activeWorldbook.value?.id || !maintenanceCanRun.value) return
    maintenanceWorking.value = true
    maintenanceError.value = ''
    maintenanceSummary.value = ''
    maintenanceCandidates.value = []
    maintenanceTouchedEntryIds.value = new Set()
    maintenanceCompleted.value = false
    const sourceWorldbook = activeWorldbook.value
    try {
      const dispatched = await settingsDispatcher.dispatch('settings.maintenance.audit', {
        project: { id: sourceWorldbook.id, revision: String(sourceWorldbook.updatedAt || '') },
        target: { type: 'worldbook', id: sourceWorldbook.id, revision: String(sourceWorldbook.updatedAt || '') },
        intent: {
          worldbook: sourceWorldbook,
          mode: maintenanceMode.value,
          brief: maintenanceBrief.value,
          selectedEntryIds: selectedEntryIds.value
        }
      })
      if (dispatched.status !== 'completed') {
        maintenanceError.value = dispatched.error?.message || dispatched.error?.code || '世界书处理失败。'
        return
      }
      const auditResult = dispatched.suggestions?.[0] || {}
      maintenanceRevision.value = String(auditResult.sourceRevision || sourceWorldbook.updatedAt || '')
      maintenanceSummary.value = auditResult.summary || ''
      maintenanceCandidates.value = (auditResult.candidates || []).map(prepareMaintenanceCandidate)
      maintenanceCompleted.value = true
    } catch (error) {
      maintenanceError.value = error?.message || '世界书处理失败。'
    } finally {
      maintenanceWorking.value = false
    }
  }

  function maintenanceRevisionIsCurrent() {
    const currentRevision = String(activeWorldbook.value?.updatedAt || '')
    return Boolean(maintenanceRevision.value) && currentRevision === maintenanceRevision.value
  }

  function maintenanceCandidateTouchesAppliedEntry(candidate) {
    return (candidate?.entryIds || []).some((entryId) => maintenanceTouchedEntryIds.value.has(entryId))
  }

  function proposedEntryPayload(proposedEntry, existing = null) {
    const injection = existing?.injection || {}
    return {
      name: proposedEntry.name,
      type: proposedEntry.type,
      keys: proposedEntry.keys,
      keysSecondary: proposedEntry.keysSecondary,
      content: proposedEntry.content,
      injection: {
        ...injection,
        mode: proposedEntry.mode,
        group: proposedEntry.group || injection.group || null
      }
    }
  }

  async function applyMaintenanceCandidate(candidate) {
    if (!activeWorldbook.value?.id || !candidate || candidate.status !== 'pending') return
    if (candidate.action === 'ignore' || candidate.action === 'conflict') {
      candidate.status = 'applied'
      return
    }
    if (!maintenanceRevisionIsCurrent()) {
      maintenanceError.value = '世界书已经发生变化，这批建议已过期，请重新审查。'
      return
    }
    if (maintenanceCandidateTouchesAppliedEntry(candidate)) {
      maintenanceError.value = '这条建议涉及本批次中已经修改过的条目，请重新审查后再采纳，避免旧建议覆盖刚保存的内容。'
      return
    }

    maintenanceApplying.value = true
    maintenanceError.value = ''
    try {
      const proposal = getMaintenanceCandidateProposal(candidate)
      if (!proposal) throw new Error('建议内容为空，请先编辑或重新生成。')

      if (candidate.action === 'create') {
        await worldStore.addEntry(activeWorldbook.value.id, {
          ...proposal,
          injection: {
            mode: proposal.mode,
            probability: proposal.mode === 'constant' ? 100 : 100,
            cooldown: 0,
            depth: proposal.mode === 'constant' ? 2 : 1,
            excludeRecursion: false,
            group: proposal.group || null
          },
          metadata: { importSource: 'worldbook-maintenance', basis: 'creative' }
        })
      } else {
        const targetIds = candidate.entryIds.filter((id) => entries.value.some((entry) => entry.id === id))
        const primaryId = targetIds[0]
        const primary = entries.value.find((entry) => entry.id === primaryId)
        if (!primary) throw new Error('建议对应的条目已经不存在。')
        await worldStore.updateEntry(activeWorldbook.value.id, primaryId, proposedEntryPayload(proposal, primary))
        if (candidate.action === 'merge') {
          for (const entryId of targetIds.slice(1)) {
            await worldStore.deleteEntry(activeWorldbook.value.id, entryId)
          }
        }
      }
      await worldStore.loadWorldbooksIndex()
      maintenanceTouchedEntryIds.value = new Set([
        ...maintenanceTouchedEntryIds.value,
        ...(candidate.entryIds || [])
      ])
      maintenanceRevision.value = String(activeWorldbook.value?.updatedAt || maintenanceRevision.value)
      candidate.status = 'applied'
    } catch (error) {
      maintenanceError.value = error?.message || '采纳世界书建议失败。'
    } finally {
      maintenanceApplying.value = false
    }
  }

  function ignoreMaintenanceCandidate(candidate) {
    if (!candidate || candidate.status !== 'pending') return
    candidate.status = 'ignored'
  }

  return {
    styleBusy, styleMessage, describeSampleStyle, maintenanceOpen, maintenanceMode,
    maintenanceBrief, maintenanceWorking, maintenanceApplying, maintenanceError,
    maintenanceSummary, maintenanceCandidates, maintenanceCompleted, maintenanceModes,
    maintenanceCandidateCount, maintenanceStale, maintenancePlaceholder, maintenanceActionLabel,
    maintenanceCanRun, toggleMaintenance, maintenanceActionLabelFor,
    toggleMaintenanceCandidateEdit, runMaintenance, applyMaintenanceCandidate,
    ignoreMaintenanceCandidate
  }
}
