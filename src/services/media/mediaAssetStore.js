import { workspacePort } from '../storage/workspaceBinding.js'
import { createKernelBinaryStore, kernelMediaStorage } from './kernelMediaStore.js'
import { readStoredText } from '../storage/writingStorageCodec.js'
import { STORAGE_KEYS } from '../../composables/useStorage'
import { normalizeImagePresentation, normalizeSourceRefs } from './narrativeAssets'
import { createMediaAssetModule } from '@pinax/core/media/mediaAssetStore'
import { createIndexedDbBinaryStore, normalizeBinary, blobToDataUrl, readImageBinaryDimensions } from './browserMediaBinaryStore'

// Core queues library operations by Storage identity. Keep one logical view
// per backing store for both default and explicitly supplied Storage ports.
const views = new WeakMap()
function browserMedia(storage) {
  if (!storage) return storage
  if (!views.has(storage)) views.set(storage, {
    getItem: key => readStoredText(storage, key),
    setItem: (key, value) => storage.setItem(key, value)
  })
  return views.get(storage)
}

const mediaPort = workspacePort({
  local: () => ({ storage: browserMedia(globalThis.localStorage), createBinary: createIndexedDbBinaryStore }),
  kernel: () => ({ storage: kernelMediaStorage(), createBinary: createKernelBinaryStore })
})

export { createIndexedDbBinaryStore } from './browserMediaBinaryStore'
const media = createMediaAssetModule({
  storageKeys: STORAGE_KEYS, normalizeImagePresentation, normalizeSourceRefs,
  getStorage: () => mediaPort().storage,
  createBinaryStore: options => options.indexedDBImpl ? createIndexedDbBinaryStore(options) : mediaPort().createBinary(options),
  normalizeBinary, blobToDataUrl, readImageBinaryDimensions
})
export const {
  MEDIA_ASSET_SCHEMA_VERSION, MEDIA_DATABASE_NAME, MEDIA_BINARY_STORE_NAME,
  createMediaAsset, saveExternalMediaAsset, listMediaAssets, saveMediaAsset, getMediaAsset, getMediaAssetDataUrl,
  updateMediaAsset, saveGeneratedImageLibraryRefs, listMediaBinaryIds, getMediaBinaryById, putMediaBinaryById,
  deleteMediaBinaryById, markMediaAssetAccepted
} = media

function mediaOptions(options) {
  return options?.storage ? { ...options, storage: options.storage === globalThis.localStorage ? mediaPort().storage : browserMedia(options.storage) } : options
}
export function deleteMediaAsset(id, options) {
  return media.deleteMediaAsset(id, mediaOptions(options))
}
export function addGeneratedImageToLibrary(key, entry, options) {
  return media.addGeneratedImageToLibrary(key, entry, mediaOptions(options))
}
export function removeGeneratedImageFromLibrary(key, entry, options) {
  return media.removeGeneratedImageFromLibrary(key, entry, mediaOptions(options))
}
export function loadGeneratedImageLibrary(key, options) {
  return media.loadGeneratedImageLibrary(key, mediaOptions(options))
}
