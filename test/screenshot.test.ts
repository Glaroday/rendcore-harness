import { describe, expect, it } from 'vitest'
import {
  bindingToElectronAccelerator,
  computePhysicalCropRect,
  normalizeScreenshotOptions,
  screenshotFilename
} from '../src/shared/screenshot'

describe('screenshot shared helpers', () => {
  it('normalizes capture options with QQ-style defaults', () => {
    expect(normalizeScreenshotOptions(undefined)).toEqual({ mode: 'region', hideWindow: true })
    expect(normalizeScreenshotOptions(null)).toEqual({ mode: 'region', hideWindow: true })
    expect(normalizeScreenshotOptions({ mode: 'fullscreen', hideWindow: false })).toEqual({
      mode: 'fullscreen',
      hideWindow: false
    })
    expect(normalizeScreenshotOptions({ mode: 'unknown', hideWindow: 'yes' })).toEqual({
      mode: 'region',
      hideWindow: true
    })
  })

  it('maps DIP selection rectangles accurately onto HiDPI physical pixels and clamps bounds', () => {
    // 150% DPI monitor: 1920x1080 DIP -> 2880x1620 physical
    expect(
      computePhysicalCropRect({ x: 100, y: 200, width: 400, height: 300 }, 1920, 1080, 2880, 1620)
    ).toEqual({
      x: 150,
      y: 300,
      width: 600,
      height: 450
    })

    // Clamps negative / overflowing edges cleanly
    expect(
      computePhysicalCropRect({ x: -20, y: 1000, width: 2000, height: 200 }, 1920, 1080, 1920, 1080)
    ).toEqual({
      x: 0,
      y: 1000,
      width: 1920,
      height: 80
    })

    // Rejects degenerate / tiny selections
    expect(
      computePhysicalCropRect({ x: 10, y: 10, width: 1, height: 100 }, 1920, 1080, 1920, 1080)
    ).toBeUndefined()
    expect(
      computePhysicalCropRect({ x: Number.NaN, y: 0, width: 100, height: 100 }, 1920, 1080, 1920, 1080)
    ).toBeUndefined()
  })

  it('formats timestamped screenshot filenames deterministically', () => {
    const fixed = new Date(2026, 11, 5, 9, 4, 7)
    expect(screenshotFilename(fixed)).toBe('screenshot-20261205-090407.png')
  })

  it('converts normalized shortcut bindings into safe Electron global accelerators', () => {
    expect(bindingToElectronAccelerator({ code: 'KeyS', modifiers: ['control', 'shift'] }, 'windows')).toBe('Control+Shift+S')
    expect(bindingToElectronAccelerator({ code: 'KeyA', modifiers: ['control', 'alt'] }, 'windows')).toBe('Control+Alt+A')
    expect(bindingToElectronAccelerator({ code: 'KeyA', modifiers: ['alt'] }, 'windows')).toBe('Alt+A')
    expect(bindingToElectronAccelerator({ code: 'KeyS', modifiers: ['shift', 'meta'] }, 'macos')).toBe('Shift+Command+S')
    expect(bindingToElectronAccelerator({ code: 'F1', modifiers: [] }, 'windows')).toBe('F1')
    expect(bindingToElectronAccelerator({ code: 'ArrowUp', modifiers: ['control', 'alt'] }, 'windows')).toBe('Control+Alt+Up')
    // Unsafe bare letters or two-key chords stay in-app only
    expect(bindingToElectronAccelerator({ code: 'KeyA', modifiers: [] }, 'windows')).toBeUndefined()
    expect(bindingToElectronAccelerator({ code: 'KeyA', modifiers: ['shift'] }, 'windows')).toBeUndefined()
    expect(bindingToElectronAccelerator({ code: 'KeyA', secondCode: 'KeyB', modifiers: ['control'] }, 'windows')).toBeUndefined()
    expect(bindingToElectronAccelerator(null, 'windows')).toBeUndefined()
  })
})
