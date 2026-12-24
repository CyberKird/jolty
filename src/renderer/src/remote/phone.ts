import { tr } from '@shared/i18n'
import { api, useStore } from '../store'
import { forgetWhole, markWhole } from '../transcript-keep'
import { play, soundsOn, unlockAudio } from '../mascot/sfx'
import { setupGestures } from './gestures'
import { setupPullRefresh } from './pull'
import { setupLongPress } from './longpress'
import { fitViewport } from './viewport'
import { isIos, standalone } from './device'
import { setupOpenChat } from './open-chat'
import { syncPush } from './push'

/** less height than this above the keyboard: the title bar and the chat's header leave (phone.css) */
const KB_SHORT = 400

/** Behaviour only a phone needs: the sidebar is a drawer, closed at the start and after a conversation or page is chosen. */
export function setupPhone(): void {
  const narrow = window.matchMedia('(max-width: 760px), (max-height: 520px) and (orientation: landscape)')
  if (narrow.matches) useStore.setState({ sidebarOpen: false, liveOpen: false })
  let last = ''
  useStore.subscribe((s) => {
    const now = `${s.activeId}|${s.page}`
    if (now !== last && narrow.matches && s.sidebarOpen) useStore.setState({ sidebarOpen: false })
    last = now
  })
  // a tap on the dimmed chat beside the open drawer (drawn by .app::after) closes it
  document.addEventListener('click', (e) => {
    if (narrow.matches && e.target instanceof HTMLElement && e.target.classList.contains('app') && useStore.getState().sidebarOpen) useStore.setState({ sidebarOpen: false })
  })
  // the conversation or page already open changes nothing above, but a tap on it asks to see it all the same
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || !narrow.matches || !(e.target instanceof Element)) return
    const row = e.target.closest('.nav-item.active, .session-item.active, .live-item.active')
    const inner = e.target.closest('button, input')
    if (row && (!inner || inner === row)) useStore.setState({ sidebarOpen: false })
  })
  // the visible height: on iOS the keyboard covers the page instead of shrinking it, so the composer would hide under it
  const vv = window.visualViewport
  if (vv) {
    // the tallest the page has been with no field being typed in: below that by a keyboard's height, the keyboard is up
    let full = vv.height
    let frame = 0
    const typing = (): boolean => {
      const a = document.activeElement
      return a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement || (a instanceof HTMLElement && a.isContentEditable)
    }
    const iphoneApp = /iPhone/.test(navigator.userAgent) && ((navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches)
    // the top safe area in px: more than 0 when the page runs under the status bar (CSS alone knows it, so an element measures it)
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none'
    document.body.append(probe)
    const apply = (): void => {
      frame = 0
      const root = document.documentElement
      const writing = typing()
      if (!writing) full = Math.max(full, vv.height)
      const fit = fitViewport({ typing: writing, vvHeight: vv.height, vvTop: vv.offsetTop, vvPageTop: vv.pageTop, full, iphoneApp, underBar: iphoneApp && probe.offsetHeight > 0, screenW: screen.width, screenH: screen.height, landscape: window.matchMedia('(orientation: landscape)').matches })
      const messages = document.querySelector<HTMLElement>('.messages')
      // at the bottom of the conversation the newest message stays in view when the keyboard comes up
      const atEnd = !!messages && messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90
      const was = root.classList.contains('kb')
      root.classList.toggle('vv', fit.follow)
      if (fit.follow) {
        root.style.setProperty('--vvh', `${fit.height}px`)
        // iOS also scrolls the page up to show the focused field: the page follows the visible area (offsetTop) instead of staying put
        root.style.setProperty('--vvt', `${fit.top}px`)
      } else {
        root.style.removeProperty('--vvh')
        root.style.removeProperty('--vvt')
        // the keyboard went down and left the page scrolled: the fixed page would sit that far up, with a band under it
        if (window.scrollY) window.scrollTo(0, 0)
      }
      if (fit.floor) root.style.setProperty('--fill-h', `${fit.floor}px`)
      else root.style.removeProperty('--fill-h')
      root.classList.toggle('fill', Boolean(fit.floor))
      root.classList.toggle('kb', fit.keyboard)
      // the bars at the top and the message box do not both fit in this
      root.classList.toggle('kb-short', fit.keyboard && vv.height < KB_SHORT && Boolean(document.activeElement?.closest('.composer')))
      if (fit.keyboard !== was && atEnd && messages) requestAnimationFrame(() => (messages.scrollTop = messages.scrollHeight))
    }
    // once per frame: the keyboard's slide fires many events, and the page follows it in step instead of stuttering behind
    const fit = (): void => {
      if (!frame) frame = requestAnimationFrame(apply)
    }
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    // the page itself never scrolls: moved by a drag or by iOS, it is put back
    window.addEventListener('scroll', fit, { passive: true })
    document.addEventListener('focusin', () => {
      fit()
      // iOS scrolls the whole page to the field; the page is fixed, so it is put back
      window.setTimeout(() => window.scrollTo(0, 0), 60)
    })
    document.addEventListener('focusout', () => window.setTimeout(fit, 120))
    // turning the phone changes what "full" is
    window.addEventListener('orientationchange', () => window.setTimeout(() => ((full = vv.height), fit()), 400))
    // so does a window that changes size with no field in use (split screen, a foldable opened or closed): measured again, or the
    // page would take the new, shorter screen for a keyboard
    window.addEventListener('resize', () => {
      if (!typing()) full = vv.height
      fit()
    })
    apply()
  }
  setupGestures()
  setupPullRefresh()
  setupLongPress()
  installHint()
  phoneSounds()
  keepWake()
  setupOpenChat()
  void syncPush()
  window.addEventListener('jolty:resync', resync)
  const line = (): void => useStore.setState({ online: document.documentElement.dataset.link !== 'down' })
  window.addEventListener('jolty:link', line)
  line()
}

/**
 * The phone was away (locked, another app, no signal) and missed events. The PC replays what is running and what waits for a yes
 * right after this; here the lists and the open conversation are read again, and the message box is not touched.
 */
/** The way to wake the PC stays on the phone: when the PC is off nothing can be asked of it. */
function keepWake(): void {
  void api.remote.wakeConfig().then(
    (c) => (c ? localStorage.setItem('jolty-wake', JSON.stringify(c)) : localStorage.removeItem('jolty-wake')),
    () => undefined
  )
}

function resync(): void {
  keepWake()
  void syncPush()
  const s = useStore.getState()
  // what was running or asked is told again by the PC: forget the old picture first, so a turn that ended while away does not stay "running"
  useStore.setState({ status: {}, permissions: {}, compactions: {}, delivery: {} })
  void s.loadProfiles()
  void s.loadSessions()
  void s.loadOutcomes()
  void s.loadUsage()
  const id = s.activeId
  const keep = Object.fromEntries(Object.keys(s.transcripts).filter((k) => k === id).map((k) => [k, s.transcripts[k]]))
  useStore.setState({ transcripts: keep })
  // a dropped conversation can gather new events before it is opened again: without this those few would pass for its whole history
  forgetWhole()
  if (id)
    void api.sessions.history(id).then(
      (items) => {
        markWhole(id)
        useStore.setState((st) => ({ transcripts: { ...st.transcripts, [id]: items } }))
      },
      () => undefined
    )
}

/** The mascot is not on a phone, so its sounds are not either: the same soft ones tell when a turn ends, fails or needs a yes. */
function phoneSounds(): void {
  void api.app.settings().then((s) => soundsOn(s.mascotSounds !== false))
  document.addEventListener('pointerdown', unlockAudio, { once: true })
  const running = new Set<string>()
  api.sessions.onEvent((e) => {
    if (e.type === 'status') {
      const was = running.delete(e.sessionId)
      if (e.status === 'running') running.add(e.sessionId)
      else if (was) play(e.status === 'error' ? 'worry' : 'cheer')
    } else if (e.type === 'permission') play('blip')
  })
}

/**
 * In Safari on an iPhone: how to put Jolty on the home screen. The app there keeps its own storage, so it starts without this page's key:
 * while the hint is up the page carries a ticket for it (main/remote-handover.ts), good once and for ten minutes.
 */
function installHint(): void {
  if (standalone() || !isIos() || localStorage.getItem('jolty-install-hint')) return
  const box = document.createElement('div')
  box.className = 'install-hint'
  const text = document.createElement('span')
  const how = tr("Ca aplicație: apasă Partajează, apoi „Adaugă pe ecranul principal”. Aplicația cere din nou un cod: apasă „Împerechează un telefon” pe PC.")
  text.textContent = how
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  const plain = manifest?.getAttribute('href') ?? '/manifest.webmanifest'
  let timer: ReturnType<typeof setTimeout> | undefined
  let until = 0
  const plainAgain = (): void => {
    until = 0
    manifest?.setAttribute('href', plain)
    text.textContent = how
  }
  const ticket = async (): Promise<void> => {
    clearTimeout(timer)
    if (!box.isConnected || document.hidden || !manifest) return
    try {
      const t = await api.remote.handover()
      if (!box.isConnected) return
      manifest.setAttribute('href', `/manifest.webmanifest?app=${t.ticket}`)
      until = Date.now() + t.minutes * 60_000
      text.textContent = tr("Ca aplicație: apasă Partajează, apoi „Adaugă pe ecranul principal”, și deschide-o în cel mult {n} minute: de obicei se conectează singură. Dacă cere un cod, apasă „Împerechează un telefon” pe PC.", { n: t.minutes })
      // a new one before this one ends, so what the hint says stays true
      timer = setTimeout(() => void ticket(), (t.minutes - 2) * 60_000)
    } catch {
      // not opened through Tailscale, or an older Jolty: the app asks for a code, as the hint says
      plainAgain()
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() > until - 2 * 60_000) void ticket()
  })
  const close = document.createElement('button')
  close.textContent = tr("Închide")
  close.onclick = () => {
    localStorage.setItem('jolty-install-hint', '1')
    clearTimeout(timer)
    box.remove()
    plainAgain()
  }
  box.append(text, close)
  document.body.append(box)
  void ticket()
}
