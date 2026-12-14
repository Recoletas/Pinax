const { contextBridge, ipcRenderer } = require('electron')
const { DESKTOP_CHANNELS } = require('./ipc/channels.cjs')

const desktopBridge = Object.freeze({
  onChapterReviewProgress(requestId, callback) {
    const listener = (_event, payload) => { if (payload.requestId === requestId) callback(payload.progress) }
    ipcRenderer.on('pinax:chapter-review-progress', listener)
    return () => ipcRenderer.removeListener('pinax:chapter-review-progress', listener)
  },
  pasteIntoEditor: () => ipcRenderer.invoke('pinax:paste-into-editor'),
  chapterReview: (action, input) => ipcRenderer.invoke('pinax:chapter-review', action, input),
  platform: 'desktop',
  os: process.platform,
  kernel: Object.freeze({
    open: () => ipcRenderer.invoke(DESKTOP_CHANNELS.KERNEL_OPEN),
    query: request => ipcRenderer.invoke(DESKTOP_CHANNELS.KERNEL_QUERY, request),
    command: request => ipcRenderer.invoke(DESKTOP_CHANNELS.KERNEL_COMMAND, request),
    close: () => ipcRenderer.invoke(DESKTOP_CHANNELS.KERNEL_CLOSE)
  }),
  window: Object.freeze({ setAppearance: dark => ipcRenderer.send(DESKTOP_CHANNELS.WINDOW_APPEARANCE, dark === true) }),
  project: Object.freeze({
    chooseDirectory: () => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_CHOOSE_DIRECTORY),
    create: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_CREATE, input),
    open: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_OPEN, input),
    getActive: () => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_GET_ACTIVE),
    listRecent: () => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_LIST_RECENT),
    reopen: input => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_REOPEN, input),
    forget: input => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_FORGET, input),
    listText: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_LIST_TEXT, input),
    manuscript: input => ipcRenderer.sendSync(DESKTOP_CHANNELS.PROJECT_MANUSCRIPT, input),
    readText: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_READ_TEXT, input),
    writeText: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_WRITE_TEXT, input),
    checkIntegrity: () => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_CHECK_INTEGRITY),
    createBackup: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_CREATE_BACKUP, input),
    close: () => ipcRenderer.invoke(DESKTOP_CHANNELS.PROJECT_CLOSE)
  }),
  migration: Object.freeze({
    chooseBundle: () => ipcRenderer.invoke(DESKTOP_CHANNELS.MIGRATION_CHOOSE_BUNDLE),
    chooseDestination: () => ipcRenderer.invoke(DESKTOP_CHANNELS.MIGRATION_CHOOSE_DESTINATION),
    dryRun: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.MIGRATION_DRY_RUN, input),
    importProject: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.MIGRATION_IMPORT, input),
    cancelImport: () => ipcRenderer.invoke(DESKTOP_CHANNELS.MIGRATION_CANCEL)
  }),
  cache: Object.freeze({
    getUsage: () => ipcRenderer.invoke(DESKTOP_CHANNELS.CACHE_GET_USAGE),
    setLimit: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.CACHE_SET_LIMIT, input),
    prune: () => ipcRenderer.invoke(DESKTOP_CHANNELS.CACHE_PRUNE)
  }),
  collaboration: Object.freeze({
    getPublicConfig: () => ipcRenderer.invoke(DESKTOP_CHANNELS.COLLABORATION_GET_PUBLIC_CONFIG)
  })
})

contextBridge.exposeInMainWorld('pinaxDesktop', desktopBridge)
