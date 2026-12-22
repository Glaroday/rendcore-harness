import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import {
  RENDCORE_COMPACTION_FILENAME,
  type RendCoreCompactionModelTarget,
  type RendCoreCompactionSnapshot
} from '../../shared/rendcore-compaction'

const MAX_TARGET_FIELD_LENGTH = 200

function parseTarget(value: unknown): RendCoreCompactionModelTarget | null | undefined {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.provider !== 'string' || typeof record.model !== 'string') return undefined
  const provider = record.provider.trim()
  const model = record.model.trim()
  if (provider.length === 0 || model.length === 0) return undefined
  if (provider.length > MAX_TARGET_FIELD_LENGTH || model.length > MAX_TARGET_FIELD_LENGTH) return undefined
  return { provider, model }
}

export class RendCoreCompactionSettings {
  private target: RendCoreCompactionModelTarget | null = null
  private writing: Promise<void> = Promise.resolve()
  private readonly path: string

  constructor(dshHome: string) {
    this.path = join(dshHome, RENDCORE_COMPACTION_FILENAME)
  }

  async load(): Promise<void> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, 'utf8'))
      const parsed = parseTarget(raw)
      if (parsed !== undefined) {
        this.target = parsed
      } else {
        console.warn('[rendcore] Ignoring invalid compaction model preference')
        this.target = null
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[rendcore] Could not load compaction model preference')
      }
      this.target = null
    }
  }

  snapshot(): RendCoreCompactionSnapshot {
    return { target: this.target ? { ...this.target } : null }
  }

  async save(value: unknown): Promise<RendCoreCompactionSnapshot> {
    const parsed = parseTarget(value)
    if (parsed === undefined) throw new Error('Invalid RendCore compaction model target')
    const operation = this.writing.catch(() => undefined).then(async () => {
      await writeFileAtomic(this.path, JSON.stringify(parsed), { mode: 0o600 })
      this.target = parsed
    })
    this.writing = operation
    await operation
    return this.snapshot()
  }
}
