import { i18n, uiLocale } from './i18n/index.js'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import { useWorkspaceTabsStore } from './stores/workspaceTabsStore'
import { installWorkspaceRouteAdapter } from './services/workspace/workspaceRouteAdapter'
import { recoverAssistantEditsBeforeOpen } from './services/storage/assistantEditJournal.js'
import { createDesktopProjectRepository } from './services/storage/desktopProjectRepository.js'
import { closeWritingWorkspace, openWritingWorkspace } from './services/writing/kernelWritingBook.js'
import './styles/main.css'
import './styles/themes/legacy.css'
import './styles/experience-reading.css'
import './styles/workbench-controls.css'
import './styles/interface-language.css'
import './styles/desktop-window.css'

if (globalThis.pinaxDesktop?.os === 'win32') {
  const html = document.documentElement
  html.dataset.pinaxDesktop = 'windows'
  const syncWindowAppearance = () => {
    html.style.setProperty('--desktop-ui-scale', String(Number(html.dataset.uiZoom) || 1))
    globalThis.pinaxDesktop.window?.setAppearance(html.classList.contains('theme-dark'))
  }
  new MutationObserver(syncWindowAppearance).observe(html, { attributes: true, attributeFilter: ['class', 'data-ui-zoom'] })
  syncWindowAppearance()
}

async function prepareStorage() {
  if (!globalThis.pinaxDesktop) {
    await recoverAssistantEditsBeforeOpen()
    return
  }
  try {
    const active = await createDesktopProjectRepository(globalThis.pinaxDesktop).getActive()
    openWritingWorkspace(active)
    if (active?.storage === 'desktop') await recoverAssistantEditsBeforeOpen()
    return { active }
  } catch (error) {
    closeWritingWorkspace()
    return { error }
  }
}

function mount(startup) {
  const app = createApp(App)
  app.provide('desktopProjectStartup', startup)
  const pinia = createPinia()

  app.use(pinia)
  app.use(i18n)
  document.documentElement.lang = uiLocale.value
  app.use(router)

  // 工作台标签会话与路由双向同步：AppShell 只消费 store，导航真源仍是 URL。
  installWorkspaceRouteAdapter(useWorkspaceTabsStore(pinia), router)


  app.mount('#app')
  void router.isReady().finally(dismissSplash)
}

// 开屏至少停留一小段（logo 入场动画走完），首帧渲染后再淡出移除。
const SPLASH_MIN_MS = 700
const splashStartedAt = performance.now()
function dismissSplash() {
  const splash = document.getElementById('pinax-splash')
  if (!splash) return
  const wait = Math.max(0, SPLASH_MIN_MS - (performance.now() - splashStartedAt))
  setTimeout(() => requestAnimationFrame(() => {
    splash.classList.add('is-leaving')
    setTimeout(() => splash.remove(), 560)
  }), wait)
}

void prepareStorage().then(mount).catch(error => {
  const root = document.getElementById('app')
  root.setAttribute('role', 'alert')
  root.textContent = error.message
  dismissSplash()
})
