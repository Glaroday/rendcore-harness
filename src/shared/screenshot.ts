export type ScreenshotCaptureMode = 'region' | 'fullscreen'

export type ScreenshotCompleteAction = 'attach' | 'copy'

export interface ScreenshotCaptureOptions {
  mode?: ScreenshotCaptureMode
  hideWindow?: boolean
}

export interface NormalizedScreenshotCaptureOptions {
  mode: ScreenshotCaptureMode
  hideWindow: boolean
}

export interface ScreenshotSelectionRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenshotOverlayPayload {
  displayId: string
  imageDataUrl: string
  displayWidth: number
  displayHeight: number
  imageWidth: number
  imageHeight: number
  scaleFactor: number
  locale: 'zh' | 'en'
}

export interface ScreenshotOverlaySubmit {
  displayId: string
  action: ScreenshotCompleteAction
  rect: ScreenshotSelectionRect
  /** Present only when the user drew annotations on the overlay canvas. */
  annotatedPngBase64?: string
}

export type ScreenshotCaptureResult =
  | {
    ok: true
    action: ScreenshotCompleteAction
    pngBase64?: string
    width: number
    height: number
    filename: string
  }
  | {
    ok: false
    canceled?: boolean
    error?: string
  }

export const SCREENSHOT_COMMAND_ID = 'screenshot.capture'

export const SCREENSHOT_IPC = {
  capture: 'rendcore-screenshot:capture',
  overlayInit: 'rendcore-screenshot:overlay-init',
  overlayReady: 'rendcore-screenshot:overlay-ready',
  overlaySubmit: 'rendcore-screenshot:overlay-submit',
  overlayCancel: 'rendcore-screenshot:overlay-cancel',
  shortcutTrigger: 'rendcore-screenshot:shortcut-trigger'
} as const

const ACCELERATOR_KEY_MAP: Readonly<Record<string, string>> = {
  Slash: '/',
  Comma: ',',
  Period: '.',
  Backslash: '\\',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Space: 'Space',
  Enter: 'Return',
  Escape: 'Escape',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right'
}

/**
 * Convert a normalized shortcut binding into an Electron globalShortcut accelerator.
 * Two-key chords and bare non-function keys are skipped so global hotkeys stay safe.
 */
export function bindingToElectronAccelerator(
  binding: { code: string; secondCode?: string; modifiers: readonly string[] } | null,
  platform: 'macos' | 'windows' | 'linux'
): string | undefined {
  if (binding === null || binding.secondCode !== undefined) return undefined
  let key: string | undefined
  if (/^Key([A-Z])$/u.test(binding.code)) key = binding.code.slice(3)
  else if (/^Digit([0-9])$/u.test(binding.code)) key = binding.code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/u.test(binding.code)) key = binding.code
  else key = ACCELERATOR_KEY_MAP[binding.code]
  if (key === undefined) return undefined

  const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/u.test(binding.code)
  const hasRealModifier = binding.modifiers.some(m => m === 'control' || m === 'alt' || m === 'meta')
  if (!hasRealModifier && !isFunctionKey) return undefined

  const mods: string[] = []
  for (const mod of binding.modifiers) {
    if (mod === 'control') mods.push('Control')
    else if (mod === 'alt') mods.push('Alt')
    else if (mod === 'shift') mods.push('Shift')
    else if (mod === 'meta') mods.push(platform === 'macos' ? 'Command' : 'Super')
  }
  return [...mods, key].join('+')
}

export function normalizeScreenshotOptions(value: unknown): NormalizedScreenshotCaptureOptions {
  if (typeof value !== 'object' || value === null) {
    return { mode: 'region', hideWindow: true }
  }
  const record = value as Record<string, unknown>
  return {
    mode: record.mode === 'fullscreen' ? 'fullscreen' : 'region',
    hideWindow: record.hideWindow !== false
  }
}

/**
 * Map a DIP-space selection rectangle from the overlay onto clamped physical
 * pixel bounds inside the captured NativeImage.
 */
export function computePhysicalCropRect(
  selection: ScreenshotSelectionRect,
  displayWidth: number,
  displayHeight: number,
  imageWidth: number,
  imageHeight: number
): ScreenshotSelectionRect | undefined {
  if (
    !Number.isFinite(selection.x) || !Number.isFinite(selection.y)
    || !Number.isFinite(selection.width) || !Number.isFinite(selection.height)
    || !Number.isFinite(displayWidth) || !Number.isFinite(displayHeight)
    || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)
    || displayWidth <= 0 || displayHeight <= 0 || imageWidth <= 0 || imageHeight <= 0
  ) {
    return undefined
  }
  const scaleX = imageWidth / displayWidth
  const scaleY = imageHeight / displayHeight
  const x1 = Math.max(0, Math.min(imageWidth, Math.round(selection.x * scaleX)))
  const y1 = Math.max(0, Math.min(imageHeight, Math.round(selection.y * scaleY)))
  const x2 = Math.max(0, Math.min(imageWidth, Math.round((selection.x + selection.width) * scaleX)))
  const y2 = Math.max(0, Math.min(imageHeight, Math.round((selection.y + selection.height) * scaleY)))
  const width = x2 - x1
  const height = y2 - y1
  if (width < 2 || height < 2) return undefined
  return { x: x1, y: y1, width, height }
}

export function screenshotFilename(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `screenshot-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`
}
