import { workspacePort } from '../storage/workspaceBinding.js'
import { kernelMediaStorage } from './kernelMediaStore.js'
import { getItem, setItem, STORAGE_KEYS } from '../../composables/useStorage'
import { createNarrativeAssetModule } from '@pinax/core/media/narrativeAssets'

const assets = workspacePort({
  local: () => ({ getItem, setItem }),
  kernel() {
    const media = kernelMediaStorage()
    return {
      getItem: key => JSON.parse(media.getItem(key)),
      setItem(key, value) { media.setItem(key, JSON.stringify(value)); return true }
    }
  }
})

export const { ASSET_SCHEMA_VERSION, subscribeNarrativeAssets, ASSET_KINDS, ASSET_STATUSES, ACTIVE_ASSET_STATUSES, DEFAULT_IMAGE_PRESENTATION, CONTENT_REF_TYPES, listNarrativeAssets, listActiveNarrativeAssets, createNarrativeAsset, addNarrativeAsset, addNarrativeAssetDurable, normalizeContentRef, normalizeSourceRefs, mergeSourceRefs, createNarrativeAssetSourceRef, sourceRefsToEvidenceRefs, buildNarrativeAssetContentHash, findDuplicateNarrativeAsset, updateNarrativeAsset, updateNarrativeAssetDurable, setNarrativeAssetStatus, deleteNarrativeAsset, deleteNarrativeAssetDurable, deleteNarrativeAssetsDurable, setNarrativeAssetsStatus, setNarrativeAssetsStatusDurable, mergeNarrativeAssetsDurable, mergeNarrativeAssets, getAssetKindLabel, getAssetKindExplanation, getAssetSourceLabel, getAssetSourceDetail, isChapterSelectionSource, createChapterSelectionSource, normalizeImagePresentation } = createNarrativeAssetModule({
  getItem: key => assets().getItem(key),
  setItem: (key, value) => assets().setItem(key, value),
  storageKeys: STORAGE_KEYS
})
