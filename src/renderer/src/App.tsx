import { ArrowDownToLine, PanelLeftClose, PanelLeftOpen, RefreshCw } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ChatView, NewChat } from './components/Chat'
import wordmark from './assets/joltarise-wordmark-volt.svg'
import { ContextMenu } from './components/ContextMenu'
import { ViewerHost } from './components/ImageViewer'
import { PicPeekHost } from './components/PicPeek'
import { LivePanel } from './components/LivePanel'
import { WhatsNewHost } from './components/WhatsNew'
import { ShortcutsHost } from './components/Shortcuts'
import { Welcome } from './components/Welcome'
import { PowerBar } from './components/PowerBar'
import { askUpdate, UpdateBar, UpdateDialogHost, waitText } from './components/UpdateDialog'
import { draftTextKey, pruneDrafts } from './drafts'
import { ScreenBar } from './components/ScreenBar'
import { Sidebar } from './components/Sidebar'
import { InboxDot, SeenOnTouch } from './components/InboxBadge'
import { api, liveRows, useStore } from './store'
import { liveGroups, liveShown } from '@shared/live'
import { kidsOpen } from './components/KidsToggle'
import { batchDeltas } from './event-batch'
import { liveKey } from './live-keys'
import { setupOutbox } from './outbox'
import { lowPower, onOsMotionChange, reduceMotion, setLowPowerMode } from './lowpower'
import { applyTheme, setClear } from './theme'
import { getLang, isRtl, tr } from '@shared/i18n'
import { PageBoundary, PageLoading } from './components/PageBoundary'
import { useShallow } from 'zustand/shallow'

// secondary pages load when first opened: the chat is on screen sooner
const AccountsPage = lazy(() => import('./pages/Accounts').then((m) => ({ default: m.AccountsPage })))
const ImportPage = lazy(() => import('./pages/Import').then((m) => ({ default: m.ImportPage })))
const LocalPage = lazy(() => import('./pages/Local').then((m) => ({ default: m.LocalPage })))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
const SystemPage = lazy(() => import('./pages/System').then((m) => ({ default: m.SystemPage })))
const UsagePage = lazy(() => import('./pages/Usage').then((m) => ({ default: m.UsagePage })))
const InboxPage = lazy(() => import('./pages/Inbox').then((m) => ({ default: m.InboxPage })))
const LibraryPage = lazy(() => import('./pages/Library').then((m) => ({ default: m.LibraryPage })))
const SkillsPage = lazy(() => import('./pages/Skills').then((m) => ({ default: m.SkillsPage })))
// the mascot (and three.js with it) is not needed for the first frame: it starts once the window is idle
const Mascot = lazy(() => import('./mascot/Mascot').then((m) => ({ default: m.Mascot })))
const PcScreen = lazy(() => import('./components/PcScreen').then((m) => ({ default: m.PcScreen })))
const SchedulesPage = lazy(() => import('./pages/Schedules').then((m) => ({ default: m.SchedulesPage })))

/** The Joltarise bolt, drawn from the brand symbol's polygon. */
export function Bolt({ size = 16 }: { size?: number }) {
  return (
    <svg className="bolt" width={(size * 205) / 740} height={size} viewBox="0 0 205 740" aria-hidden>
      <polygon points="52,0 170,0 118,300 205,284 56,740 84,408 0,426" />
    </svg>
  )
}

/** the chat on screen, for the window that opens after an update */
const OPEN_CHAT = 'jolty:open-chat'

/** "Restart to update" in the title bar once a new version is downloaded, like the Claude app. */
function UpdatePill() {
  const update = useStore((s) => s.update)
  // "when it is done" was chosen: the button says so and opens the list of what still works
  if (update?.waiting)
    return (
      <button className="update-pill waits" onClick={() => askUpdate()} aria-label={tr("Se actualizează când termină")} title={`${waitText(update.waiting)}. ${tr("Apasă ca să vezi ce așteaptă, să renunți sau să repornești acum.")}`}>
        <RefreshCw size={12} /> <span className="update-pill-text">{tr("Se actualizează când termină")}</span>
      </button>
    )
  if (update?.state === 'downloading')
    return (
      <span className="update-pill quiet" title={tr("Descarc Jolty {v0} în fundal", { v0: update.version || '' })}>
        <ArrowDownToLine size={12} /> <span className="update-pill-text">{tr("Actualizare")}</span> {update.percent ?? 0}%
      </span>
    )
  if (update?.state === 'available')
    return (
      <button className="update-pill" onClick={() => askUpdate()} title={tr("Descarcă Jolty {version}, îl instalează și îl pornește din nou. Conversațiile rămân.", { version: update.version || '' })}>
        <ArrowDownToLine size={12} /> <span className="update-pill-text">{tr("Jolty {version} e disponibil · Actualizează", { version: update.version || '' })}</span>
      </button>
    )
  if (update?.state !== 'ready') return null
  // on the phone an all-users install cannot be updated (Windows asks on the PC); the strip by the composer says so
  if (update.machineWide && document.documentElement.classList.contains('remote')) return null
  return (
    <button
      className="update-pill"
      onClick={() => askUpdate()}
      aria-label={tr("Jolty {version} e gata · Repornește", { version: update.version })}
      title={tr("Închide Jolty, instalează noua versiune și îl pornește din nou. Conversațiile rămân.")}
    >
      <RefreshCw size={12} /> <span className="update-pill-text">{tr("Jolty {version} e gata · Repornește", { version: update.version })}</span>
    </button>
  )
}

/** Dark title bar: brand, sidebar toggle, and room for the native Windows caption buttons. */
function TitleBar() {
  const { sidebarOpen, setSidebarOpen } = useStore(useShallow(({ sidebarOpen, setSidebarOpen }) => ({ sidebarOpen, setSidebarOpen })))
  return (
    <header className="titlebar">
      <button className="titlebar-btn" onClick={() => setSidebarOpen(!sidebarOpen)} title={sidebarOpen ? tr("Ascunde bara laterală (Ctrl+B)") : tr("Arată bara laterală (Ctrl+B)")} aria-label={sidebarOpen ? tr("Ascunde bara laterală") : tr("Arată bara laterală")}>
        {sidebarOpen ? <PanelLeftClose size={15} strokeWidth={1.6} /> : <PanelLeftOpen size={15} strokeWidth={1.6} />}
        {!sidebarOpen && <InboxDot />}
      </button>
      <div className="titlebar-brand">
        <Bolt size={17} />
        <span className="brand-name">
         JOLT<b>Y</b>
        </span>
        <span className="titlebar-by">by</span>
        <img className="titlebar-wordmark" src={wordmark} alt="Joltarise" draggable={false} />
      </div>
      <div className="titlebar-spacer" />
      <UpdatePill />
    </header>
  )
}

export function App() {
  const [idle, setIdle] = useState(false)
  const newUser = useStore((s) => s.profilesLoaded && s.profiles.length === 0)
  const { page, sessions, activeId, toasts, sidebarOpen, liveOpen, setLiveOpen, loadProfiles, loadSessions, loadUsage, onEvent } = useStore(useShallow(({ page, sessions, activeId, toasts, sidebarOpen, liveOpen, setLiveOpen, loadProfiles, loadSessions, loadUsage, onEvent }) => ({ page, sessions, activeId, toasts, sidebarOpen, liveOpen, setLiveOpen, loadProfiles, loadSessions, loadUsage, onEvent })))

  // the mascot (three.js, a model, shaders) is the heaviest thing at launch: it waits until the lists are in and the window has had a moment
  const loaded = useStore((s) => s.profilesLoaded)
  useEffect(() => {
    // no three.js model on a phone: it is the heaviest download and the character has no room there
    if (!loaded || document.documentElement.classList.contains('remote')) return
    const ric = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 300))
    let id = 0
    const t = window.setTimeout(() => (id = ric(() => setIdle(true), { timeout: 3000 })), 1200)
    return () => {
      clearTimeout(t)
      if (id) window.cancelIdleCallback ? window.cancelIdleCallback(id) : clearTimeout(id)
    }
  }, [loaded])

  // Below 1180 px (with the sidebar shown) the live panel is a drawer over the chat. Making the window
  // that narrow closes it, so it never lands on top of the conversation; widening it again brings it back.
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1180px)')
    let closedBySize = false
    const onChange = (): void => {
      const s = useStore.getState()
      if (narrow.matches && s.sidebarOpen && s.liveOpen) {
        closedBySize = true
        s.setLiveOpen(false)
      } else if (!narrow.matches && closedBySize) {
        closedBySize = false
        s.setLiveOpen(true)
      }
    }
    narrow.addEventListener('change', onChange)
    return () => narrow.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    void loadProfiles()
    void loadSessions().then(async () => {
      pruneDrafts(new Set(useStore.getState().sessions.map((s) => draftTextKey(s.id))))
      if (document.documentElement.classList.contains('remote')) return
      // Jolty opened itself again after an update: on the chat that was open, like it never left
      const was = localStorage.getItem(OPEN_CHAT)
      const again = await api.updates.resumed().catch(() => false)
      const s = useStore.getState()
      if (again && was && !s.activeId && s.page === 'chat' && s.sessions.some((x) => x.id === was)) void s.openSession(was)
      useStore.subscribe((now, before) => now.activeId !== before.activeId && (now.activeId ? localStorage.setItem(OPEN_CHAT, now.activeId) : localStorage.removeItem(OPEN_CHAT)))
    })
    void useStore.getState().loadOutcomes()
    setupOutbox()
    const off = api.sessions.onEvent(batchDeltas(onEvent, () => (lowPower() ? 120 : 40)))
    // after a reload (Ctrl+R) the turns still run: without this every one of them shows as idle until it ends
    if (!document.documentElement.classList.contains('remote'))
      void api.sessions.replay().then((events) => {
        events.forEach(onEvent)
        // their subagents and consultations show in Live only once their messages are read
        for (const e of events) if (e.type === 'status') void useStore.getState().readSession(e.sessionId).catch(() => undefined)
      }, () => undefined)
    // limits and 24 h spend for the sidebar meter; events keep them live afterwards
    void loadUsage()
    const applySettings = (): void =>
      void api.app.settings().then((s) => {
        // another language, chosen outside this page: every text is rebuilt in it
        if (s.language && s.language !== getLang() && !document.documentElement.classList.contains('remote')) return location.reload()
        // a phone keeps its own choice (remote/motion.ts), the PC's does not reach it
        if (!document.documentElement.classList.contains('remote')) document.documentElement.classList.toggle('reduce-motion', reduceMotion(s.reduceMotion))
        setLowPowerMode(s.lowPower)
        applyTheme(s.theme, s.glassClear)
        // without Windows' transparency effects the window stays solid, so the page must not thin out either
        void api.app.glassSupport().then((support) => support !== 'ok' && setClear(0))
      })
    applySettings()
    // a preference changed on the PC or on a phone: the look follows at once
    window.addEventListener('jolty:settings', applySettings)
    const offOsMotion = onOsMotionChange(applySettings)
    document.documentElement.lang = getLang()
    document.documentElement.dir = isRtl() ? 'rtl' : 'ltr'
    // a file cut short by a crash or a full disk: say what happened instead of starting quietly with an empty list
    void api.app
      .damagedFiles()
      .then((list) => {
        if (!list.length) return
        const names = list.map((f) => f.name).join(', ')
        const lost = list.some((f) => !f.restored)
        const text = lost
          ? tr("Un fișier Jolty era deteriorat ({names}) și nu avea o copie bună. L-am pus deoparte în datele Jolty, nu l-am șters.", { names })
          : tr("Un fișier Jolty era deteriorat ({names}). Am pus înapoi ultima lui copie bună.", { names })
        useStore.getState().toast(text, lost, {
          label: tr("Deschide datele Jolty"),
          run: () => void api.app.settings().then((s) => (s.dataDir ? api.app.openPath(s.dataDir) : undefined))
        })
      })
      .catch(() => undefined)
    void api.app.diskProblem().then((p) => p && onEvent({ type: 'diskProblem', full: p.full })).catch(() => undefined)
    void api.updates.status().then((status) => onEvent({ type: 'update', status }))
    void api.power.state().then((p) => onEvent({ type: 'power', ...p }))
    return () => {
      off()
      offOsMotion()
      window.removeEventListener('jolty:settings', applySettings)
    }
  }, [loadProfiles, loadSessions, loadUsage, onEvent])

  // Ctrl+N new conversation, Ctrl+K search conversations, Ctrl+B sidebar, Ctrl+L live panel, Ctrl+J next conversation that needs you, Ctrl+D hide the finished open one from Live
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      // Alt+1..9: the Nth conversation of the Live list
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const row = liveShown(liveGroups(liveRows(s), s.sessions), kidsOpen)[Number(e.key) - 1]
        if (row) {
          e.preventDefault()
          void s.openSession(row.id)
        }
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'n') void s.openSession(undefined)
      else if (k === 'k') {
        if (!s.sidebarOpen) s.setSidebarOpen(true)
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.search input')?.focus())
      } else if (k === 'b') s.setSidebarOpen(!s.sidebarOpen)
      else if (k === 'l') s.setLiveOpen(!s.liveOpen)
      else if ((k === 'j' || k === 'd') && liveKey(e)) e.preventDefault()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const session = sessions.find((s) => s.id === activeId)
  const isChat = page === 'chat'
  return (
    <div className={`app ${sidebarOpen ? '' : 'no-sidebar'}`}>
      <TitleBar />
      <Sidebar />
      <main className="main">
        {/* moving to another page or chat clears an error shown here; the tree itself is the same as without the boundary */}
        <PageBoundary resetKey={isChat ? `chat:${session?.id ?? ''}` : page}>
          {isChat && (session ? <ChatView key={session.id} session={session} /> : newUser ? <Welcome /> : <NewChat />)}
          {isChat && session && <SeenOnTouch id={session.id} />}
          <Suspense fallback={<PageLoading />}>
            {page === 'inbox' && <InboxPage />}
            {page === 'import' && <ImportPage />}
            {page === 'accounts' && <AccountsPage />}
            {page === 'local' && <LocalPage />}
            {page === 'usage' && <UsagePage />}
            {page === 'schedules' && <SchedulesPage />}
            {page === 'library' && <LibraryPage />}
            {page === 'skills' && <SkillsPage />}
            {page === 'system' && <SystemPage />}
            {page === 'settings' && <SettingsPage />}
          </Suspense>
        </PageBoundary>
      </main>
      {isChat ? (
        <PageBoundary compact resetKey={session?.id ?? ''}>
          <LivePanel session={session} />
        </PageBoundary>
      ) : (
        <div />
      )}
      {/* shown only while the live panel is a drawer (CSS): dims the chat, a click closes the drawer */}
      {isChat && <div className="live-scrim" data-state={liveOpen ? 'open' : 'closed'} onClick={() => setLiveOpen(false)} aria-hidden />}
      <ContextMenu />
      <ViewerHost />
      <PicPeekHost />
      <PowerBar />
      <UpdateBar />
      <UpdateDialogHost />
      <ScreenBar />
      {document.documentElement.classList.contains('remote') && (
        <Suspense fallback={null}>
          <PcScreen />
        </Suspense>
      )}
      {idle && (
        <Suspense fallback={null}>
          <Mascot />
        </Suspense>
      )}
      <WhatsNewHost />
      <ShortcutsHost />
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.error ? 'error' : ''}`} data-state={t.closing ? 'closed' : 'open'}>
            {t.text}
            {t.action && (
              <button
                className="toast-action"
                onClick={() => {
                  t.action!.run()
                  useStore.getState().dismissToast(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
