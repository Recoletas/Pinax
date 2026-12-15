import { shallowRef, watch } from 'vue'

// 首次打开时才加载。成功后保留组件定义，失败不缓存，关闭或卸载后忽略迟到结果。
export function useOnDemandPanel(open, load, close, notifyFailure) {
  const panel = shallowRef(null)
  watch(open, async (visible, _, onCleanup) => {
    if (!visible || panel.value) return
    let cancelled = false
    function onKey(event) {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) close()
    }
    document.addEventListener('keydown', onKey)
    onCleanup(() => {
      cancelled = true
      document.removeEventListener('keydown', onKey)
    })
    try {
      const module = await load()
      if (!cancelled && open.value) panel.value = module.default
    } catch {
      if (!cancelled && open.value) {
        close()
        notifyFailure()
      }
    } finally {
      document.removeEventListener('keydown', onKey)
    }
  }, { immediate: true })
  return panel
}
