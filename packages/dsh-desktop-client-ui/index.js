import { registerDesktopBootRoute } from './boot.js'
import { installCompactionModelOverride } from './compaction-override.js'
import { repairPresetDefinition } from './repair-preset.js'

/** The registry and tools belong to the existing Harness runtime. */
export const inject = ['agentPresets']
export async function apply(ctx) {
  registerDesktopBootRoute(ctx)
  installCompactionModelOverride(ctx)
  const dispose = await ctx.agentPresets.register(repairPresetDefinition())
  ctx.effect(() => dispose)
}
