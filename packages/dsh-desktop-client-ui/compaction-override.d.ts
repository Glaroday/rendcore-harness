import type { Context } from '@deepseek-ai/cordis'
import type { RendCoreCompactionModelTarget } from '../../src/shared/rendcore-compaction'

export const COMPACTION_PREF_FILENAME: string
export function parseCompactionTarget(raw: unknown): RendCoreCompactionModelTarget | null
export function readCompactionTarget(dshHome: string | undefined): RendCoreCompactionModelTarget | null
export function installCompactionModelOverride(ctx: Context, options?: { dshHome?: string; onWarn?: (message: string) => void }): void
