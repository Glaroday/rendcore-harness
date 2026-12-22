export interface RendCoreCompactionModelTarget {
  provider: string
  model: string
}

export interface RendCoreCompactionSnapshot {
  target: RendCoreCompactionModelTarget | null
}

export const RENDCORE_COMPACTION_FILENAME = '.rendcore-compaction.json'

export const RENDCORE_COMPACTION_IPC = {
  read: 'rendcore-compaction:read',
  save: 'rendcore-compaction:save'
} as const
