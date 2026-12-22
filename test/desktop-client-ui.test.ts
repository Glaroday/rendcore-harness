import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

const projectRoot = path.resolve(import.meta.dirname, '..')

interface Registration {
  config: {
    name: string
    id?: string
    order?: number
    inject?: () => Record<string, unknown>
  }
  component: (props: Record<string, unknown>) => unknown
}

describe('DSH Desktop client slot occupants', () => {
  it('registers one occupant per brand seat and keeps the official name mark-free', async () => {
    const source = await readFile(
      path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
      'utf8'
    )
    expect(source).not.toMatch(/Bisheng|enterprise\.work|dshEnterprise|desktop\.chatWork|remote\.skills|SharedCollection|WorkResource/)
    let definition: {
      factory: (require: (id: string) => unknown) => {
        apply: (ctx: unknown) => void
        inject: string[]
      }
    } | undefined
    const appended: Array<{ textContent?: string }> = []
    const removeStyle = vi.fn()
    let disposeStyle: (() => void) | undefined
    const document = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: removeStyle })),
      head: { appendChild: (node: { textContent?: string }) => appended.push(node) }
    }
    const sandboxWindow = {
      dshDesktop: {
        getRepairDraft: vi.fn(),
        openRepairAgent: vi.fn(),
        openInFinder: vi.fn(async () => undefined)
      },
      confirm: vi.fn(() => true),
      alert: vi.fn(),
      __ModuleLoader__: {
        load: (value: typeof definition) => {
          definition = value
        }
      }
    }
    vm.runInNewContext(source, {
      document,
      navigator: { language: 'en-US' },
      window: sandboxWindow
    })

    expect(definition).toBeDefined()
    const createElement = (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ): { type: unknown; props: Record<string, unknown> } => ({
      type,
      props: { ...props, children }
    })
    const BrandWordmark = vi.fn()
    const plugin = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement,
          useEffect: (effect: () => void | (() => void)) => effect(),
          useState: (initial: unknown) => [initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const registrations: Registration[] = []
    const slots = {
      inject: (_name: string, callback: () => unknown): unknown => {
        const result = callback()
        if (result && typeof result === 'object' && Symbol.iterator in result) {
          for (const _entry of result as Iterable<unknown>) void _entry
        }
        return result
      },
      register: (
        config: Registration['config'],
        component: Registration['component']
      ): (() => void) => {
        registrations.push({ config, component })
        return () => undefined
      }
    }
    const overrideTokens = vi.fn(() => () => undefined)
    const deleteSession = vi.fn(async () => undefined)
    plugin.apply({
      slots,
      theme: { overrideTokens },
      locale: { register: () => () => undefined, bind: () => (key: string) => key },
      effect: (setup: () => (() => void) | undefined) => { disposeStyle = setup() },
      get: (name: string) => {
        if (name === 'uiWorkspace') return { deleteSession }
        if (name === 'sessions') return {
          list: { getSnapshot: () => ({ byId: { one: { cwd: 'D:\\工作区\\项目' } } }) }
        }
        return undefined
      }
    })
    expect(overrideTokens).toHaveBeenCalledWith('dsh-desktop-client-ui', expect.objectContaining({
      '--dsw-alias-bg-base': { light: 'var(--dsw-static-neutral-bluish-00)', dark: 'var(--dsw-static-neutral-bluish-900)' }
    }))

    expect(plugin.inject).toEqual(['locale', 'slots', 'remote.session', 'sessions', 'uiWorkspace', 'configForms', 'sidebarRight', 'sidebarRightTabs', 'theme'])
    expect(registrations.map(({ config }) => config.name)).toEqual([
      'conversation.input.dock',
      'settings.launcher.action',
      'sidebar.brand.mark',
      'sidebar.brand.name',
      'conversation.hero.brand.mark',
      'sidebar.workspaces.session.menu.item',
      'sidebar.workspaces.session.menu.item'
    ])
    expect(source).not.toContain('desktop-unread-session')
    const sessionMenus = registrations.filter(({ config }) => config.name === 'sidebar.workspaces.session.menu.item')
    expect(sessionMenus.map(({ config }) => config.id)).toEqual([
      'desktop-delete-session',
      'desktop-open-session-folder'
    ])
    const useMenuOpenState = () => [false, vi.fn()] as const
    const deletion = sessionMenus[0]
    const folder = sessionMenus[1]
    if (!deletion || !folder) throw new Error('Expected the delete and open-folder session menus')
    const deletionNode = deletion.component({
      ...deletion.config.inject?.(),
      sessionId: 'one',
      displayTitle: '标题',
      useMenuOpenState
    }) as { props: { onSelect: () => void } }
    deletionNode.props.onSelect()
    expect(sandboxWindow.confirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(deleteSession).toHaveBeenCalledWith('one'))
    const folderNode = folder.component({
      ...folder.config.inject?.(),
      sessionId: 'one',
      useMenuOpenState
    }) as { props: { onSelect: () => void } }
    folderNode.props.onSelect()
    await vi.waitFor(() => expect(sandboxWindow.dshDesktop.openInFinder).toHaveBeenCalledWith('D:\\工作区\\项目'))
    expect(registrations.some(({ config }) => config.id === 'desktop-enterprise-entry')).toBe(false)
    // Brand styles install once; the toolbar styles keep an owned lifetime.
    expect(appended).toHaveLength(2)
    expect(appended[0]?.textContent).toContain('.dshDesktopBrandDark')
    expect(appended[1]?.textContent).toContain("[data-dsh-preset-search]")
    expect(appended[1]?.textContent).toContain("[data-dsh-market-nav-icon] span[class*=\"navIcon\"]")
    expect(appended[1]?.textContent).toContain("[data-dsh-better-sidebar-settings-nav] span[class*=\"navIcon\"]")
    const tooltipCss = appended[1]?.textContent ?? ''
    expect(tooltipCss).toContain('body:not([data-ds-dark-theme])')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-bg: var(--dsw-static-neutral-bluish-00)')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-label: var(--dsw-alias-label-primary)')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-key-bg: color-mix(in srgb, var(--dsw-alias-tooltip-bg), black 8%)')
    expect(tooltipCss).toContain('[role="tooltip"][data-side]')
    expect(tooltipCss).toContain('border: 1px solid var(--dsw-alias-border-l2)')
    expect(tooltipCss).not.toContain('body[data-ds-dark-theme]')
    disposeStyle?.()
    expect(removeStyle).toHaveBeenCalledOnce()

    const sidebarName = registrations.find(
      ({ config }) => config.name === 'sidebar.brand.name'
    )!.component({}) as { type: unknown; props: Record<string, unknown> }
    expect(sidebarName.type).toBe('span')
    expect(sidebarName.props.children).toEqual(['LQY'])

    const sidebarMarkEl = registrations.find(
      ({ config }) => config.name === 'sidebar.brand.mark'
    )!.component({ size: 24 }) as { type: ((props: Record<string, unknown>) => { type: unknown; props: Record<string, unknown> }) | string; props: Record<string, unknown> }
    const sidebarMark = typeof sidebarMarkEl.type === 'function'
      ? sidebarMarkEl.type(sidebarMarkEl.props)
      : sidebarMarkEl
    expect(sidebarMark.type).toBe('svg')
    expect(sidebarMark.props.height).toBe(17)
    const [lightMark, darkMark] = sidebarMark.props.children as [
      { type: unknown; props: Record<string, unknown> },
      { type: unknown; props: Record<string, unknown> }
    ]
    expect(lightMark.type).toBe('image')
    expect(lightMark.props.href).toBe('/dsh-desktop-logo-light.png')
    expect(darkMark.type).toBe('image')
    expect(darkMark.props.href).toBe('/dsh-desktop-logo-dark.png')

    const heroMark = registrations.find(
      ({ config }) => config.name === 'conversation.hero.brand.mark'
    )!.component({ size: 48 }) as { type: unknown; props: Record<string, unknown> }
    expect(heroMark.type).toBe('img')
    expect(heroMark.props.width).toBe(48)
    expect(heroMark.props.alt).toBe('LQY')
  })

  it('registers the refresh models button beside model select and auto-refreshes on API key change and hourly', async () => {
    vi.useFakeTimers()
    try {
      const source = await readFile(
        path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
        'utf8'
      )
      let definition: {
        factory: (require: (id: string) => unknown) => {
          apply: (ctx: unknown) => void
        }
      } | undefined
      const refreshRendCoreModels = vi.fn(async () => ({
        ok: true,
        models: [
          { id: 'glm-5.3', name: 'glm-5.3', contextWindow: 1048576, maxTokens: 131072, input: ['text', 'image'] }
        ]
      }))
      const document = {
        getElementById: vi.fn(() => null),
        createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: vi.fn() })),
        head: { appendChild: vi.fn() }
      }
      vm.runInNewContext(source, {
        document,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        navigator: { language: 'zh-CN' },
        window: {
          dshDesktop: {
            getRepairDraft: vi.fn(),
            openRepairAgent: vi.fn(),
            refreshRendCoreModels
          },
          __ModuleLoader__: {
            load: (value: typeof definition) => {
              definition = value
            }
          }
        }
      })

      const createElement = (
        type: unknown,
        props: Record<string, unknown> | null,
        ...children: unknown[]
      ): { type: unknown; props: Record<string, unknown> } => ({
        type,
        props: { ...props, children }
      })
      const plugin = definition!.factory((id) => {
        if (id === 'react') {
          return {
            createElement,
            Fragment: 'Fragment',
            useEffect: (effect: () => void | (() => void)) => effect(),
            useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()]
          }
        }
        if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
          return { BrandWordmark: vi.fn(), FishLogo: vi.fn(), MenuItemButton: vi.fn(), Tooltip: vi.fn() }
        }
        throw new Error(`Unexpected client dependency: ${id}`)
      })

      const registrations: Array<{ config: { name: string; id?: string; inject?: () => Record<string, unknown> }; component: (props: Record<string, unknown>) => unknown }> = []
      const slots = {
        inject: (_name: string, callback: () => unknown): unknown => {
          const result = callback()
          if (result && typeof result === 'object' && Symbol.iterator in result) {
            for (const _entry of result as Iterable<unknown>) void _entry
          }
          return result
        },
        register: (
          config: { name: string; id?: string; inject?: () => Record<string, unknown> },
          component: (props: Record<string, unknown>) => unknown
        ) => {
          registrations.push({ config, component })
          return () => undefined
        }
      }
      const listeners = new Map<string, Array<(payload?: unknown) => void>>()
      const mutate = vi.fn(async () => ({ ok: true, value: { revision: 2 } }))
      const describe = vi.fn(async () => ({
        ok: true,
        value: {
          namespaces: [
            { ns: 'llm-pi-ai', revision: 1, value: { providers: { rendcore: { models: [{ id: 'old-model' }] } } } },
            { ns: 'agent-default-model', revision: 1, value: { provider: 'rendcore', model: 'old-model' } }
          ]
        }
      }))
      const remoteObj = {
        $on: (event: string, listener: (payload?: unknown) => void) => {
          const list = listeners.get(event) ?? []
          list.push(listener)
          listeners.set(event, list)
          return () => {}
        },
        settings: { describe, mutate }
      }
      const cleanups: Array<() => void> = []
      plugin.apply({
        slots,
        theme: { overrideTokens: () => () => undefined },
        locale: { register: () => () => undefined, bind: () => (key: string) => key },
        effect: (setup: () => (() => void) | undefined) => {
          const dispose = setup()
          if (typeof dispose === 'function') cleanups.push(dispose)
        },
        get: (name: string) => (name === 'remote' ? remoteObj : undefined)
      })

      const refreshEntry = registrations.find(({ config }) => config.name === 'conversation.input.right' && config.id === 'rendcore-refresh-models')
      expect(refreshEntry).toBeDefined()
      const injectedProps = refreshEntry!.config.inject!()
      const tree = refreshEntry!.component(injectedProps) as { props: { children: unknown[] } }
      const button = tree.props.children.find(
        (node): node is { type: string; props: { onClick: () => void; 'data-rendcore-refresh-models'?: string } } =>
          Boolean(node && typeof node === 'object' && 'props' in node && (node as { props?: { 'data-rendcore-refresh-models'?: string } }).props?.['data-rendcore-refresh-models'] === 'true')
      )
      expect(button).toBeDefined()

      // 1) Manual click refreshes and live-updates llm-pi-ai + agent-default-model
      button!.props.onClick()
      await vi.advanceTimersByTimeAsync(10)
      expect(refreshRendCoreModels).toHaveBeenCalledTimes(1)
      expect(mutate).toHaveBeenCalledWith(
        'llm-pi-ai',
        [{ op: 'set', path: ['providers', 'rendcore', 'models'], value: [{ id: 'glm-5.3', name: 'glm-5.3', contextWindow: 1048576, maxTokens: 131072, input: ['text', 'image'] }] }],
        1
      )
      expect(mutate).toHaveBeenCalledWith(
        'agent-default-model',
        [{ op: 'set', path: ['model'], value: 'glm-5.3' }],
        1
      )

      // 2) Updating RENDCORE_API_KEY auto-refreshes after debounce (ignores unrelated keys)
      for (const listener of listeners.get('credentials/reference-updated') ?? []) listener('OTHER_KEY')
      await vi.advanceTimersByTimeAsync(1000)
      expect(refreshRendCoreModels).toHaveBeenCalledTimes(1)

      for (const listener of listeners.get('credentials/reference-updated') ?? []) listener('RENDCORE_API_KEY')
      await vi.advanceTimersByTimeAsync(650)
      expect(refreshRendCoreModels).toHaveBeenCalledTimes(2)

      // 3) Hourly periodic refresh while open
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
      expect(refreshRendCoreModels).toHaveBeenCalledTimes(3)

      for (const dispose of cleanups) dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('boots cleanly inside a real Cordis Context without throwing on ctx.remote', async () => {
    const source = await readFile(
      path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
      'utf8'
    )
    let definition: {
      factory: (require: (id: string) => unknown) => {
        apply: (ctx: unknown) => void
        inject: string[]
      }
    } | undefined
    const document = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: vi.fn() })),
      head: { appendChild: vi.fn() }
    }
    vm.runInNewContext(source, {
      document,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      navigator: { language: 'zh-CN' },
      window: {
        dshDesktop: {
          getRepairDraft: vi.fn(),
          openRepairAgent: vi.fn(),
          rendcoreUpstreams: { read: vi.fn(), probe: vi.fn(), save: vi.fn() },
          refreshRendCoreModels: vi.fn(async () => ({ ok: true, models: [{ id: 'glm-5.3', name: 'glm-5.3', input: ['text', 'image'] }] }))
        },
        __ModuleLoader__: {
          load: (value: typeof definition) => {
            definition = value
          }
        }
      }
    })
    const plugin = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement: vi.fn(),
          Fragment: 'Fragment',
          useEffect: vi.fn(),
          useState: (initial: unknown) => [initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark: vi.fn(), FishLogo: vi.fn(), MenuItemButton: vi.fn(), Tooltip: vi.fn() }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const root = new Context()
    const registered: Array<{ config: { name: string; id?: string; inject?: () => Record<string, unknown> }; component: (props: Record<string, unknown>) => unknown }> = []
    const mutate = vi.fn(async (ns: string) => {
      if (ns === 'agent-default-model') {
        return { ok: false, error: { code: 'settings/rejected', message: 'Configuration for "agent-default-model" is overridden by a home patch or command-line overlay' } }
      }
      return { ok: true, value: { revision: 2 } }
    })
    const describe = vi.fn(async () => ({
      ok: true,
      value: {
        namespaces: [
          { ns: 'llm-pi-ai', revision: 1, value: { providers: { rendcore: { models: [{ id: 'old' }] } } } }
        ]
      }
    }))
    root.provide('locale', { register: () => () => undefined, bind: () => (key: string) => key } as never)
    root.provide('slots', {
      inject: (_name: string, cb: () => unknown) => cb(),
      register: (config: { name: string; id?: string; inject?: () => Record<string, unknown> }, component: (props: Record<string, unknown>) => unknown) => {
        registered.push({ config, component })
        return () => undefined
      }
    } as never)
    root.provide('remote', {
      $on: vi.fn(() => () => undefined)
    } as never)
    root.provide('remote.session', { openWorkspacePath: vi.fn() } as never)
    root.provide('remote.settings', { describe, mutate } as never)
    root.provide('sessions', { list: { getSnapshot: () => ({ byId: {} }) } } as never)
    root.provide('uiWorkspace', { deleteSession: vi.fn() } as never)
    root.provide('configForms', { get: () => undefined } as never)
    root.provide('sidebarRight', { openTabIn: vi.fn() } as never)
    root.provide('sidebarRightTabs', { get: () => undefined } as never)
    root.provide('theme', { overrideTokens: () => () => undefined } as never)
    const fiber = root.plugin(plugin)
    await fiber
    const entry = registered.find((row) => row.config.name === 'conversation.input.right')
    expect(entry).toBeDefined()
    const props = entry!.config.inject!()
    const { coordinator } = props as { coordinator: { refresh: (reason: string) => Promise<unknown> } }
    const outcome = await coordinator.refresh('manual') as { ok: boolean }
    expect(outcome.ok).toBe(true)
    expect((coordinator as unknown as { getSnapshot: () => { status: { kind: string } | null } }).getSnapshot().status?.kind).toBe('ok')
    expect(describe).toHaveBeenCalled()
    expect(mutate).toHaveBeenCalled()
    await fiber.dispose()
  })

  it('uses host-applied reload result without calling remote.settings.mutate', async () => {
    const source = await readFile(path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'), 'utf8')
    let definition: { id: string; factory: (req: (id: string) => unknown) => { inject?: string[]; apply: (ctx: unknown) => void } } | undefined
    const document = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: vi.fn() })),
      head: { appendChild: vi.fn() }
    }
    const refreshRendCoreModels = vi.fn(async () => ({
      ok: true,
      applied: true,
      changed: true,
      models: [{ id: 'gemini-4-neon', name: 'gemini-4-neon', contextWindow: 1048576, maxTokens: 65536, input: ['text', 'image'] }]
    }))
    vm.runInNewContext(source, {
      document,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      navigator: { language: 'zh-CN' },
      window: {
        dshDesktop: {
          getRepairDraft: vi.fn(),
          openRepairAgent: vi.fn(),
          rendcoreUpstreams: { read: vi.fn(), probe: vi.fn(), save: vi.fn() },
          refreshRendCoreModels
        },
        __ModuleLoader__: {
          load: (value: typeof definition) => {
            definition = value
          }
        }
      }
    })
    const plugin = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement: vi.fn(),
          Fragment: 'Fragment',
          useEffect: vi.fn(),
          useState: (initial: unknown) => [initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark: vi.fn(), FishLogo: vi.fn(), MenuItemButton: vi.fn(), Tooltip: vi.fn() }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const root = new Context()
    const registered: Array<{ config: { name: string; id?: string; inject?: () => Record<string, unknown> }; component: (props: Record<string, unknown>) => unknown }> = []
    const describe = vi.fn(async () => ({ ok: true, value: { namespaces: [] } }))
    const mutate = vi.fn(async () => ({ ok: false, error: { code: 'settings/rejected', message: 'should not be called' } }))
    root.provide('locale', { register: () => () => undefined, bind: () => (key: string, params?: Record<string, string>) => `${key}:${params?.count ?? ''}` } as never)
    root.provide('slots', {
      inject: (_name: string, cb: () => unknown) => cb(),
      register: (config: { name: string; id?: string; inject?: () => Record<string, unknown> }, component: (props: Record<string, unknown>) => unknown) => {
        registered.push({ config, component })
        return () => undefined
      }
    } as never)
    root.provide('remote', { $on: vi.fn(() => () => undefined) } as never)
    root.provide('remote.session', { openWorkspacePath: vi.fn() } as never)
    root.provide('remote.settings', { describe, mutate } as never)
    root.provide('sessions', { list: { getSnapshot: () => ({ byId: {} }) } } as never)
    root.provide('uiWorkspace', { deleteSession: vi.fn() } as never)
    root.provide('configForms', { get: () => undefined } as never)
    root.provide('sidebarRight', { openTabIn: vi.fn() } as never)
    root.provide('sidebarRightTabs', { get: () => undefined } as never)
    root.provide('theme', { overrideTokens: () => () => undefined } as never)
    const fiber = root.plugin(plugin)
    await fiber
    const entry = registered.find((row) => row.config.name === 'conversation.input.right')
    const { coordinator } = entry!.config.inject!() as {
      coordinator: { refresh: (reason: string) => Promise<unknown>; getSnapshot: () => { status: { kind: string; text: string } | null } }
    }
    await coordinator.refresh('manual')
    expect(describe).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
    expect(coordinator.getSnapshot().status).toEqual({ kind: 'ok', text: 'updated:1' })
    await fiber.dispose()
  })

  it('registers the QQ-style screenshot button in conversation.input.left and attaches captured PNG via composer paste', async () => {
    const source = await readFile(
      path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
      'utf8'
    )
    let definition: {
      factory: (require: (id: string) => unknown) => {
        apply: (ctx: unknown) => void
        attachScreenshotPngToComposer: (anchor: unknown, pngBase64: string, filename: string) => boolean
      }
    } | undefined
    const captureScreenshot = vi.fn(async () => ({
      ok: true,
      action: 'attach',
      pngBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
      width: 100,
      height: 80,
      filename: 'screenshot-test.png'
    }))
    const editorFocus = vi.fn()
    const cardFocus = vi.fn()
    let dispatchedPaste: { clipboardData?: { items: Array<{ getAsFile: () => File }> }; defaultPrevented: boolean } | undefined
    const fakeCard = {
      focus: cardFocus,
      querySelector: (selector: string) => (selector === '[contenteditable="true"]' ? { focus: editorFocus } : null),
      dispatchEvent: (event: { clipboardData?: { items: Array<{ getAsFile: () => File }> }; defaultPrevented: boolean; preventDefault: () => void }) => {
        event.preventDefault()
        dispatchedPaste = event
        return false
      }
    }
    const document = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: vi.fn() })),
      head: { appendChild: vi.fn() },
      querySelector: (selector: string) => (selector === '[data-composer-card]' ? fakeCard : null)
    }

    class FakeDataTransfer {
      private list: File[] = []
      items = {
        add: (file: File) => { this.list.push(file) },
        get length() { return 1 },
        [Symbol.iterator]: () => this.list.map((file) => ({ kind: 'file', getAsFile: () => file }))[Symbol.iterator]()
      }
      get files() { return this.list }
    }
    class FakeClipboardEvent {
      type: string
      bubbles: boolean
      cancelable: boolean
      clipboardData: FakeDataTransfer | undefined
      defaultPrevented = false
      constructor(type: string, init?: { bubbles?: boolean; cancelable?: boolean; clipboardData?: FakeDataTransfer }) {
        this.type = type
        this.bubbles = Boolean(init?.bubbles)
        this.cancelable = Boolean(init?.cancelable)
        this.clipboardData = init?.clipboardData
      }
      preventDefault() { this.defaultPrevented = true }
    }

    vm.runInNewContext(source, {
      document,
      File,
      Uint8Array,
      DataTransfer: FakeDataTransfer,
      ClipboardEvent: FakeClipboardEvent,
      navigator: { language: 'zh-CN' },
      window: {
        atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
        localStorage: { getItem: () => null, setItem: vi.fn() },
        dshDesktop: {
          getRepairDraft: vi.fn(),
          openRepairAgent: vi.fn(),
          captureScreenshot
        },
        __ModuleLoader__: {
          load: (value: typeof definition) => {
            definition = value
          }
        }
      }
    })

    const createElement = (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ): { type: unknown; props: Record<string, unknown> } => ({
      type,
      props: { ...props, children }
    })
    const plugin = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement,
          Fragment: 'Fragment',
          useEffect: vi.fn(),
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark: vi.fn(), MenuItemButton: vi.fn(), Tooltip: vi.fn() }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const registrations: Registration[] = []
    const shortcutCommands: Array<{ id: string; resolve: () => { status: string; run?: () => void } }> = []
    let catalogListener: (() => void) | undefined
    let currentCatalog = [{ id: 'screenshot.capture', keys: ['Ctrl', '+', 'Shift', '+', 'S'], aria: 'Control+Shift+S' }]
    let globalTrigger: (() => void) | undefined
    const dshDesktopMock = {
      getRepairDraft: vi.fn(),
      openRepairAgent: vi.fn(),
      captureScreenshot,
      onScreenshotShortcut: (listener: () => void) => {
        globalTrigger = listener
        return () => { globalTrigger = undefined }
      }
    }
    // Re-bind global bridge with onScreenshotShortcut for this test
    vm.runInNewContext(source, {
      document,
      File,
      Uint8Array,
      DataTransfer: FakeDataTransfer,
      ClipboardEvent: FakeClipboardEvent,
      navigator: { language: 'zh-CN' },
      window: {
        atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
        localStorage: { getItem: () => null, setItem: vi.fn() },
        dshDesktop: dshDesktopMock,
        __ModuleLoader__: {
          load: (value: typeof definition) => {
            definition = value
          }
        }
      }
    })
    const pluginWithShortcuts = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement,
          Fragment: 'Fragment',
          useEffect: vi.fn(),
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark: vi.fn(), MenuItemButton: vi.fn(), Tooltip: vi.fn() }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const mockShortcuts = {
      register: (cmd: { id: string; resolve: () => { status: string; run?: () => void } }) => {
        shortcutCommands.push(cmd)
        return () => undefined
      },
      catalog: {
        getSnapshot: () => currentCatalog,
        subscribe: (listener: () => void) => {
          catalogListener = listener
          return () => { catalogListener = undefined }
        }
      }
    }

    pluginWithShortcuts.apply({
      inject: (deps: string[], cb: (scope: { shortcuts: typeof mockShortcuts; effect: (fn: () => unknown) => void }) => void) => {
        if (deps.includes('shortcuts')) {
          cb({ shortcuts: mockShortcuts, effect: (setup) => { setup() } })
        }
      },
      slots: {
        inject: (_name: string, cb: () => unknown) => {
          const result = cb()
          if (result && typeof result === 'object' && Symbol.iterator in result) {
            for (const _entry of result as Iterable<unknown>) void _entry
          }
          return result
        },
        register: (config: Registration['config'], component: Registration['component']) => {
          registrations.push({ config, component })
          return () => undefined
        }
      },
      locale: { register: () => () => undefined, bind: () => (key: string) => key },
      theme: { overrideTokens: () => () => undefined },
      effect: (setup: () => (() => void) | undefined) => setup()
    })

    const screenshotReg = registrations.find((entry) => entry.config.id === 'rendcore-screenshot')
    expect(screenshotReg).toBeDefined()
    expect(screenshotReg?.config.name).toBe('conversation.input.left')
    expect(screenshotReg?.config.order).toBe(10)
    expect(shortcutCommands.map((cmd) => cmd.id)).toContain('screenshot.capture')
    const { coordinator } = (screenshotReg!.config as unknown as { inject: () => { coordinator: { getSnapshot: () => { shortcutKeys: string[] } } } }).inject()
    expect(coordinator.getSnapshot().shortcutKeys).toEqual(['Ctrl', '+', 'Shift', '+', 'S'])
    currentCatalog = [{ id: 'screenshot.capture', keys: ['Alt', '+', 'A'], aria: 'Alt+A' }]
    catalogListener?.()
    expect(coordinator.getSnapshot().shortcutKeys).toEqual(['Alt', '+', 'A'])
    expect(globalTrigger).toBeTypeOf('function')
    globalTrigger?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(captureScreenshot).toHaveBeenCalledWith({ mode: 'region', hideWindow: true })

    const anchor = { closest: (selector: string) => (selector === '[data-composer-card]' ? fakeCard : null) }
    const attached = pluginWithShortcuts.attachScreenshotPngToComposer(
      anchor,
      Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
      'screenshot-test.png'
    )
    expect(attached).toBe(true)
    expect(cardFocus).toHaveBeenCalledOnce()
    expect(editorFocus).toHaveBeenCalledOnce()
    expect(dispatchedPaste?.defaultPrevented).toBe(true)
    const pastedFiles = [...(dispatchedPaste?.clipboardData?.items ?? [])].map((item) => item.getAsFile())
    expect(pastedFiles).toHaveLength(1)
    expect(pastedFiles[0]?.name).toBe('screenshot-test.png')
    expect(pastedFiles[0]?.type).toBe('image/png')
  })

  it('registers the compaction model selector in settings.models.footer and saves selection/reset', async () => {
    const source = await readFile(path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'), 'utf8')
    let definition: { factory: (require: (id: string) => unknown) => Record<string, unknown> } | undefined
    const compactionSave = vi.fn(async (target: unknown) => ({ target }))
    const compactionRead = vi.fn(async () => ({ target: null }))
    const remoteListeners = new Map<string, Array<() => void>>()
    const catalog = vi.fn(async () => ({
      ok: true,
      value: {
        groups: [
          {
            id: 'rendcore',
            name: 'RendCore',
            models: [
              { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
              { id: 'gemini-3.7-flash-high', name: 'Gemini 3.7 Flash High' }
            ]
          }
        ]
      }
    }))

    const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
      type,
      props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children }
    })
    const fakeReact = {
      Fragment: Symbol('Fragment'),
      createElement,
      useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()],
      useRef: (initial: unknown) => ({ current: initial }),
      useEffect: () => undefined
    }

    vm.runInNewContext(source, {
      document: {
        getElementById: () => null,
        createElement: () => ({ id: '', dataset: {}, textContent: '', remove: vi.fn() }),
        head: { appendChild: vi.fn() }
      },
      navigator: { language: 'zh-CN' },
      window: {
        dshDesktop: {
          rendcoreCompaction: { read: compactionRead, save: compactionSave }
        },
        __ModuleLoader__: {
          load: (value: typeof definition) => { definition = value }
        }
      },
      setTimeout,
      clearTimeout
    })

    const plugin = definition!.factory((id: string) => {
      if (id === 'react') return fakeReact
      if (id === '@deepseek-ai/dsh-client-ui-primitives' || id === '@deepseek-ai/dsh-client-ui-primitives/client') return { Tooltip: () => null, Modal: () => null, Button: () => null, MenuItemButton: () => null }
      if (id === '@deepseek-ai/dsh-client-ui-brand-official') return { IconLogoDeepseekSolidMedium: () => null }
      throw new Error(`Unexpected dependency: ${id}`)
    }) as { apply: (ctx: unknown) => void }

    const registrations: Registration[] = []
    const root = new Context()
    root.provide('locale', { register: () => () => undefined, bind: () => (key: string) => key } as never)
    root.provide('slots', {
      inject: (_name: string, cb: () => unknown) => cb(),
      register: (config: Registration['config'], component: Registration['component']) => {
        registrations.push({ config, component })
        return () => undefined
      }
    } as never)
    root.provide('remote', {
      $on: (event: string, listener: () => void) => {
        const list = remoteListeners.get(event) ?? []
        list.push(listener)
        remoteListeners.set(event, list)
        return () => undefined
      }
    } as never)
    root.provide('remote.models', { catalog } as never)
    root.provide('remote.session', { openWorkspacePath: vi.fn() } as never)
    root.provide('sessions', { list: { getSnapshot: () => ({ byId: {} }) } } as never)
    root.provide('uiWorkspace', { deleteSession: vi.fn() } as never)
    root.provide('configForms', { get: () => undefined } as never)
    root.provide('sidebarRight', { openTabIn: vi.fn() } as never)
    root.provide('sidebarRightTabs', { get: () => undefined } as never)
    root.provide('theme', { overrideTokens: () => () => undefined } as never)

    const fiber = root.plugin(plugin)
    await fiber
    await Promise.resolve()

    const entry = registrations.find(reg => reg.config.name === 'settings.models.footer' && reg.config.id === 'rendcore-compaction-model')
    expect(entry).toBeDefined()
    expect(catalog).toHaveBeenCalled()

    const injected = entry!.config.inject!() as {
      t: (key: string) => string
      catalogService: { getSnapshot: () => { groups: Array<{ id: string; models: Array<{ id: string }> }> }; load: () => Promise<unknown> }
    }
    expect(injected.catalogService.getSnapshot().groups[0]?.models.map(m => m.id)).toEqual([
      'gpt-6.1-sol',
      'gemini-3.7-flash-high'
    ])

    const tree = entry!.component(injected) as {
      props: { 'data-rendcore-compaction-card'?: string; children: Array<{ props?: { children?: unknown } }> }
    }
    expect(tree.props['data-rendcore-compaction-card']).toBe('true')
    const row = tree.props.children[2] as { props: { children: Array<{ type: string; props: { value: string; onChange: (ev: { target: { value: string } }) => void; children: unknown[] } }> } }
    const select = row.props.children.find(node => node?.type === 'select')
    expect(select).toBeDefined()
    expect(select?.props.value).toBe('')
    select!.props.onChange({ target: { value: JSON.stringify(['rendcore', 'gemini-3.7-flash-high']) } })
    await Promise.resolve()
    expect(compactionSave).toHaveBeenCalledWith({ provider: 'rendcore', model: 'gemini-3.7-flash-high' })

    // Re-trigger catalog update event -> refreshes catalog
    const callsBefore = catalog.mock.calls.length
    for (const listener of remoteListeners.get('llm/models-updated') ?? []) listener()
    await Promise.resolve()
    expect(catalog.mock.calls.length).toBeGreaterThan(callsBefore)

    await fiber.dispose()
  })
})
