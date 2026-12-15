import { computed, inject, isRef, provide } from 'vue'

const workspaceKey = Symbol('authoring-inspector')

// 保留规范文档和工作流对象的身份。只允许表单、选中项及面板开关双向绑定。
export function provideAuthoringWorkspaceContext({ state, actions, models, handles }) {
  const view = {}
  for (const [key, value] of Object.entries(state)) {
    view[key] = isRef(value) ? computed(() => value.value) : value
  }
  provide(workspaceKey, Object.freeze({
    state: Object.freeze(view),
    actions: Object.freeze(actions),
    models: Object.freeze(models),
    handles: Object.freeze(handles)
  }))
}

export function useAuthoringWorkspaceContext() {
  const context = inject(workspaceKey, null)
  if (!context) throw new Error('Authoring inspector requires a writing workspace')
  return context
}
