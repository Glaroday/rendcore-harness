import { createRequire } from 'node:module'
import {
  BrowserWindow,
  clipboard,
  ClipboardItem,
  desktopCapturer,
  ipcMain,
  nativeImage,
  screen,
  type Display,
  type NativeImage,
  type WebContents
} from 'electron'
import {
  computePhysicalCropRect,
  normalizeScreenshotOptions,
  SCREENSHOT_IPC,
  screenshotFilename,
  type ScreenshotCaptureOptions,
  type ScreenshotCaptureResult,
  type ScreenshotOverlayPayload,
  type ScreenshotOverlaySubmit
} from '../../shared/screenshot'

const HIDE_WINDOW_SETTLE_MS = 220
const MAX_ANNOTATED_PNG_BASE64_LENGTH = 36 * 1024 * 1024

interface CapturedDisplay {
  display: Display
  displayId: string
  image: NativeImage
  imageWidth: number
  imageHeight: number
  dataUrl?: string
}

export interface CaptureDesktopScreenshotContext {
  mainWindow: BrowserWindow
  preloadPath: string
  overlayPagePath: string
  locale: string
  options?: ScreenshotCaptureOptions | unknown
}

let captureInFlight = false
const requireFromMain = createRequire(import.meta.url)

interface Win32GdiBindings {
  GetDC(hwnd: unknown): unknown
  ReleaseDC(hwnd: unknown, hdc: unknown): number
  CreateCompatibleDC(hdc: unknown): unknown
  CreateCompatibleBitmap(hdc: unknown, cx: number, cy: number): unknown
  SelectObject(hdc: unknown, h: unknown): unknown
  BitBlt(
    hdcDest: unknown, x: number, y: number, cx: number, cy: number,
    hdcSrc: unknown, x1: number, y1: number, rop: number
  ): number
  GetDIBits(
    hdc: unknown, hbm: unknown, start: number, cLines: number,
    lpvBits: Buffer, lpbmi: Buffer, usage: number
  ): number
  DeleteObject(ho: unknown): number
  DeleteDC(hdc: unknown): number
}

let cachedWin32Gdi: Win32GdiBindings | null | undefined

function loadWin32Gdi(): Win32GdiBindings | null {
  if (process.platform !== 'win32') return null
  if (cachedWin32Gdi !== undefined) return cachedWin32Gdi
  try {
    const koffi = requireFromMain('koffi') as {
      load: (name: string) => { func: (signature: string) => (...args: never[]) => unknown }
    }
    const user32 = koffi.load('user32.dll')
    const gdi32 = koffi.load('gdi32.dll')
    cachedWin32Gdi = {
      GetDC: user32.func('void* __stdcall GetDC(void* hwnd)') as Win32GdiBindings['GetDC'],
      ReleaseDC: user32.func('int __stdcall ReleaseDC(void* hwnd, void* hdc)') as Win32GdiBindings['ReleaseDC'],
      CreateCompatibleDC: gdi32.func('void* __stdcall CreateCompatibleDC(void* hdc)') as Win32GdiBindings['CreateCompatibleDC'],
      CreateCompatibleBitmap: gdi32.func('void* __stdcall CreateCompatibleBitmap(void* hdc, int cx, int cy)') as Win32GdiBindings['CreateCompatibleBitmap'],
      SelectObject: gdi32.func('void* __stdcall SelectObject(void* hdc, void* h)') as Win32GdiBindings['SelectObject'],
      BitBlt: gdi32.func('int __stdcall BitBlt(void* hdcDest, int x, int y, int cx, int cy, void* hdcSrc, int x1, int y1, uint32_t rop)') as Win32GdiBindings['BitBlt'],
      GetDIBits: gdi32.func('int __stdcall GetDIBits(void* hdc, void* hbm, uint32_t start, uint32_t cLines, _Out_ uint8_t* lpvBits, _Inout_ uint8_t* lpbmi, uint32_t usage)') as Win32GdiBindings['GetDIBits'],
      DeleteObject: gdi32.func('int __stdcall DeleteObject(void* ho)') as Win32GdiBindings['DeleteObject'],
      DeleteDC: gdi32.func('int __stdcall DeleteDC(void* hdc)') as Win32GdiBindings['DeleteDC']
    }
  } catch {
    cachedWin32Gdi = null
  }
  return cachedWin32Gdi
}

function captureDisplaysWin32Gdi(displays: readonly Display[]): CapturedDisplay[] {
  const gdi = loadWin32Gdi()
  if (gdi === null) return []
  const SRCCOPY = 0x00CC0020
  const CAPTUREBLT = 0x40000000
  const captures: CapturedDisplay[] = []
  const hdcScreen = gdi.GetDC(null)
  if (!hdcScreen) return []
  try {
    for (const display of displays) {
      const phys = screen.dipToScreenRect(null, display.bounds)
      const width = Math.max(1, Math.round(phys.width))
      const height = Math.max(1, Math.round(phys.height))
      const hdcMem = gdi.CreateCompatibleDC(hdcScreen)
      if (!hdcMem) continue
      const hBitmap = gdi.CreateCompatibleBitmap(hdcScreen, width, height)
      if (!hBitmap) {
        gdi.DeleteDC(hdcMem)
        continue
      }
      const hOld = gdi.SelectObject(hdcMem, hBitmap)
      try {
        let ok = gdi.BitBlt(hdcMem, 0, 0, width, height, hdcScreen, Math.round(phys.x), Math.round(phys.y), SRCCOPY | CAPTUREBLT)
        if (!ok) {
          ok = gdi.BitBlt(hdcMem, 0, 0, width, height, hdcScreen, Math.round(phys.x), Math.round(phys.y), SRCCOPY)
        }
        if (!ok) continue
        const bmi = Buffer.alloc(40)
        bmi.writeUInt32LE(40, 0)
        bmi.writeInt32LE(width, 4)
        bmi.writeInt32LE(-height, 8)
        bmi.writeUInt16LE(1, 12)
        bmi.writeUInt16LE(32, 14)
        bmi.writeUInt32LE(0, 16)
        const bgra = Buffer.alloc(width * height * 4)
        const lines = gdi.GetDIBits(hdcMem, hBitmap, 0, height, bgra, bmi, 0)
        if (lines <= 0) continue
        for (let i = 3; i < bgra.length; i += 4) bgra[i] = 0xff
        const image = nativeImage.createFromBitmap(bgra, { width, height })
        if (image.isEmpty()) continue
        captures.push({
          display,
          displayId: String(display.id),
          image,
          imageWidth: width,
          imageHeight: height
        })
      } finally {
        gdi.SelectObject(hdcMem, hOld)
        gdi.DeleteObject(hBitmap)
        gdi.DeleteDC(hdcMem)
      }
    }
  } finally {
    gdi.ReleaseDC(null, hdcScreen)
  }
  return captures
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

function overlayLocale(locale: string): 'zh' | 'en' {
  return locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

async function writePngToClipboard(pngBuffer: Buffer): Promise<void> {
  try {
    const blob = new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' })
    await clipboard.write([new ClipboardItem({ 'image/png': blob })])
  } catch (error) {
    console.warn('[screenshot] failed to write image to clipboard', error)
  }
}

export function matchDisplaysToSources(
  displays: readonly Display[],
  sources: ReadonlyArray<{ display_id: string; thumbnail: NativeImage }>
): CapturedDisplay[] {
  const used = new Set<number>()
  const matched: CapturedDisplay[] = []
  for (let i = 0; i < displays.length; i += 1) {
    const display = displays[i]!
    const displayId = String(display.id)
    let sourceIndex = sources.findIndex((source, idx) => !used.has(idx) && source.display_id === displayId)
    if (sourceIndex < 0 && sources.length === displays.length && !used.has(i)) {
      sourceIndex = i
    }
    if (sourceIndex < 0) {
      sourceIndex = sources.findIndex((_source, idx) => !used.has(idx))
    }
    if (sourceIndex < 0) continue
    used.add(sourceIndex)
    const image = sources[sourceIndex]!.thumbnail
    if (image.isEmpty()) continue
    const size = image.getSize()
    if (size.width <= 0 || size.height <= 0) continue
    matched.push({
      display,
      displayId,
      image,
      imageWidth: size.width,
      imageHeight: size.height
    })
  }
  return matched
}

function isValidSubmitPayload(value: unknown): value is ScreenshotOverlaySubmit {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.displayId !== 'string' || record.displayId === '') return false
  if (record.action !== 'attach' && record.action !== 'copy') return false
  if (typeof record.rect !== 'object' || record.rect === null) return false
  const rect = record.rect as Record<string, unknown>
  if (
    typeof rect.x !== 'number' || typeof rect.y !== 'number'
    || typeof rect.width !== 'number' || typeof rect.height !== 'number'
  ) {
    return false
  }
  if (record.annotatedPngBase64 !== undefined) {
    if (
      typeof record.annotatedPngBase64 !== 'string'
      || record.annotatedPngBase64.length === 0
      || record.annotatedPngBase64.length > MAX_ANNOTATED_PNG_BASE64_LENGTH
    ) {
      return false
    }
  }
  return true
}

function lockOverlayNavigation(overlay: BrowserWindow): void {
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  overlay.webContents.on('will-navigate', event => { event.preventDefault() })
  overlay.webContents.on('will-attach-webview', event => { event.preventDefault() })
}

export async function captureDesktopScreenshot(
  context: CaptureDesktopScreenshotContext
): Promise<ScreenshotCaptureResult> {
  if (captureInFlight) {
    return { ok: false, canceled: true }
  }
  captureInFlight = true
  const options = normalizeScreenshotOptions(context.options)
  const { mainWindow } = context
  const shouldHide = options.hideWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  let windowHidden = false
  const overlayWindows: BrowserWindow[] = []
  let handlersRegistered = false

  const closeOverlays = (): void => {
    const list = overlayWindows.splice(0, overlayWindows.length)
    for (const overlay of list) {
      if (!overlay.isDestroyed()) overlay.destroy()
    }
  }

  const restoreMainWindow = (focus: boolean): void => {
    if (mainWindow.isDestroyed()) return
    if (windowHidden) {
      windowHidden = false
      mainWindow.show()
    }
    if (focus) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  }

  try {
    if (shouldHide) {
      mainWindow.hide()
      windowHidden = true
      await delay(HIDE_WINDOW_SETTLE_MS)
    }

    const displays = screen.getAllDisplays()
    if (displays.length === 0) {
      return { ok: false, error: 'No display available for screenshot.' }
    }

    const maxPhysWidth = Math.max(
      1,
      ...displays.map(d => Math.round(d.bounds.width * (d.scaleFactor || 1)))
    )
    const maxPhysHeight = Math.max(
      1,
      ...displays.map(d => Math.round(d.bounds.height * (d.scaleFactor || 1)))
    )

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: maxPhysWidth, height: maxPhysHeight },
      fetchWindowIcons: false
    })

    let captures = matchDisplaysToSources(displays, sources)
    if (captures.length === 0 && process.platform === 'win32') {
      captures = captureDisplaysWin32Gdi(displays)
    }
    if (captures.length === 0) {
      return { ok: false, error: 'Unable to capture screen content.' }
    }

    const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const cursorDisplayId = String(cursorDisplay.id)

    if (options.mode === 'fullscreen') {
      const target = captures.find(item => item.displayId === cursorDisplayId) ?? captures[0]!
      const pngBuffer = target.image.toPNG()
      await writePngToClipboard(pngBuffer)
      restoreMainWindow(true)
      return {
        ok: true,
        action: 'attach',
        pngBase64: pngBuffer.toString('base64'),
        width: target.imageWidth,
        height: target.imageHeight,
        filename: screenshotFilename()
      }
    }

    const locale = overlayLocale(context.locale)
    const capturesByContents = new Map<WebContents, CapturedDisplay>()
    const paintedResolvers = new Map<WebContents, () => void>()

    let settled = false
    let closingForSubmit = false
    let finish!: (result: ScreenshotCaptureResult) => void
    const outcome = new Promise<ScreenshotCaptureResult>(resolve => {
      finish = value => {
        if (settled) return
        settled = true
        resolve(value)
      }
    })

    const onMainClosed = (): void => { finish({ ok: false, canceled: true }) }
    if (!mainWindow.isDestroyed()) mainWindow.once('closed', onMainClosed)

    ipcMain.removeHandler(SCREENSHOT_IPC.overlayInit)
    ipcMain.removeHandler(SCREENSHOT_IPC.overlayReady)
    ipcMain.removeHandler(SCREENSHOT_IPC.overlaySubmit)
    ipcMain.removeHandler(SCREENSHOT_IPC.overlayCancel)
    handlersRegistered = true

    ipcMain.handle(SCREENSHOT_IPC.overlayInit, (event): ScreenshotOverlayPayload | null => {
      const captured = capturesByContents.get(event.sender)
      if (captured === undefined) return null
      captured.dataUrl ??= `data:image/png;base64,${captured.image.toPNG().toString('base64')}`
      return {
        displayId: captured.displayId,
        imageDataUrl: captured.dataUrl,
        displayWidth: captured.display.bounds.width,
        displayHeight: captured.display.bounds.height,
        imageWidth: captured.imageWidth,
        imageHeight: captured.imageHeight,
        scaleFactor: captured.display.scaleFactor || 1,
        locale
      }
    })

    ipcMain.handle(SCREENSHOT_IPC.overlayReady, event => {
      const resolvePainted = paintedResolvers.get(event.sender)
      if (resolvePainted === undefined) return { ok: false }
      paintedResolvers.delete(event.sender)
      resolvePainted()
      return { ok: true }
    })

    ipcMain.handle(SCREENSHOT_IPC.overlayCancel, event => {
      if (!capturesByContents.has(event.sender)) return { ok: false }
      finish({ ok: false, canceled: true })
      closeOverlays()
      return { ok: true }
    })

    ipcMain.handle(SCREENSHOT_IPC.overlaySubmit, async (event, payload: unknown) => {
      const captured = capturesByContents.get(event.sender)
      if (captured === undefined || !isValidSubmitPayload(payload) || payload.displayId !== captured.displayId) {
        return { ok: false }
      }
      if (settled || closingForSubmit) return { ok: false }

      let finalImage: NativeImage
      let pngBuffer: Buffer
      try {
        if (payload.annotatedPngBase64 !== undefined) {
          pngBuffer = Buffer.from(payload.annotatedPngBase64, 'base64')
          finalImage = nativeImage.createFromBuffer(pngBuffer)
          if (finalImage.isEmpty()) {
            finish({ ok: false, error: 'Invalid screenshot image data.' })
            closeOverlays()
            return { ok: false }
          }
        } else {
          const cropRect = computePhysicalCropRect(
            payload.rect,
            captured.display.bounds.width,
            captured.display.bounds.height,
            captured.imageWidth,
            captured.imageHeight
          )
          if (cropRect === undefined) {
            finish({ ok: false, canceled: true })
            closeOverlays()
            return { ok: false }
          }
          finalImage = captured.image.crop(cropRect)
          if (finalImage.isEmpty()) {
            finish({ ok: false, error: 'Cropped screenshot is empty.' })
            closeOverlays()
            return { ok: false }
          }
          pngBuffer = finalImage.toPNG()
        }
      } catch (error) {
        finish({ ok: false, error: error instanceof Error ? error.message : String(error) })
        closeOverlays()
        return { ok: false }
      }

      const finalSize = finalImage.getSize()
      closingForSubmit = true
      closeOverlays()
      await writePngToClipboard(pngBuffer)
      const result: ScreenshotCaptureResult = {
        ok: true,
        action: payload.action,
        ...(payload.action === 'attach' ? { pngBase64: pngBuffer.toString('base64') } : {}),
        width: finalSize.width,
        height: finalSize.height,
        filename: screenshotFilename()
      }
      finish(result)
      return { ok: true }
    })

    try {
      const readyPromises: Promise<void>[] = []
      const createdOverlays: Array<{ overlay: BrowserWindow; captured: CapturedDisplay }> = []
      let focusTarget: BrowserWindow | undefined

      for (const captured of captures) {
        const { bounds } = captured.display
        const overlay = new BrowserWindow({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          frame: false,
          transparent: false,
          resizable: false,
          movable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          skipTaskbar: true,
          alwaysOnTop: true,
          hasShadow: false,
          enableLargerThanScreen: true,
          show: false,
          backgroundColor: '#000000',
          webPreferences: {
            preload: context.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            devTools: false
          }
        })
        const contents = overlay.webContents
        lockOverlayNavigation(overlay)
        overlay.setBounds(bounds)
        overlay.setAlwaysOnTop(true, 'screen-saver')
        overlay.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
        overlayWindows.push(overlay)
        createdOverlays.push({ overlay, captured })
        capturesByContents.set(contents, captured)

        if (captured.displayId === cursorDisplayId || focusTarget === undefined) {
          focusTarget = overlay
        }

        const painted = new Promise<void>(resolve => {
          const timer = setTimeout(() => {
            paintedResolvers.delete(contents)
            resolve()
          }, 1500)
          paintedResolvers.set(contents, () => {
            clearTimeout(timer)
            resolve()
          })
        })

        overlay.on('closed', () => {
          capturesByContents.delete(contents)
          const resolvePainted = paintedResolvers.get(contents)
          if (resolvePainted !== undefined) {
            paintedResolvers.delete(contents)
            resolvePainted()
          }
          if (!settled && !closingForSubmit) {
            finish({ ok: false, canceled: true })
            closeOverlays()
          }
        })

        readyPromises.push(
          overlay.loadFile(context.overlayPagePath).then(() => painted).catch(error => {
            finish({ ok: false, error: error instanceof Error ? error.message : String(error) })
            closeOverlays()
          })
        )
      }

      await Promise.all(readyPromises)
      if (!settled) {
        for (const { overlay, captured } of createdOverlays) {
          if (overlay.isDestroyed()) continue
          overlay.setBounds(captured.display.bounds)
          if (overlay === focusTarget) overlay.show()
          else overlay.showInactive()
        }
        if (focusTarget !== undefined && !focusTarget.isDestroyed()) {
          focusTarget.focus()
        }
      }

      const result = await outcome
      return result
    } finally {
      if (!mainWindow.isDestroyed()) mainWindow.removeListener('closed', onMainClosed)
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    closeOverlays()
    if (handlersRegistered) {
      ipcMain.removeHandler(SCREENSHOT_IPC.overlayInit)
      ipcMain.removeHandler(SCREENSHOT_IPC.overlayReady)
      ipcMain.removeHandler(SCREENSHOT_IPC.overlaySubmit)
      ipcMain.removeHandler(SCREENSHOT_IPC.overlayCancel)
    }
    restoreMainWindow(true)
    captureInFlight = false
  }
}
