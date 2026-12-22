import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const COMPACTION_PREF_FILENAME = '.rendcore-compaction.json'
const MAX_TARGET_FIELD_LENGTH = 200

/**
 * Parse a persisted compaction model preference.
 * Returns `null` when missing, empty, or invalid (meaning follow current conversation model).
 */
export function parseCompactionTarget(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!provider || !model) return null
  if (provider.length > MAX_TARGET_FIELD_LENGTH || model.length > MAX_TARGET_FIELD_LENGTH) return null
  return { provider, model }
}

/**
 * Read the user's compaction model override from `dshHome/.rendcore-compaction.json`.
 */
export function readCompactionTarget(dshHome) {
  if (typeof dshHome !== 'string' || dshHome.trim() === '') return null
  try {
    const text = readFileSync(join(dshHome, COMPACTION_PREF_FILENAME), 'utf8')
    return parseCompactionTarget(JSON.parse(text))
  } catch {
    return null
  }
}

/**
 * Install a host-plane `llm/stream` waterfall hook that applies the user's
 * selected compaction model (when set) immediately across all presets.
 * When unset (`null`), compaction follows the active conversation model.
 * When the configured target cannot be resolved, falls back cleanly to the
 * conversation model with a warning rather than failing compaction.
 */
export function installCompactionModelOverride(ctx, options = {}) {
  if (!ctx || typeof ctx.inject !== 'function') return
  const resolveHome = () => options.dshHome ?? process.env.DSH_HOME
  ctx.inject(['llm'], (scoped) => {
    scoped.on('llm/stream', (req, next) => {
      if (req?.purpose !== 'compaction') return next()
      const target = readCompactionTarget(resolveHome())
      if (!target) return next()
      if (req.provider === target.provider && req.model === target.model) return next()
      const llm = scoped.llm
      if (!llm || typeof llm.resolveModelInfo !== 'function') return next()
      return (async function* () {
        const prevProvider = req.provider
        const prevModel = req.model
        let switched = false
        try {
          await llm.resolveModelInfo(target.provider, target.model, req.signal)
          req.provider = target.provider
          req.model = target.model
          switched = true
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          const msg = `[rendcore] compaction model ${target.provider}/${target.model} is unavailable (${detail}); falling back to ${prevProvider}/${prevModel}`
          if (typeof options.onWarn === 'function') {
            options.onWarn(msg)
          } else {
            scoped.logger?.warn?.(msg)
          }
        }
        try {
          yield* next()
        } finally {
          if (switched) {
            req.provider = prevProvider
            req.model = prevModel
          }
        }
      })()
    }, { prepend: true })
  })
}
