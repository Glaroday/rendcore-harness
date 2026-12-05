import { desktopLocale, type DesktopLocale } from '../shared/desktop-locale'
import { updateText } from '../shared/desktop-update-messages'
import { isHarnessBootPage } from '../shared/harness-boot'

export const BOOT_COVER_ID = 'dsh-desktop-boot-cover'
export const BOOT_COVER_STYLE_ID = 'dsh-desktop-boot-cover-style'
export const BOOT_COVER_STALL_MS = 20_000
/** Same files splash.html loads, served by the desktop protocol so the Harness origin can paint them. */
export const BOOT_COVER_MARK_URL = 'dsh-desktop://desktop/startup-whale.gif'

// Keep both startup surfaces gray-black, independently of the main UI theme.
const BACKGROUND = '#141416'
const MARK_WIDTH_PX = 280
const MARK_ASPECT_RATIO = '480 / 276'

export interface BootCoverOptions {
  document: Document
  locale: DesktopLocale
  productName?: string
  stallMs?: number
  schedule?: (callback: () => void, delayMs: number) => number
  cancel?: (timer: number) => void
  subscribePageHide?: (listener: () => void) => () => void
}

export interface BootCover {
  holdForFailure(): void
  releaseWhenReady(): void
  dispose(): void
}

/**
 * A client shell is ready only when Harness has mounted it and this launch has
 * not already started collecting a boot failure. The failure screen can briefly
 * coexist with a sidebar root; failure keeps the cover up.
 */
export function shouldReleaseBootCover(input: {
  bootFailurePending: boolean
  clientReady: boolean
}): boolean {
  return input.clientReady && !input.bootFailurePending
}

/** Cover the packaged Harness shell and legacy loopback page, never recovery documents. */
export const isHarnessBootCoverTarget = isHarnessBootPage

const covers = new WeakMap<Document, BootCover>()

/**
 * Cover the Harness document until its client shell is ready.
 * The boot failure screen is painted by Harness itself; this host seam hides
 * that screen without navigating away from the diagnostics Desktop still reads.
 * There is no plugin slot at this point because the failure is that plugins did not mount.
 */
export function mountBootCover(href: string, options: BootCoverOptions): BootCover | undefined {
  if (!isHarnessBootCoverTarget(href)) return undefined
  const existing = covers.get(options.document)
  if (existing) return existing

  const doc = options.document
  const locale = options.locale
  const stallMs = options.stallMs ?? BOOT_COVER_STALL_MS
  const schedule = options.schedule ?? ((callback, delayMs): number => {
    const view = doc.defaultView
    // The DOM timer id is a number. The compiler also sees Node's Timeout
    // because this package typechecks with both libraries.
    const timer = view ? view.setTimeout(callback, delayMs) : setTimeout(callback, delayMs)
    return timer as unknown as number
  })
  const cancel = options.cancel ?? ((timer: number) => {
    const view = doc.defaultView
    if (view) view.clearTimeout(timer)
    else clearTimeout(timer)
  })
  const subscribePageHide = options.subscribePageHide ?? ((listener: () => void) => {
    const view = doc.defaultView
    if (!view) return () => {}
    view.addEventListener('pagehide', listener)
    view.addEventListener('unload', listener)
    return () => {
      view.removeEventListener('pagehide', listener)
      view.removeEventListener('unload', listener)
    }
  })

  const pageStyle = doc.createElement('style')
  pageStyle.id = BOOT_COVER_STYLE_ID
  // A descendant can set visibility:visible and show through a hidden parent.
  // Hide the whole boot tree, then explicitly paint the cover which lives
  // outside body so Harness cannot replace it with the failure screen.
  pageStyle.textContent = `
    html { color-scheme: dark; background: ${BACKGROUND} !important; }
    body, body * { visibility: hidden !important; }
    #${BOOT_COVER_ID}, #${BOOT_COVER_ID} * { visibility: visible !important; }
  `
  const cover = doc.createElement('div')
  cover.id = BOOT_COVER_ID
  cover.setAttribute('role', 'status')
  cover.setAttribute('aria-live', 'polite')
  cover.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483646',
    `background:${BACKGROUND}`,
    'color:#f3f4f6'
  ].join(';')
  const shadow = cover.attachShadow({ mode: 'open' })
  // Matches build/splash.html: Cyber-Christmas LQY aurora, crystalline snowfall, and golden star.
  const style = doc.createElement('style')
  style.textContent = `
    :host, :host * { visibility: visible !important; }
    :host { font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    .panel {
      position:fixed;
      inset:0;
      box-sizing:border-box;
      display:grid;
      align-content:center;
      justify-items:center;
      gap:12px;
      padding:32px;
      text-align:center;
      background:
        radial-gradient(ellipse 75% 42% at 50% 12%, rgba(1, 210, 252, 0.14) 0%, rgba(0, 229, 160, 0.05) 45%, transparent 72%),
        radial-gradient(circle at 66% 32%, rgba(255, 212, 121, 0.11) 0%, transparent 42%),
        ${BACKGROUND};
    }
    .markFrame {
      position:relative;
      display:grid;
      place-items:center;
      width:100%;
      transform:translateY(-80px);
    }
    .aura {
      grid-area:1 / 1;
      width:240px;
      height:200px;
      border-radius:50%;
      background:
        radial-gradient(circle at 46% 52%, rgba(1, 210, 252, 0.28) 0%, rgba(1, 210, 252, 0.08) 46%, transparent 72%),
        radial-gradient(circle at 74% 26%, rgba(255, 212, 121, 0.22) 0%, transparent 48%);
      filter:blur(18px);
      animation:rcAura 4s ease-in-out infinite;
      pointer-events:none;
    }
    .hud {
      grid-area:1 / 1;
      width:280px;
      height:220px;
      overflow:visible;
      pointer-events:none;
    }
    .xmasStar { transform-origin:206px 52px; animation:rcStar 3.2s ease-in-out infinite; }
    .flake1 { animation:rcFall 5.2s linear infinite; }
    .flake2 { animation:rcFall 6.4s linear 1.8s infinite; }
    .flake3 { animation:rcFall 4.8s linear 3.1s infinite; }
    .ledA { animation:rcTwinkle 2.2s ease-in-out infinite; }
    .ledB { animation:rcTwinkle 2.6s ease-in-out 0.9s infinite; }
    .mark {
      grid-area:1 / 1;
      width:min(${MARK_WIDTH_PX}px, 100%);
      aspect-ratio:${MARK_ASPECT_RATIO};
      height:auto;
      display:block;
      object-fit:contain;
      filter:drop-shadow(0 12px 24px rgba(0, 0, 0, 0.62)) drop-shadow(0 0 18px rgba(1, 210, 252, 0.26));
      animation:rcFloat 4.4s ease-in-out infinite;
    }
    .progressTrack {
      grid-area:1 / 1;
      align-self:end;
      transform:translateY(28px);
      position:relative;
      width:196px;
      height:3px;
      border-radius:999px;
      background:rgba(255, 255, 255, 0.08);
      overflow:hidden;
      pointer-events:none;
    }
    .progressComet {
      position:absolute;
      top:0;
      left:0;
      width:74px;
      height:100%;
      border-radius:999px;
      background:linear-gradient(90deg, transparent 0%, #01d2fc 38%, #ffd479 74%, #ffffff 92%, transparent 100%);
      box-shadow:0 0 10px #01d2fc, 0 0 14px rgba(255, 212, 121, 0.55);
      animation:rcComet 1.85s cubic-bezier(0.45, 0, 0.55, 1) infinite;
    }
    .startupCopy { position:absolute; display:grid; gap:12px; width:1px; height:1px; padding:0; overflow:hidden; clip-path:inset(50%); }
    :host([data-stalled]) .startupCopy {
      top:calc(50% + 44px); left:32px; right:32px; width:auto; height:auto;
      overflow:visible; clip-path:none;
    }
    h1 { margin:0; font-size:23px; font-weight:650; letter-spacing:-0.02em; }
    p { margin:-4px 0 0; color:#9ca0a8; font-size:13px; }
    @keyframes rcAura { 0%, 100% { opacity:.68; transform:scale(.96); } 50% { opacity:1; transform:scale(1.06); } }
    @keyframes rcStar { 0%, 100% { opacity:.82; transform:scale(.95); } 50% { opacity:1; transform:scale(1.22); } }
    @keyframes rcFall { 0% { opacity:0; transform:translateY(-26px); } 18% { opacity:.85; } 85% { opacity:.7; } 100% { opacity:0; transform:translateY(52px); } }
    @keyframes rcTwinkle { 0%, 100% { opacity:.32; } 50% { opacity:1; } }
    @keyframes rcFloat { 0%, 100% { transform:translateY(0); } 50% { transform:translateY(-3.5px); } }
    @keyframes rcComet { 0% { transform:translateX(-80px); } 100% { transform:translateX(208px); } }
    @media (prefers-reduced-motion: reduce) {
      .aura, .xmasStar, .flake1, .flake2, .flake3, .ledA, .ledB, .mark, .progressComet { animation:none !important; }
      .progressComet { width:100%; transform:none; opacity:.65; }
    }
  `
  const panel = doc.createElement('div')
  panel.className = 'panel'
  const markFrame = doc.createElement('div')
  markFrame.className = 'markFrame'
  markFrame.setAttribute('aria-hidden', 'true')
  const aura = doc.createElement('div')
  aura.className = 'aura'
  const svgNs = 'http://www.w3.org/2000/svg'
  const hud = doc.createElementNS(svgNs, 'svg')
  hud.setAttribute('class', 'hud')
  hud.setAttribute('viewBox', '0 0 280 220')
  hud.setAttribute('fill', 'none')
  hud.innerHTML = [
    '<g class="flake1" stroke="#eaf8ff" stroke-width="1" stroke-linecap="round">',
    '<path d="M 48 38 V 50 M 42.8 41 L 53.2 47 M 53.2 41 L 42.8 47"/>',
    '<path d="M 236 72 V 82 M 231.7 74.5 L 240.3 79.5 M 240.3 74.5 L 231.7 79.5" stroke="#01d2fc"/>',
    '</g>',
    '<g class="flake2" stroke="#ffd479" stroke-width="1" stroke-linecap="round">',
    '<path d="M 74 128 V 138 M 69.7 130.5 L 78.3 135.5 M 78.3 130.5 L 69.7 135.5"/>',
    '<path d="M 218 144 V 154 M 213.7 146.5 L 222.3 151.5 M 222.3 146.5 L 213.7 151.5" stroke="#eaf8ff"/>',
    '</g>',
    '<g class="flake3" stroke="#01d2fc" stroke-width="1" stroke-linecap="round">',
    '<path d="M 102 28 V 36 M 98.5 30 L 105.5 34 M 105.5 30 L 98.5 34"/>',
    '</g>',
    '<circle class="ledA" cx="84" cy="76" r="2.2" fill="#ffd479"/>',
    '<circle class="ledB" cx="196" cy="144" r="2.2" fill="#ff4769"/>',
    '<circle class="ledA" cx="92" cy="148" r="2" fill="#01d2fc"/>',
    '<g class="xmasStar">',
    '<path d="M 206 38 L 209 49 L 220 52 L 209 55 L 206 66 L 203 55 L 192 52 L 203 49 Z" fill="#ffd479"/>',
    '<circle cx="206" cy="52" r="2.6" fill="#ffffff"/>',
    '</g>'
  ].join('')
  const mark = doc.createElement('img')
  mark.className = 'mark'
  mark.alt = ''
  mark.src = BOOT_COVER_MARK_URL
  mark.width = 480
  mark.height = 276
  const progressTrack = doc.createElement('div')
  progressTrack.className = 'progressTrack'
  const progressComet = doc.createElement('div')
  progressComet.className = 'progressComet'
  progressTrack.append(progressComet)
  markFrame.append(aura, mark, hud, progressTrack)
  const copy = doc.createElement('div')
  copy.className = 'startupCopy'
  const title = doc.createElement('h1')
  const status = doc.createElement('p')
  const relabel = (): void => {
    const active = desktopLocale(doc.documentElement?.lang) ?? locale
    const stalled = cover.hasAttribute('data-stalled')
    title.textContent = updateText(active, stalled ? 'stalled' : 'starting', { app: options.productName ?? 'RendCore Harness' })
    status.textContent = updateText(active, stalled ? 'stillLoading' : 'firstLaunch')
  }
  relabel()
  copy.append(title, status)
  panel.append(markFrame, copy)
  shadow.append(style, panel)

  let failureHeld = false
  let disposed = false
  let released = false
  let stallTimer: number | undefined
  let documentObserver: MutationObserver | undefined
  let rootObserver: MutationObserver | undefined
  let observedRoot: Node | undefined
  const unsubscribePageHide = subscribePageHide(() => dispose())

  // Paint as soon as <html> exists. Waiting for <body> is the blank frame
  // between splash and this cover. Do not synthesize a <body>: the parser owns
  // it, and a stand-in leaves the theme probe looking at the wrong element.
  // The parser can still discard nodes inserted before it finishes the tree.
  const attach = (): void => {
    if (disposed || released) return
    const root = doc.documentElement
    if (!root) return
    if (observedRoot !== root) {
      rootObserver?.disconnect()
      rootObserver = new MutationObserver(() => { relabel(); attach() })
      rootObserver.observe(root, { childList: true, attributes: true, attributeFilter: ['lang'] })
      observedRoot = root
    }
    if (cover.isConnected && pageStyle.isConnected) return
    if (!pageStyle.isConnected) root.append(pageStyle)
    if (!cover.isConnected) root.append(cover)
  }

  const watchDocument = (): void => {
    if (documentObserver) return
    documentObserver = new MutationObserver(() => attach())
    documentObserver.observe(doc, { childList: true })
  }

  const stopWatching = (): void => {
    rootObserver?.disconnect()
    rootObserver = undefined
    documentObserver?.disconnect()
    documentObserver = undefined
    observedRoot = undefined
  }

  const revealStall = (): void => {
    stallTimer = undefined
    if (disposed) return
    cover.setAttribute('data-stalled', '')
    relabel()
  }

  const stopStallTimer = (): void => {
    if (stallTimer === undefined) return
    cancel(stallTimer)
    stallTimer = undefined
  }

  stallTimer = schedule(revealStall, stallMs)
  watchDocument()
  attach()

  const detach = (): void => {
    released = true
    stopStallTimer()
    stopWatching()
    pageStyle.remove()
    cover.remove()
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    detach()
    unsubscribePageHide()
    covers.delete(doc)
  }
  const controller: BootCover = {
    holdForFailure() {
      if (disposed) return
      failureHeld = true
      released = false
      if (stallTimer === undefined) stallTimer = schedule(revealStall, stallMs)
      watchDocument()
      attach()
    },
    releaseWhenReady() {
      if (disposed || failureHeld) return
      detach()
    },
    dispose
  }
  covers.set(doc, controller)
  return controller
}
