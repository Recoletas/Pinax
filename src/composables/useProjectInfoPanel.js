import { computed, shallowRef } from 'vue'

const book = shallowRef(null)
const isOpen = computed(() => book.value !== null)

export function useProjectInfoPanel() {
  return {
    book, isOpen,
    open(current) { book.value = current },
    close() { book.value = null }
  }
}
