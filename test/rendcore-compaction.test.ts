import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RendCoreCompactionSettings } from '../src/main/runtime/rendcore-compaction-settings'
import { RENDCORE_COMPACTION_FILENAME } from '../src/shared/rendcore-compaction'
import {
  installCompactionModelOverride,
  parseCompactionTarget,
  readCompactionTarget
} from '../packages/dsh-desktop-client-ui/compaction-override.js'

const tempDirs: string[] = []

async function createHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'rc-compaction-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('RendCoreCompactionSettings', () => {
  it('defaults to null (follow active conversation model) and persists save/reset', async () => {
    const home = await createHome()
    const settings = new RendCoreCompactionSettings(home)
    await settings.load()
    expect(settings.snapshot()).toEqual({ target: null })

    const saved = await settings.save({ provider: 'rendcore', model: ' gemini-3.7-flash-high ' })
    expect(saved).toEqual({ target: { provider: 'rendcore', model: 'gemini-3.7-flash-high' } })

    const raw = JSON.parse(await readFile(join(home, RENDCORE_COMPACTION_FILENAME), 'utf8'))
    expect(raw).toEqual({ provider: 'rendcore', model: 'gemini-3.7-flash-high' })

    const reloaded = new RendCoreCompactionSettings(home)
    await reloaded.load()
    expect(reloaded.snapshot()).toEqual({ target: { provider: 'rendcore', model: 'gemini-3.7-flash-high' } })

    const reset = await reloaded.save(null)
    expect(reset).toEqual({ target: null })
    expect(readCompactionTarget(home)).toBeNull()
  })

  it('rejects invalid targets on save and ignores corrupt files on load', async () => {
    const home = await createHome()
    const settings = new RendCoreCompactionSettings(home)
    await expect(settings.save({ provider: '', model: 'm' })).rejects.toThrow()
    await expect(settings.save({ provider: 'p', model: '   ' })).rejects.toThrow()
    await expect(settings.save('gpt-6.1-sol')).rejects.toThrow()
    expect(parseCompactionTarget({ provider: 'p', model: '' })).toBeNull()
    expect(parseCompactionTarget(null)).toBeNull()

    await mkdir(home, { recursive: true })
    await writeFile(join(home, RENDCORE_COMPACTION_FILENAME), '{not-json', 'utf8')
    await settings.load()
    expect(settings.snapshot()).toEqual({ target: null })
  })
})

describe('installCompactionModelOverride', () => {
  async function setupHost(home: string, resolveModelInfo: (provider: string, model: string) => Promise<unknown>) {
    const root = new Context()
    const warn = vi.fn()
    const seen: Array<{ listener: string; provider: string; model: string; purpose?: string }> = []
    root.provide('llm', { resolveModelInfo } as never)
    const fiber = root.plugin({
      name: 'compaction-override-test',
      apply(ctx: Context) {
        installCompactionModelOverride(ctx, { dshHome: home, onWarn: warn })
      }
    })
    await fiber
    // Simulate a downstream listener such as dsh-model-fix.
    root.on('llm/stream' as never, ((req: { provider: string; model: string; purpose?: string }) => {
      seen.push({ listener: 'downstream', provider: req.provider, model: req.model, purpose: req.purpose })
      return (async function* () {
        yield { type: 'text', text: `${req.provider}/${req.model}` }
      })()
    }) as never)
    const call = async (req: { provider: string; model: string; purpose?: string }) => {
      const chunks: unknown[] = []
      for await (const chunk of root.waterfall('llm/stream' as never, req, async function* () {
        yield { type: 'text', text: `fallback:${req.provider}/${req.model}` }
      }) as AsyncIterable<unknown>) {
        chunks.push(chunk)
      }
      return chunks
    }
    return { root, fiber, warn, seen, call }
  }

  it('keeps the active conversation model when unset, and applies changes immediately without restart', async () => {
    const home = await createHome()
    const resolveModelInfo = vi.fn(async () => ({}))
    const host = await setupHost(home, resolveModelInfo)

    // 1) Default null -> follows conversation model
    const r1 = await host.call({ provider: 'rendcore', model: 'claude-sonnet-4-6', purpose: 'compaction' })
    expect(r1).toEqual([{ type: 'text', text: 'rendcore/claude-sonnet-4-6' }])
    expect(resolveModelInfo).not.toHaveBeenCalled()

    // 2) User sets fixed compaction model -> takes effect immediately on next compaction
    const settings = new RendCoreCompactionSettings(home)
    await settings.save({ provider: 'rendcore', model: 'gemini-3.7-flash-high' })

    const r2 = await host.call({ provider: 'rendcore', model: 'claude-sonnet-4-6', purpose: 'compaction' })
    expect(r2).toEqual([{ type: 'text', text: 'rendcore/gemini-3.7-flash-high' }])
    // Downstream listener saw the overridden model before returning.
    expect(host.seen.at(-1)).toEqual({
      listener: 'downstream',
      provider: 'rendcore',
      model: 'gemini-3.7-flash-high',
      purpose: 'compaction'
    })

    // 3) Normal turn requests are never rewritten
    const r3 = await host.call({ provider: 'rendcore', model: 'claude-sonnet-4-6', purpose: 'turn' })
    expect(r3).toEqual([{ type: 'text', text: 'rendcore/claude-sonnet-4-6' }])

    // 4) Reset back to follow conversation model -> takes effect immediately
    await settings.save(null)
    const r4 = await host.call({ provider: 'rendcore', model: 'claude-opus-4-6-thinking', purpose: 'compaction' })
    expect(r4).toEqual([{ type: 'text', text: 'rendcore/claude-opus-4-6-thinking' }])

    await host.fiber.dispose()
  })

  it('falls back cleanly to the conversation model when the configured model cannot be resolved', async () => {
    const home = await createHome()
    const settings = new RendCoreCompactionSettings(home)
    await settings.save({ provider: 'rendcore', model: 'removed-model' })

    const resolveModelInfo = vi.fn(async () => { throw new Error('model not found') })
    const host = await setupHost(home, resolveModelInfo)

    const result = await host.call({ provider: 'rendcore', model: 'gpt-6.1-sol', purpose: 'compaction' })
    expect(result).toEqual([{ type: 'text', text: 'rendcore/gpt-6.1-sol' }])
    expect(host.warn).toHaveBeenCalledOnce()

    await host.fiber.dispose()
  })
})
