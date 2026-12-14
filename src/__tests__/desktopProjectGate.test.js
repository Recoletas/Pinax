import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, routerKey } from 'vue-router'
import DesktopProjectGate from '../components/desktop/DesktopProjectGate.vue'

const ok = (value) => Promise.resolve({ ok: true, value })
const failed = (code, message = 'failed') => Promise.resolve({ ok: false, error: { code, message } })

let gate

afterEach(() => {
  gate?.unmount()
  gate = null
  delete window.pinaxDesktop
})

const descriptor = { storage: 'desktop', directory: '/作品/雾港', projectId: 'project-1' }

function desktop() {
  window.pinaxDesktop = {
    platform: 'desktop',
    project: {
      getActive: vi.fn(() => ok(null)),
      manuscript: vi.fn(() => ({ ok: true, value: [] })),
      chooseDirectory: vi.fn(() => ok('/作品/雾港')),
      create: vi.fn(({ name }) => ok({ ...descriptor, name, mode: 'read-write' })),
      open: vi.fn(({ mode }) => ok({ ...descriptor, name: '雾港', mode }))
    },
    migration: {
      chooseBundle: vi.fn(() => ok({ bundleToken: 'bundle-token-123', displayName: '旧项目.json' })),
      chooseDestination: vi.fn(() => ok({ destinationToken: 'destination-token-123', displayName: '作品' })),
      dryRun: vi.fn(() => ok({
        bundleId: 'bundle-1',
        report: {
          suggestedProjectName: '雾港纪事',
          total: 5,
          counts: { supported: 1, converted: 2, detached: 1, orphaned: 0, rejected: 1 },
          records: [{ sourceRecordId: 'writing_notes', recordType: 'writing-notes', status: 'rejected', reason: 'invalid-json' }]
        }
      })),
      importProject: vi.fn(() => ok({
        bundleId: 'bundle-1',
        project: { ...descriptor, name: '雾港纪事', mode: 'read-write', recovery: {} }
      })),
      cancelImport: vi.fn(() => ok(true))
    }
  }
  return window.pinaxDesktop
}

async function start(startup) {
  gate?.unmount()
  const router = createRouter({ history: createMemoryHistory(), routes: [] })
  gate = mount(DesktopProjectGate, {
    attachTo: document.body,
    slots: { default: '<div data-test="editor" />' },
    global: { provide: { [routerKey]: router, desktopProjectStartup: startup } }
  })
  await flushPromises()
}

const action = name => gate.get(`[data-test="desktop-${name}"]`)
async function click(name) {
  await action(name).trigger('click')
  await flushPromises()
}

describe('DesktopProjectGate', () => {
  it('opens a usable workspace and reports startup failures before showing the editor', async () => {
    await start()
    expect(gate.find('[data-test="editor"]').exists()).toBe(true)
    const { project } = desktop()
    project.getActive.mockImplementationOnce(() => ok(descriptor))
    await start()
    expect(gate.find('[data-test="editor"]').exists()).toBe(true)

    project.getActive.mockImplementationOnce(() => failed('DESKTOP_INTEGRITY_FAILED', '项目清单无效'))
    await start()
    expect(gate.get('[role="alert"]').text()).toContain('项目清单无效')

    project.getActive.mockImplementationOnce(() => ok({ ...descriptor, storage: 'unknown' }))
    await start()
    expect(gate.get('[role="alert"]').text()).toContain('存储类型')
    expect(gate.find('[data-test="editor"]').exists()).toBe(false)

    await start({ error: new Error('项目读取失败') })
    expect(gate.get('[role="alert"]').text()).toContain('项目读取失败')
    expect(gate.find('[data-test="editor"]').exists()).toBe(false)
  })

  it('releases the directory picker on cancel and opens a locked project read-only', async () => {
    const { project } = desktop()
    await start()
    expect(document.activeElement).toBe(action('project-create').element)
    let closePicker
    project.chooseDirectory.mockImplementationOnce(() => new Promise(resolve => { closePicker = resolve }))
    await action('project-create').trigger('click')
    expect(action('project-create').element.disabled).toBe(true)
    expect(action('project-open').element.disabled).toBe(true)
    closePicker({ ok: true, value: null })
    await flushPromises()
    expect(project.create).not.toHaveBeenCalled()
    expect(gate.find('[role="alert"]').exists()).toBe(false)
    await click('project-create')
    expect(project.create).toHaveBeenCalledWith({ directory: '/作品/雾港', name: '雾港' })

    await start()
    project.open.mockImplementationOnce(() => failed('DESKTOP_PROJECT_LOCKED', '项目正在另一窗口中使用'))
    await click('project-open')
    expect(gate.get('[role="alert"]').text()).toContain('项目正在另一窗口中使用')
    await click('project-readonly')
    expect(project.open.mock.calls.map(([input]) => input)).toEqual([
      { directory: '/作品/雾港', mode: 'read-write' },
      { directory: '/作品/雾港', mode: 'read-only' }
    ])
    expect(gate.find('[data-test="editor"]').exists()).toBe(true)
  })

  it('previews an import, cancels before and during import, then finishes on retry', async () => {
    const { migration } = desktop()
    await start()
    await click('project-migrate')
    expect(migration.dryRun).toHaveBeenCalledWith({ bundleToken: 'bundle-token-123' })
    expect(action('migration-report').text()).toContain('可转换 2')
    expect(action('migration-issues').text()).toContain('writing_notes')
    expect(document.activeElement).toBe(action('migration-confirm').element)
    await click('migration-cancel')
    expect(migration.importProject).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(action('project-migrate').element)

    let finish
    migration.importProject.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    migration.cancelImport.mockImplementationOnce(() => {
      finish({ ok: false, error: { code: 'DESKTOP_IO_FAILED', message: '迁移已取消' } })
      return ok(true)
    })
    await click('project-migrate')
    await click('migration-confirm')
    expect(action('migration-cancel').text()).toBe('停止迁移')
    await click('migration-cancel')
    expect(gate.get('[role="alert"]').text()).toContain('迁移已取消')
    await click('migration-confirm')
    expect(migration.importProject).toHaveBeenLastCalledWith({
      bundleToken: 'bundle-token-123', destinationToken: 'destination-token-123', name: '雾港纪事'
    })
    expect(gate.find('[data-test="editor"]').exists()).toBe(true)
  })
})
