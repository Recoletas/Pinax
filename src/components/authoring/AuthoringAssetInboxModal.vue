<script setup>
import { ref } from 'vue'
import { tr } from '../../i18n/index.js'
import { useTransientLayer } from '../../composables/useTransientLayer.js'
import FolioSurface from '../folio/FolioSurface.vue'
import { ASSET_KINDS, getAssetKindExplanation, getAssetKindLabel, getAssetSourceDetail } from '../../services/media/narrativeAssets'
import { canConvertAssetToWorldbookEntry } from '../../services/worldbook/worldbookDraftAssets'

const props = defineProps({ inbox: { type: Object, required: true } })
const {
  assetInboxOpen, inboxAssets, selectedInboxAssetIds, assetInboxKind, assetInboxScope,
  assetInboxActiveId, selectedBookId, quickNoteStatus,
  activeInboxAsset, closeAssetInbox, refreshAssetInbox, toggleInboxAssetSelection, selectAllInboxAssets,
  clearInboxAssetSelection, focusInboxAsset, useAssetAsCopilotContext, addAssetToChapterOutline,
  addSelectedAssetsToChapterOutline, insertAssetIntoChapter, saveAssetAsMaterial,
  acceptWorldbookDraftAsset, acceptSelectedWorldbookDraftAssets, insertSelectedAssetsIntoChapter,
  archiveAsset, archiveSelectedAssets, rejectAsset, rejectSelectedAssets
} = props.inbox
const closeButton = ref(null)
const busy = ref(false)
function dismiss() {
  if (!busy.value) closeAssetInbox()
}
async function acceptDraft(asset) {
  if (busy.value) return
  busy.value = true
  try {
    if (asset) await acceptWorldbookDraftAsset(asset)
    else await acceptSelectedWorldbookDraftAssets()
  } finally {
    busy.value = false
  }
}
useTransientLayer({
  id: 'authoring-asset-inbox', isOpen: assetInboxOpen, exclusive: false,
  onClose: dismiss, initialFocus: () => closeButton.value
})
const assetKindOptions = ASSET_KINDS
const assetActionHelpEntries = [
  { key: 'insert', label: '插入正文', description: '把素材内容追加到当前章节末尾。' },
  { key: 'reference', label: '续写参考', description: '将素材设为续写上下文，辅助内联建议。' },
  { key: 'outline', label: '加入纲要', description: '把素材转为章节纲要条目，参与分镜和续写。' },
  { key: 'material', label: '转成素材', description: '把收件箱素材同步到素材库便于后续复用。' },
  { key: 'worldbook', label: '入世界书', description: '将世界书草稿写入当前世界书条目。' },
  { key: 'archive', label: '归档', description: '将素材移出收件箱并保留记录。' },
  { key: 'reject', label: '拒绝', description: '将素材标记为拒绝，不再参与当前流程。' }
]
const assetActionHelpMap = Object.fromEntries(assetActionHelpEntries.map((item) => [item.key, item.description]))
</script>

<template>
  <Transition name="modal-fade">
    <div v-if="assetInboxOpen" class="asset-inbox-overlay" @click.self="dismiss">
      <Transition name="modal-scale" appear>
        <FolioSurface as="article" variant="paper" :decorated="true" class="asset-inbox-modal writing-asset-inbox">
          <header class="asset-inbox-modal-header">
            <div>
              <div class="asset-inbox-modal-kicker">{{ tr('写作素材') }}</div>
              <h3 class="asset-inbox-modal-title">{{ tr('素材收件箱') }}</h3>
            </div>
            <button ref="closeButton" class="modal-close asset-inbox-close" type="button" @click="dismiss" :disabled="busy" :aria-label="tr(&quot;关闭素材面板&quot;)">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.5"/>
              </svg>
            </button>
          </header>

          <div class="asset-inbox-modal-toolbar" :inert="busy">
            <div class="asset-inbox-toolbar-group">
              <span class="asset-inbox-modal-stat">{{ tr('{length} 条待处理', { length: inboxAssets.length }) }}</span>
              <span class="asset-inbox-modal-stat">{{ tr('已选 {length} 条', { length: selectedInboxAssetIds.length }) }}</span>
            </div>
            <div class="asset-inbox-toolbar-group">
              <select v-model="assetInboxScope" class="asset-inbox-filter" @change="refreshAssetInbox">
                <option value="all">{{ tr('全部素材') }}</option>
                <option value="current-book" :disabled="!selectedBookId">{{ tr('当前书') }}</option>
                <option value="unbound">{{ tr('未绑定') }}</option>
              </select>
              <select v-model="assetInboxKind" class="asset-inbox-filter" @change="refreshAssetInbox">
                <option value="">{{ tr('全部类型') }}</option>
                <option v-for="kind in assetKindOptions" :key="kind.value" :value="kind.value">
                  {{ kind.label }} · {{ kind.explanation }}
                </option>
              </select>
              <button class="quick-note-mini-btn" type="button" @click="refreshAssetInbox">{{ tr('刷新') }}</button>
            </div>
            <div class="asset-inbox-toolbar-group">
              <button class="quick-note-mini-btn" type="button" @click="selectAllInboxAssets">{{ tr('全选') }}</button>
              <button class="quick-note-mini-btn" type="button" @click="clearInboxAssetSelection">{{ tr('清空') }}</button>
              <button class="quick-note-mini-btn primary" type="button" :disabled="!selectedInboxAssetIds.length" @click="insertSelectedAssetsIntoChapter">{{ tr('插入正文') }}</button>
              <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="addSelectedAssetsToChapterOutline">{{ tr('加入纲要') }}</button>
              <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="acceptDraft()">{{ tr('入世界书') }}</button>
              <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="archiveSelectedAssets">{{ tr('归档') }}</button>
              <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="rejectSelectedAssets">{{ tr('拒绝') }}</button>
            </div>
          </div>
          <div v-if="quickNoteStatus" class="asset-inbox-status">{{ quickNoteStatus }}</div>

          <div class="asset-inbox-modal-body" :inert="busy">
            <div class="asset-inbox-list-panel">
              <button
                v-for="asset in inboxAssets"
                :key="asset.id"
                type="button"
                class="asset-inbox-row"
                :class="{ active: assetInboxActiveId === asset.id }"
                @click="focusInboxAsset(asset.id)"
              >
                <input
                  class="quick-note-import-check"
                  type="checkbox"
                  :checked="selectedInboxAssetIds.includes(asset.id)"
                  @click.stop
                  @change="toggleInboxAssetSelection(asset.id)"
                />
                <div class="asset-inbox-row-copy">
                  <div class="asset-inbox-row-head">
                    <span class="asset-inbox-title">{{ asset.title || tr('未命名素材') }}</span>
                    <span class="asset-inbox-kind">{{ getAssetKindLabel(asset.kind) }}</span>
                  </div>
                  <div class="asset-inbox-source">{{ getAssetSourceDetail(asset.source) }}</div>
                  <div class="asset-inbox-kind-explanation">{{ getAssetKindExplanation(asset.kind) }}</div>
                  <p class="asset-inbox-preview">{{ asset.content }}</p>
                </div>
              </button>
              <div v-if="!inboxAssets.length" class="asset-inbox-empty-state">{{ tr('当前没有待处理素材') }}</div>
            </div>

            <aside class="asset-inbox-detail-panel">
              <template v-if="activeInboxAsset">
                <div class="asset-inbox-detail-kicker">{{ getAssetKindLabel(activeInboxAsset.kind) }}</div>
                <div class="asset-inbox-detail-explanation">{{ getAssetKindExplanation(activeInboxAsset.kind) }}</div>
                <h4 class="asset-inbox-detail-title">{{ activeInboxAsset.title || tr('未命名素材') }}</h4>
                <div class="asset-inbox-detail-meta">{{ getAssetSourceDetail(activeInboxAsset.source) }}</div>
                <div class="asset-inbox-detail-content">{{ activeInboxAsset.content }}</div>
                <div class="asset-inbox-detail-actions">
                  <button class="quick-note-mini-btn primary" type="button" :title="assetActionHelpMap.insert" @click="insertAssetIntoChapter(activeInboxAsset)">{{ tr('插入正文') }}</button>
                  <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.reference" @click="useAssetAsCopilotContext(activeInboxAsset)">{{ tr('续写参考') }}</button>
                  <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.outline" @click="addAssetToChapterOutline(activeInboxAsset)">{{ tr('加入纲要') }}</button>
                  <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.material" @click="saveAssetAsMaterial(activeInboxAsset)">{{ tr('转成素材') }}</button>
                  <button
                    v-if="canConvertAssetToWorldbookEntry(activeInboxAsset)"
                    class="quick-note-mini-btn"
                    type="button"
                    :title="assetActionHelpMap.worldbook"
                    @click="acceptDraft(activeInboxAsset)"
                  >{{ tr('入世界书') }}</button>
                  <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.archive" @click="archiveAsset(activeInboxAsset)">{{ tr('归档') }}</button>
                  <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.reject" @click="rejectAsset(activeInboxAsset)">{{ tr('拒绝') }}</button>
                </div>
                <div class="asset-action-help-grid">
                  <div v-for="item in assetActionHelpEntries" :key="item.key" class="asset-action-help-item">
                    <strong>{{ tr(item.label) }}</strong>
                    <span>{{ item.description }}</span>
                  </div>
                </div>
              </template>
              <div v-else class="asset-inbox-empty-state">{{ tr('选择一条素材查看详情') }}</div>
            </aside>
          </div>
        </FolioSurface>
      </Transition>
    </div>
  </Transition>
</template>

<style scoped>
.quick-note-mini-btn {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 10px;
  padding: 2px 4px;
  border-radius: 6px;
  cursor: pointer;
}

.quick-note-mini-btn:hover,
.quick-note-mini-btn.primary {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.asset-inbox-list {
  display: grid;
  gap: 8px;
}

.asset-inbox-filter {
  min-width: 78px;
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
  color: var(--text-secondary);
  font-size: 10px;
  padding: 0 6px;
}

.asset-inbox-item {
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-primary);
}

.asset-inbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.asset-inbox-title {
  min-width: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
}

.asset-inbox-title-row {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.asset-inbox-kind {
  flex: 0 0 auto;
  font-size: 9px;
  color: var(--text-secondary);
}

.asset-inbox-kind-explanation {
  margin-bottom: 4px;
  font-size: 10px;
  line-height: 1.4;
  color: var(--text-secondary);
}

.asset-inbox-source {
  margin-bottom: 4px;
  font-size: 9px;
  color: var(--text-muted);
}

.asset-inbox-preview {
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--text-secondary);
  max-height: 64px;
  overflow: auto;
}

.asset-inbox-actions {
  display: flex;
  gap: 4px;
  margin-top: 6px;
  flex-wrap: wrap;
}

.asset-inbox-overlay {
  position: fixed;
  inset: 0;
  z-index: 2500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: var(--surface-overlay);
  backdrop-filter: blur(8px);
}

.asset-inbox-modal {
  width: min(1180px, calc(100vw - 36px));
  height: min(82vh, 820px);
  display: flex;
  flex-direction: column;
  gap: 14px;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  border-radius: 12px;
  background: var(--surface-panel);
  box-shadow: var(--shadow-elevated);
  padding: 18px;
}

.asset-inbox-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.asset-inbox-modal-kicker {
  font-size: 11px;
  color: var(--text-muted);
  letter-spacing: 0;
}

.asset-inbox-modal-title {
  margin: 4px 0 0;
  font-size: 18px;
  line-height: 1.2;
  color: var(--text-primary);
}

.asset-inbox-close {
  margin-top: 2px;
}

.asset-inbox-modal-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
  border-radius: 10px;
  background: var(--surface-soft);
}

.asset-inbox-toolbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.asset-inbox-modal-stat {
  font-size: 11px;
  color: var(--text-secondary);
}

.asset-inbox-status {
  padding: 8px 12px;
  border: 1px solid color-mix(in srgb, var(--accent) 24%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.45;
}

.asset-inbox-modal-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(280px, 0.82fr);
  gap: 14px;
}

.asset-inbox-list-panel,
.asset-inbox-detail-panel {
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
  border-radius: 10px;
  background: var(--surface-soft);
}

.asset-inbox-list-panel {
  overflow: auto;
  padding: 10px;
}

.asset-inbox-row {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 11px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, border-color 0.15s;
}

.asset-inbox-row:hover {
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}

.asset-inbox-row.active {
  border-color: color-mix(in srgb, var(--accent) 28%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.asset-inbox-row-copy {
  min-width: 0;
  flex: 1;
}

.asset-inbox-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.asset-inbox-detail-panel {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
}

.asset-inbox-detail-kicker {
  font-size: 11px;
  color: var(--text-muted);
}

.asset-inbox-detail-explanation {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.asset-inbox-detail-title {
  margin: 0;
  font-size: 17px;
  line-height: 1.3;
  color: var(--text-primary);
}

.asset-inbox-detail-meta {
  font-size: 11px;
  color: var(--text-secondary);
}

.asset-inbox-detail-content {
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-primary);
  line-height: 1.65;
  white-space: pre-wrap;
  overflow: auto;
  min-height: 0;
  flex: 1;
}

.asset-inbox-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.asset-action-help-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.asset-action-help-item {
  display: grid;
  gap: 4px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  background: var(--surface-raised);
}

.asset-action-help-item strong {
  font-size: 11px;
  color: var(--text-primary);
}

.asset-action-help-item span {
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.asset-inbox-empty-state {
  min-height: 220px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  color: var(--text-secondary);
  text-align: center;
}
.modal-close {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-muted);
  border-radius: 4px;
  cursor: pointer;
}

.modal-close:hover {
  background: var(--bg-hover);
}
@media (max-width: 980px) {
  .asset-inbox-overlay {
    padding: 10px;
  }

  .asset-inbox-modal {
    width: min(100vw - 20px, 100%);
    height: calc(var(--app-viewport-height, 100vh) - 20px);
    padding: 14px;
  }

  .asset-inbox-modal-body {
    grid-template-columns: 1fr;
  }
  .asset-action-help-grid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 720px) {
  .modal-close { width: 44px; height: 44px; }
}
</style>
