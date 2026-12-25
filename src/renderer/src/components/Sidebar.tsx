import { BarChart3, CalendarClock, ChevronDown, ChevronRight, Cpu, Download, Images, Inbox, KeyRound, Monitor, Plus, Puzzle, RefreshCw, Search, Settings, ShieldCheck } from 'lucide-react'
import { BugReportButton } from './BugReport'
import { MergeHost } from './MergePanel'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useScreenUi } from '../remote/screen-bus'
import { audioContext } from '../remote/screen-video'
import { api, basename, fmtTokens, fmtUsd, levelColor, liveRows, refreshLimitsSoon, resetIn, timeAgo, useStore, type Page } from '../store'
import { dragShield } from '../dragShield'
import { pathItems, showMenu } from './ContextMenu'
import { MOVE_HINT, useProfileDrag } from '../pages/Accounts'
import { InboxBadge, useInbox } from './InboxBadge'
import { AiLogo, EngineMark } from './EngineMark'
import { useLegacy } from './theme-watch'
import './sidebar.css'
import { LiveList } from './LiveList'
import { SessionRow } from './SessionRow'
import { CHUNK, LazyRows } from './LazyRows'
import { useSubtitlesOn } from './useRowSub'
import { ArchivedSection } from './ArchivedSection'
import { OrganizeMenu } from './OrganizeMenu'
import { reopenClosed } from '../organize'
import { splitSessions } from '@shared/organize'
import { tr, trn } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { needsAttention } from '@shared/skills'
import { needsYou } from '@shared/inbox'
import { useShallow } from 'zustand/shallow'
import { DevBuild } from './DevBuild'
import { dropDraft } from '../drafts'
import { Trans } from './Trans'
import { stillListed } from '@shared/live'
import { useSteady } from '../steady'
import { useSavedFold } from './saved-fold'
import { applySizes, dragSection, resetSizes } from './side-sizes'

function money(n: number, currency = 'USD'): string {
  const v = n.toFixed(2)
  return currency === 'USD' ? `$${v}` : `${v} ${currency}`
}

/** What a handle holds: the size when it is taken, how far it may go, what a move does and what is kept. */
interface Hold {
  from: number
  max: number
  to: (v: number) => void
  save: () => void
}

/**
 * Drag handle for the sidebar's width and for the lines between its sections (side-sizes.ts). The arrow keys do the same, a double click
 * or Home goes back to the default. While dragging the size goes straight to the page, without a React render per move.
 */
function Resizer({ axis, label, min, hold, reset, down }: { axis: 'x' | 'y'; label: string; min: number; hold: () => Hold; reset: () => void; /** the handle is under its section: down makes it taller */ down?: boolean }) {
  const side = down ? 1 : -1
  const start = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const h = hold()
    const x0 = e.clientX
    const y0 = e.clientY
    const flip = document.documentElement.dir === 'rtl' ? -1 : 1
    // a click that moved nothing chooses nothing
    let moved = false
    const root = document.documentElement
    root.classList.add('resizing')
    const unshield = dragShield(axis === 'x' ? 'col-resize' : 'row-resize')
    const move = (ev: PointerEvent): void => {
      // the width grows toward the chat
      const d = axis === 'x' ? (ev.clientX - x0) * flip : (ev.clientY - y0) * side
      if (!moved && Math.abs(d) < 2) return
      moved = true
      h.to(Math.round(Math.max(min, Math.min(h.max, h.from + d))))
    }
    const up = (): void => {
      root.classList.remove('resizing')
      unshield()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (moved) h.save()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  const onKey = (e: React.KeyboardEvent): void => {
    const [more, less] = axis === 'y' ? (down ? ['ArrowDown', 'ArrowUp'] : ['ArrowUp', 'ArrowDown']) : document.documentElement.dir === 'rtl' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft']
    if (![more, less, 'Home'].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Home') return reset()
    const h = hold()
    h.to(Math.round(Math.max(min, Math.min(h.max, h.from + (e.key === more ? 16 : -16)))))
    h.save()
  }
  return <div className={`resizer resizer-${axis}`} role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-label={label} tabIndex={0} title={tr("Trage sau folosește săgețile ca să schimbi mărimea; dublu clic sau Home revine la mărimea inițială")} onPointerDown={start} onKeyDown={onKey} onDoubleClick={reset} />
}

const WIDTH = 'jolty.sideWidth'
/** The width while it is dragged goes to the columns themselves: a variable on a high element makes the browser restyle everything under it
 *  on every move; it is set once, on release. */
function previewWidth(v: number | null): void {
  const app = document.querySelector<HTMLElement>('.app')
  const bar = document.querySelector<HTMLElement>('.sidebar')
  const live = document.querySelector<HTMLElement>('.live')
  if (!app || !bar) return
  app.style.gridTemplateColumns = v == null ? '' : `${v}px minmax(0, 1fr) auto`
  bar.style.width = v == null ? '' : `${v}px`
  // keeps the Live panel's cap (transitions.css) in step with the column
  if (live && window.innerWidth > 1180) live.style.maxWidth = v == null ? '' : `max(300px, calc(100vw - ${v}px - 480px))`
}
const setWidth = (v: number | undefined): void => {
  const app = document.querySelector<HTMLElement>('.app')
  if (v) app?.style.setProperty('--side-w', `${v}px`)
  else app?.style.removeProperty('--side-w')
}
function holdWidth(): Hold {
  const from = document.querySelector('.sidebar')?.getBoundingClientRect().width || 248
  let v = from
  return {
    from,
    max: Math.min(440, window.innerWidth * 0.3),
    to: (n) => previewWidth((v = n)),
    save: () => {
      setWidth(v)
      previewWidth(null)
      try { localStorage.setItem(WIDTH, String(v)) } catch { /* remembering the size is a convenience only */ }
    }
  }
}
function resetWidth(): void {
  setWidth(undefined)
  try { localStorage.removeItem(WIDTH) } catch { /* see above */ }
}

/** Gemini reports no limits and no real token counts: the row shows only what was recorded locally (a rough estimate per turn). */
function geminiFigures(x?: { tokens: number; turns: number }): string {
  const n = x?.turns || 0
  return `${n} ${n === 1 ? tr("mesaj") : tr("mesaje")}${x?.tokens ? ` · ~${fmtTokens(x.tokens)}` : ''}`
}

function isMiMoProfile(p: { auth: string; baseUrl?: string }): boolean {
  return p.auth === 'endpoint' && /^https:\/\/(?:api|token-plan-cn)\.xiaomimimo\.com(?:[:/]|$)/i.test(p.baseUrl || '')
}

/** A number that runs to its new value instead of jumping (a new reading of the usage); still with low power or reduced motion. */
function Rolling({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = from.current
    const root = document.documentElement.classList
    if (start === value || root.contains('low-power') || root.contains('reduce-motion')) {
      from.current = value
      setShown(value)
      return
    }
    const t0 = performance.now()
    let raf = 0
    const step = (now: number): void => {
      const q = Math.min(1, (now - t0) / 700)
      const v = Math.round(start + (value - start) * (1 - Math.pow(1 - q, 3)))
      from.current = v
      setShown(v)
      if (q < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{shown}</>
}

/** Always-visible meter: each account's 5 h / 7 d limits and its last 24 h, updated as turns finish. */
function UsageMeter() {
  const { profiles, limits, spend, spend7d, balances, status, sessions, setPage, loadUsage, loadSessions, toast } = useStore(useShallow((st) => ({ profiles: st.profiles, limits: st.limits, spend: st.spend, spend7d: st.spend7d, balances: st.balances, status: st.status, sessions: st.sessions, setPage: st.setPage, loadUsage: st.loadUsage, loadSessions: st.loadSessions, toast: st.toast })))
  const running = Object.values(status).some((s) => s === 'running')
  const [refreshing, setRefreshing] = useState(false)
  // the accounts whose chats are working right now: their usage moves, so they are read more often
  const busyProfiles = useMemo(() => [...new Set(sessions.filter((x) => status[x.id] === 'running').map((x) => x.profileId))].sort().join(','), [sessions, status])
  const wasBusy = useRef('')
  useEffect(() => {
    // a chat that just finished changed its account's usage: read it now instead of at the next tick
    const ended = wasBusy.current.split(',').filter((id) => id && !busyProfiles.split(',').includes(id))
    wasBusy.current = busyProfiles
    for (const id of ended) {
      const p = profiles.find((x) => x.id === id)
      if (p) void refreshLimitsSoon(p, false, 15e3)
    }
  }, [busyProfiles, profiles])
  useEffect(() => {
    const busy = new Set(busyProfiles.split(',').filter(Boolean))
    const probe = (): void => {
      if (!document.hidden) for (const p of profiles) void refreshLimitsSoon(p, false, busy.has(p.id) ? 25e3 : 60e3)
    }
    probe()
    // live without the refresh button: every 30 s for an account that is working, every minute otherwise, and at once when the window
    // comes back (refreshLimitsSoon throttles per account)
    const timer = setInterval(probe, busy.size ? 30e3 : 65e3)
    document.addEventListener('visibilitychange', probe)
    window.addEventListener('focus', probe)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', probe)
      window.removeEventListener('focus', probe)
    }
  }, [profiles, busyProfiles])
  // a profile with empty windows but a note (rate-limited probe) stays visible so the row does not vanish
  // OpenCode publishes no limits, so its row stays like Gemini's; Hermes is listed as soon as one of its chats works
  const working = new Set(sessions.filter((x) => status[x.id] === 'running').map((x) => x.profileId))
  const rows = profiles.filter((p) => isMiMoProfile(p) || p.engine === 'gemini' || p.engine === 'opencode' || limits[p.id]?.windows.length || limits[p.id]?.note || spend[p.id]?.tokens || balances[p.id] || working.has(p.id))
  const dragProps = useProfileDrag(rows.map((p) => p.id))
  const legacy = useLegacy()
  const [opened, setOpened] = useState<string>()
  const [folded, setFolded] = useSavedFold('jolty.meterFolded')
  // folded, the line says what runs out first
  const lefts = rows.flatMap((p) => limits[p.id]?.windows.map((w) => ({ name: p.name, left: Math.max(0, Math.round(100 - w.usedPercent)) })) ?? [])
  const least = lefts.length ? lefts.reduce((a, b) => (b.left < a.left ? b : a)) : undefined
  return (
    <>
      {!folded && <Resizer axis="y" label={tr("Înălțimea consumului live")} min={90} hold={() => dragSection('meter')} reset={resetSizes} />}
    <section className={`meter ${folded ? 'folded' : ''}`} aria-label={tr("Consum live")}>
      <div className="meter-head">
        <span className={`dot ${running ? 'running' : ''}`} style={{ background: running ? 'var(--volt)' : 'var(--grey-2)' }} />
        <button type="button" className="section-fold" aria-expanded={!folded} title={tr("Arată sau ascunde consumul pe conturi")} onClick={() => setFolded(!folded)}>
          <span className="label">{tr("Consum live")}</span>
          <ChevronRight size={12} className="section-chev" aria-hidden />
          {folded && least && <span className="meter-least ellipsis" title={least.name}>{`${tr("{pct}% rămas", { pct: least.left })} · ${least.name}`}</span>}
        </button>
        <button
          className={`meter-refresh ${refreshing ? 'spinning' : ''}`}
          title={`${tr("Importă sesiuni")} · ${tr("Consum live")}`}
          aria-busy={refreshing}
          disabled={refreshing}
          onClick={() => {
            setRefreshing(true)
            // Recheck usage and discover new local conversations, then refresh account limits.
            void (async () => {
              const summary = await Promise.allSettled([loadUsage(), api.sessions.importAll(), new Promise((r) => setTimeout(r, 700))])
              if (summary[0].status === 'rejected') toast(String(summary[0].reason), true)
              if (summary[1].status === 'fulfilled') {
                await loadSessions().catch((err) => toast(String(err), true))
                if (summary[1].value.failed.length) toast(tr("Nu am putut citi: {join} (verifică login-ul în Conturi și chei)", { join: summary[1].value.failed.join(', ') }), true)
              } else toast(String(summary[1].reason), true)
              await Promise.allSettled(profiles.map((p) => refreshLimitsSoon(p, true)))
              setRefreshing(false)
            })()
          }}
        >
          <RefreshCw size={12} />
        </button>
      </div>
      {!folded && <div className="meter-list">
        {rows.length === 0 && <div className="faint small meter-empty">{tr("Nimic folosit în ultimele 24 h.")}</div>}
        {rows.map((p) => {
          const s = spend[p.id]
          const isMiMo = isMiMoProfile(p)
          const isGemini = p.engine === 'gemini'
          const isOpencode = p.engine === 'opencode'
          const balance = balances[p.id]
          // the limit that runs out first says how much is left
          const tight = limits[p.id]?.windows.length ? limits[p.id]!.windows.reduce((a, w) => (w.usedPercent > a.usedPercent ? w : a)) : undefined
          const left = tight ? Math.max(0, Math.round(100 - tight.usedPercent)) : 0
          return (
            <div key={p.id} className={`meter-account ${opened === p.id ? 'open' : ''}`}>
            <button className="meter-row" aria-expanded={opened === p.id} onClick={() => setOpened(opened === p.id ? undefined : p.id)} title={`${tight ? tr("{label}: {pct}% folosit, {reset}", { label: tr(tight.label), pct: Math.round(tight.usedPercent), reset: resetIn(tight.resetsAt) }) : p.name}\n${tr("Clic pentru detalii")}\n${MOVE_HINT}`} {...dragProps(p.id)}>
              {legacy ? <span className={`dot ${working.has(p.id) ? 'running' : ''}`} style={{ width: 6, height: 6, background: p.color }} /> : <AiLogo engine={p.engine} profile={p} size={13} tint />}
              <span className="ellipsis meter-who">{p.name}</span>
              {tight ? (
                <>
                  <span className="track">
                    <span className="fill" style={{ width: `${left}%`, background: tight.usedPercent >= 70 ? levelColor(tight.usedPercent) : undefined }} />
                  </span>
                  <span className="meter-left">
                    <Trans text={tr("{pct}% rămas")} values={{ pct: <Rolling value={left} /> }} />
                  </span>
                </>
              ) : (
                <span className="meter-left">{balance?.amount !== undefined ? money(balance.amount, balance.currency) : isGemini ? `${s?.turns || 0} ${(s?.turns || 0) === 1 ? tr("mesaj") : tr("mesaje")}` : s?.tokens ? fmtTokens(s.tokens) : working.has(p.id) ? tr("lucrează") : '0'}</span>
              )}
            </button>
            {opened === p.id && (
            <div className="meter-more">
            {!isMiMo && !isGemini && !isOpencode && s?.tokens ? (
              <span className="meter-balance" title={tr("Ultimele 24 de ore")}>
                <span className="meter-limit-label">24h</span>
                <b>
                  {fmtTokens(s.tokens)}
                  {s.costUsd ? ` · ${fmtUsd(s.costUsd)}` : ''}
                </b>
              </span>
            ) : null}
            {(isMiMo || isOpencode) && (
              <>
                <span className="meter-balance" title={tr("Ultimele 24 de ore")}>
                  <span className="meter-limit-label">24h</span>
                  <b>{fmtTokens(s?.tokens || 0)}</b>
                </span>
                <span className="meter-balance" title={tr("Ultimele 7 zile")}>
                  <span className="meter-limit-label">7d</span>
                  <b>{fmtTokens(spend7d[p.id]?.tokens || 0)}</b>
                </span>
              </>
            )}
            {isGemini && (
              <>
                <span className="meter-balance" title={`${tr("Ultimele 24 de ore")}\n${tr("Tokeni estimați: Gemini nu îi raportează.")}`}>
                  <span className="meter-limit-label">24h</span>
                  <b>{geminiFigures(s)}</b>
                </span>
                <span className="meter-balance" title={`${tr("Ultimele 7 zile")}\n${tr("Tokeni estimați: Gemini nu îi raportează.")}`}>
                  <span className="meter-limit-label">7d</span>
                  <b>{geminiFigures(spend7d[p.id])}</b>
                </span>
              </>
            )}
            {balance && (!isMiMo || balance.amount !== undefined) && (
              <span className="meter-balance" title={tr("Actualizat {timeAgo}", { timeAgo: timeAgo(balance.updatedAt) })}>
                {balance.amount !== undefined ? (
                  <>
                    <span className="meter-limit-label">{tr("Rămas")}</span>
                    <b className={balance.amount <= 1 ? 'low' : ''}>{money(balance.amount, balance.currency)}</b>
                  </>
                ) : null}
                {balance.note && <span className="faint">{balance.note}</span>}
              </span>
            )}
            {limits[p.id]?.windows.map((w) => (
              <span className="meter-limit" key={w.label} title={tr("{label}: {pct}% folosit, {reset}", { label: tr(w.label), pct: Math.round(w.usedPercent), reset: resetIn(w.resetsAt) })}>
                <span className="meter-limit-label">{tr(w.label)}</span>
                <span className="track">
                  <span className="fill" style={{ width: `${Math.min(100, w.usedPercent)}%`, background: levelColor(w.usedPercent) }} />
                </span>
                <span className="meter-pct">
                  <Rolling value={Math.round(w.usedPercent)} />%
                </span>
              </span>
            ))}
            {!limits[p.id]?.windows.length && limits[p.id]?.note && <span className="faint small">{limits[p.id]!.note}</span>}
            {isGemini && !limits[p.id]?.windows.length && !limits[p.id]?.note && <span className="faint small">{tr("Google nu publică limitele Gemini.")}</span>}
              <button type="button" className="meter-page" onClick={() => setPage('usage')}>
                {tr("Deschide Consum")}
              </button>
            </div>
            )}
            </div>
          )
        })}
      </div>}
    </section>
    </>
  )
}

/** The connected backup account under live usage, like the account in the Claude and Codex apps; opens Settings on the Account tab. */
function AccountChip() {
  const backups = useStore((s) => s.backups)
  const setBackups = useStore((s) => s.setBackups)
  const setPage = useStore((s) => s.setPage)
  useEffect(() => {
    // a picture that was missing is looked up once, then the list is read again
    void api.backup.list().then(setBackups).then(() => api.backup.pictures()).then(async (added) => { if (added) setBackups(await api.backup.list()) }).catch(() => undefined)
  }, [setBackups])
  if (!backups) return null
  const connected = backups.filter((b) => b.status.connected)
  const first = connected[0]?.status
  const name = first ? first.name || first.label || '' : ''
  return (
    <button
      className="account-chip"
      title={tr("Deschide Cont")}
      onClick={() => {
        try {
          localStorage.setItem('jolty.settingsTab', 'account')
        } catch {
          // the tab is only a convenience
        }
        setPage('settings')
      }}
    >
      {first?.picture ? (
        <img className="account-avatar" src={first.picture} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span className={`account-avatar ${first ? '' : 'off'}`}>{first ? (name[0] || 'J').toUpperCase() : '+'}</span>
      )}
      <span className="account-text">
        <span className="ellipsis">{first ? name : tr("Conectează un cont pentru backup")}</span>
        {first && <span className="faint small ellipsis">{connected.length > 1 ? tr("{provider} și încă {n}", { provider: connected[0].info.name, n: connected.length - 1 }) : connected[0].info.name}</span>}
      </span>
    </button>
  )
}

const NAV: { id: Page; label: string; icon: typeof Plus }[] = [
  { id: 'inbox', label: tr("Te așteaptă"), icon: Inbox },
  { id: 'import', label: tr("Importă sesiuni"), icon: Download },
  { id: 'accounts', label: tr("Conturi și chei"), icon: KeyRound },
  { id: 'local', label: tr("Modele locale"), icon: Cpu },
  { id: 'usage', label: tr("Consum"), icon: BarChart3 },
  { id: 'library', label: tr("Bibliotecă"), icon: Images },
  { id: 'schedules', label: tr("Programate"), icon: CalendarClock },
  { id: 'skills', label: tr("Skilluri"), icon: Puzzle },
  { id: 'system', label: tr("Verificare sistem"), icon: ShieldCheck },
  { id: 'settings', label: tr("Setări"), icon: Settings }
]

const asShown = <T,>(shown: T): T => shown

/** the entries that are always in sight; the others are behind "More" */
const DAILY = new Set<string>(['inbox', 'schedules', 'skills', 'settings'])

/** A list the user reorders by dragging (or Alt+Up/Down), remembered under `storeKey`; ids not seen before go last, in their natural order (`first`: that one goes first). */
function useOrder(storeKey: string, natural: string[], first?: string): [string[], (from: string, to: string) => void] {
  const [saved, setSaved] = useState<string[]>(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(storeKey) || '[]')
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  })
  const rank = new Map(saved.map((id, i) => [id, i]))
  const at = (id: string): number => rank.get(id) ?? (id === first ? -1 : natural.length + saved.length)
  const ordered = [...natural].sort((a, b) => at(a) - at(b))
  const move = (from: string, to: string): void => {
    const list = [...ordered]
    const i = list.indexOf(from)
    const j = list.indexOf(to)
    if (i < 0 || j < 0 || i === j) return
    list.splice(j, 0, list.splice(i, 1)[0])
    // ids hidden by a search keep their old place after the visible ones
    const next = [...list, ...saved.filter((id) => !list.includes(id))]
    setSaved(next)
    try {
      localStorage.setItem(storeKey, JSON.stringify(next))
    } catch {
      // remembering the order is a convenience only
    }
  }
  return [ordered, move]
}

/** how many conversations of one project the list draws at first; the rest is one click away (a list of hundreds made launch crawl) */
const GROUP_CAP = 30
/** conversations the phone's list shows until "show more" */
const PHONE_RECENT = 15
/** the latest conversations, listed again above the project groups */
const LATEST = 8

/** from this many conversations on, only the rows near the visible part of the list are in the page */
const LAZY_FROM = 120

function GroupRows({ list, activeId, searching, lazy, above, onRemove }: { list: SessionMeta[]; activeId?: string; searching: boolean; lazy: boolean; /** rows above this group */ above: number; onRemove: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const subtitles = useSubtitlesOn()
  const capped = !all && !searching && list.length > GROUP_CAP + 5
  // the open conversation is always drawn, even past the cap
  const shown = capped ? [...list.slice(0, GROUP_CAP), ...list.slice(GROUP_CAP).filter((s) => s.id === activeId)] : list
  const hidden = list.length - shown.length
  return (
    <>
      {lazy
        ? Array.from({ length: Math.ceil(shown.length / CHUNK) }, (_, i) => {
            const part = shown.slice(i * CHUNK, (i + 1) * CHUNK)
            // a row is 32 px, 46 with its second line
            const guess = part.reduce((h, s) => h + (subtitles && s.lastSnippet ? 46 : 32), 0)
            return (
              <LazyRows key={i} guess={guess} first={above + i * CHUNK < 40}>
                {() => part.map((s) => <SessionRow key={s.id} s={s} onRemove={onRemove} />)}
              </LazyRows>
            )
          })
        : shown.map((s) => <SessionRow key={s.id} s={s} onRemove={onRemove} />)}
      {capped && hidden > 0 && (
        <button type="button" className="session-more" onClick={() => setAll(true)}>
          {tr("Arată încă {n}", { n: hidden })}
        </button>
      )}
    </>
  )
}

/** A project's name over its conversations: a click folds them. Folded, it says how many there are and whether one works or waits. */
function GroupTitle({ cwd, list, folded, onFold, drag }: { cwd: string; list: SessionMeta[]; folded: boolean; onFold: () => void; drag: ReturnType<ReturnType<typeof useProfileDrag>> }) {
  const live = useStore((st) => (folded ? (list.find((s) => st.permissions[s.id]?.length) ?? list.find((s) => st.status[s.id] === 'running'))?.id : undefined))
  const waits = useStore((st) => Boolean(live && st.permissions[live]?.length))
  const s = live ? list.find((x) => x.id === live) : undefined
  const profile = useStore((st) => st.profiles.find((p) => p.id === s?.profileId))
  return (
    <div
      className={`session-group-title ${folded ? 'folded' : ''}`}
      title={`${cwd}\n${folded ? tr("Clic: arată conversațiile") : tr("Clic: strânge conversațiile")}\n${MOVE_HINT}`}
      role="button"
      aria-expanded={!folded}
      tabIndex={0}
      onClick={onFold}
      onContextMenu={(e) => showMenu(e, pathItems(cwd))}
      {...drag}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onFold()
        } else drag.onKeyDown(e)
      }}
    >
      <span className="ellipsis">{basename(cwd)}</span>
      <ChevronRight size={12} className="group-chev" aria-hidden />
      {folded && s && <EngineMark engine={s.engine} profile={profile} model={s.model} state={waits ? 'waiting' : 'running'} size={12} />}
      {folded && <span className="group-count">{list.length}</span>}
    </div>
  )
}

export function Sidebar() {
  const { page, setPage, sessions, profiles, activeId, openSession, status, loadSessions, toast } = useStore(useShallow(({ page, setPage, sessions, profiles, activeId, openSession, status, loadSessions, toast }) => ({ page, setPage, sessions, profiles, activeId, openSession, status, loadSessions, toast })))
  const compactions = useStore((s) => s.compactions)
  const [q, setQ] = useState('')
  const skillsAttention = useStore((s) => s.skillsAttention)
  const phoneTrouble = useStore((s) => s.phoneTrouble)
  // the badge is there before the Skills page is ever opened; that page keeps it current afterwards
  // not at launch: reading every skill folder keeps the main process busy for a second or more, and the badge can wait
  useEffect(() => {
    const t = window.setTimeout(() => {
      void api.skills
        .list()
        .then((l) => useStore.getState().setSkillsAttention(l.filter((s) => needsAttention(s, useStore.getState().hiddenSkills)).length))
        .catch(() => undefined)
    }, 4000)
    return () => clearTimeout(t)
  }, [])
  // temporary chats are listed too (marked); they live in memory only and are wiped when deleted or when Jolty closes
  // a chat that ends or starts sorts the list again: not while the user is about to click in it (steady.ts)
  const saved = useSteady(sessions, stillListed)
  const { groups, pinned, archived } = useMemo(() => {
    const parts = splitSessions(saved.filter((s) => !q || s.title.toLowerCase().includes(q.toLowerCase()) || s.cwd.toLowerCase().includes(q.toLowerCase())))
    const map = new Map<string, typeof parts.rest>()
    for (const s of parts.rest) {
      const g = map.get(s.cwd)
      if (g) g.push(s)
      else map.set(s.cwd, [s])
    }
    return { groups: [...map.entries()], pinned: parts.pinned, archived: parts.archived }
  }, [saved, q])

  const removeSession = async (id: string): Promise<void> => {
    const temporary = saved.find((s) => s.id === id)?.temporary
    const wasActive = activeId === id
    await api.sessions.remove(id)
    dropDraft(id)
    if (wasActive) await openSession(undefined)
    await loadSessions()
    // a temporary chat leaves nothing behind, so there is nothing to bring back
    toast(tr("Conversația a fost scoasă din Jolty"), false, temporary ? undefined : { label: tr("Anulează"), run: () => reopenClosed(id, wasActive) })
  }

  const [navIds, moveNav] = useOrder('jolty.navOrder', NAV.map((n) => n.id), 'inbox')
  // the last answer is kept: asking Ollama takes a moment, and the page would push the list down at every start
  const [localOn, setLocalOn] = useState(() => localStorage.getItem('jolty.localPage') === '1')
  useEffect(() => {
    // the Local models page is for people who use Ollama (or turned it on in Settings); everyone else never sees it
    const look = (): void => void Promise.all([api.app.settings(), api.local.status().catch(() => undefined)]).then(([s, o]) => {
      const on = Boolean(s.localModels || o?.installed || o?.running)
      localStorage.setItem('jolty.localPage', on ? '1' : '0')
      setLocalOn(on)
    })
    look()
    window.addEventListener('jolty-local-models', look)
    return () => window.removeEventListener('jolty-local-models', look)
  }, [])
  const phone = document.documentElement.classList.contains('remote')
  const liveRowsNow = useStore((st) => liveRows(st).length)
  const [liveFolded] = useSavedFold('jolty.liveFolded')
  // before the first paint, as they were left
  useLayoutEffect(() => {
    applySizes()
    try { setWidth(Number(localStorage.getItem(WIDTH)) || undefined) } catch { /* the default width */ }
  }, [])
  // four entries for every day; the rest stand behind "More", which stays as the user left it. "Waiting for you" is there while something is
  const box = useInbox()
  const waits = useSteady(needsYou(box) > 0 || box.finished.length > 0, asShown)
  const [more, setMore] = useState(() => localStorage.getItem('jolty.navMore') === '1')
  const offered = navIds.filter((id) => (id !== 'local' || localOn) && (id !== 'inbox' || page === 'inbox' || waits))
  const extra = offered.filter((id) => !DAILY.has(id))
  // in the order they are seen, so Alt+Up and Down move an entry one place and not past a hidden one
  const navDrag = useProfileDrag([...offered.filter((id) => DAILY.has(id)), ...extra], moveNav)
  // a page opened from elsewhere shows where it is
  useEffect(() => {
    if (page !== 'chat' && !DAILY.has(page)) setMore(true)
  }, [page])
  const nav = [...offered.filter((id) => DAILY.has(id)), ...(more ? extra : [])].map((id) => NAV.find((n) => n.id === id)!)
  const [groupIds, moveGroup] = useOrder('jolty.groupOrder', groups.map(([cwd]) => cwd))
  const groupDrag = useProfileDrag(groupIds, moveGroup)
  const byCwd = new Map(groups)
  const orderedGroups = groupIds.map((cwd): [string, SessionMeta[]] => [cwd, byCwd.get(cwd)!])
  const lazy = !phone && saved.length - archived.length > LAZY_FROM
  // a list of names, so the sidebar draws again when a chat starts or stops, not at every word of one
  const liveNow = useStore((st) => {
    // a chat whose started sessions still work stands under Live too (shared/live.ts: leading)
    const leading = new Set(st.sessions.filter((k) => k.parentId && !k.leadClosed && st.status[k.id] === 'running').map((k) => k.parentId))
    return st.sessions.filter((s) => st.status[s.id] === 'running' || st.permissions[s.id]?.length || leading.has(s.id)).map((s) => s.id).join()
  })
  // as the lists: nothing comes or goes under a pointer that is about to press
  const liveIds = useSteady(liveNow, asShown)
  // a shortcut to what the user was last in, whatever its project; they stay in their groups too. Runs nobody typed in (started by a
  // lead or by a schedule) are left out, and so is the whole section while the list is short enough to be seen at once.
  const latest = useMemo(() => {
    const own = groups.flatMap(([, l]) => l)
    if (q || phone || own.length <= LATEST) return []
    // what works or waits for the user already stands under Live
    const live = new Set(liveIds.split(','))
    return own.filter((s) => !s.parentId && !s.scheduled && !live.has(s.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, LATEST)
  }, [groups, q, phone, liveIds])
  let above = pinned.length + latest.length
  // on a phone the list is the latest 15 conversations, with a button for the rest: a long list pushes the usage meter and the account out of reach
  const [recentOnly, setRecentOnly] = useState(true)
  const everyone = useMemo(() => [...pinned, ...groups.flatMap(([, l]) => l)].sort((a, b) => b.updatedAt - a.updatedAt), [pinned, groups])
  const longList = phone && !q && everyone.length > PHONE_RECENT
  const recent = useMemo(() => {
    if (!longList || !recentOnly) return null
    const ids = new Set(everyone.slice(0, PHONE_RECENT).map((s) => s.id))
    if (activeId) ids.add(activeId)
    return ids
  }, [longList, recentOnly, everyone, activeId])
  const seen = (list: SessionMeta[]): SessionMeta[] => (recent ? list.filter((s) => recent.has(s.id)) : list)
  const at = nav.findIndex((n) => n.id === page)
  // the highlight sits on the row as drawn: a phone's rows are 44 px, not the desktop's 34, and a label can wrap in some languages
  const navBox = useRef<HTMLDivElement>(null)
  const [glow, setGlow] = useState<{ y: number; h: number } | null>(null)
  const navKey = nav.map((n) => n.id).join()
  useLayoutEffect(() => {
    const box = navBox.current
    if (!box) return
    const measure = (): void => {
      const row = box.querySelectorAll<HTMLElement>('.nav-item')[at]
      const next = row ? { y: row.offsetTop, h: row.offsetHeight } : null
      setGlow((g) => (g?.y === next?.y && g?.h === next?.h ? g : next))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    box.querySelectorAll('.nav-item').forEach((r) => watch.observe(r))
    return () => watch.disconnect()
  }, [at, navKey])
  const moreButton = (
    <button
      type="button"
      className="nav-more"
      aria-expanded={more}
      onClick={() => {
        localStorage.setItem('jolty.navMore', more ? '0' : '1')
        setMore(!more)
      }}
    >
      <ChevronDown size={15} strokeWidth={1.6} /> {more ? tr("Mai puțin") : tr("Mai mult")}
    </button>
  )
  // the project groups the user folded
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem('jolty.foldedGroups') || '[]')
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    } catch {
      return new Set()
    }
  })
  const fold = (cwd: string): void => {
    const next = new Set(folded)
    if (!next.delete(cwd)) next.add(cwd)
    setFolded(next)
    localStorage.setItem('jolty.foldedGroups', JSON.stringify([...next]))
  }
  return (
    <nav className="sidebar" aria-label={tr("Navigare")}>
      <Resizer axis="x" label={tr("Lățimea barei laterale")} min={200} hold={holdWidth} reset={resetWidth} />
      <button
        className="btn primary new-chat"
        onClick={() => {
          // on a phone the drawer covers the chat: a new conversation is the chat, so the drawer gets out of the way
          if (phone && window.matchMedia('(max-width: 760px), (max-height: 520px) and (orientation: landscape)').matches) useStore.getState().setSidebarOpen(false)
          void openSession(undefined)
        }}
      >
        <Plus size={14} strokeWidth={2.5} /> {tr("Conversație nouă")}
      </button>
      {phone && (
        <button
          className="btn new-chat pc-screen-btn"
          onClick={() => {
            useStore.getState().setSidebarOpen(false)
            audioContext()
            useScreenUi.getState().setOpen(true)
          }}
        >
          <Monitor size={14} strokeWidth={2} /> {tr("Ecran PC")}
        </button>
      )}
      <div className="nav" ref={navBox}>
        {/* one highlight that slides to the page in use */}
        <span className={`nav-glow ${at < 0 ? 'off' : ''}`} style={{ '--i': Math.max(at, 0), ...(glow ? { '--y': `${glow.y}px`, '--h': `${glow.h}px` } : {}) } as React.CSSProperties} aria-hidden />
        {nav.map((n) => (
          <Fragment key={n.id}>
          {n.id === extra[0] && moreButton}
          <button className={`nav-item ${page === n.id ? 'active' : ''}`} onClick={() => setPage(n.id)} title={MOVE_HINT} {...navDrag(n.id)}>
            <n.icon size={15} strokeWidth={1.6} /> {n.label}
            {n.id === 'inbox' && <InboxBadge />}
            {n.id === 'skills' && skillsAttention ? (
              <span className="count nav-alert" title={trn("{n} skilluri cer atenție", skillsAttention, undefined, { one: "{n} skill cere atenție", many: "{n} de skilluri cer atenție" })}>
                {skillsAttention}
              </span>
            ) : null}
            {n.id === 'settings' && phoneTrouble ? (
              <span className="count nav-alert" role="img" aria-label={tr("Telefonul nu mai ajunge la acest PC.")} title={`${tr("Telefonul nu mai ajunge la acest PC.")} ${tr("Vezi ce e de făcut în Setări, Telefon.")}`}>
                !
              </span>
            ) : null}
          </button>
          </Fragment>
        ))}
        {!more && moreButton}
      </div>
      <Resizer axis="y" down label={tr("Înălțimea meniului")} min={72} hold={() => dragSection('nav')} reset={resetSizes} />
      <LiveList />
      {liveRowsNow > 0 && !liveFolded && <Resizer axis="y" down label={tr("Înălțimea listei Live")} min={84} hold={() => dragSection('live')} reset={resetSizes} />}
      <div className="side-head">
        <span className="label">{tr("Conversații")}</span>
        <span className="head-right">
          <span className="label">{saved.length - archived.length}</span>
          {/* an installed page has no browser refresh: this reads everything from the PC again */}
          {document.documentElement.classList.contains('remote') && (
            <button className="head-act" title={tr("Reîmprospătează")} aria-label={tr("Reîmprospătează")} onClick={() => window.dispatchEvent(new Event('jolty:refresh'))}>
              <RefreshCw size={13} />
            </button>
          )}
          <OrganizeMenu />
        </span>
      </div>
      <div className="search">
        <Search size={13} />
        <input placeholder={tr("Caută conversații")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Caută conversații")} />
      </div>
      <div className="session-list">
        {groups.length === 0 && pinned.length === 0 && archived.length === 0 && <div className="faint small" style={{ padding: '6px 12px' }}>{tr("Nicio conversație încă.")}</div>}
        {latest.length > 0 && (
          <div className="session-group recent">
            <div className="session-group-title">{tr("Recente")}</div>
            {latest.map((s) => (
              <SessionRow key={s.id} s={s} onRemove={(id) => void removeSession(id)} />
            ))}
          </div>
        )}
        {seen(pinned).length > 0 && (
          <div className="session-group pinned">
            <div className="session-group-title">{tr("Fixate")}</div>
            {seen(pinned).map((s) => (
              <SessionRow key={s.id} s={s} onRemove={(id) => void removeSession(id)} />
            ))}
          </div>
        )}
        {orderedGroups.filter(([, list]) => seen(list).length > 0).map(([cwd, listAll]) => {
          const list = seen(listAll)
          const before = above
          if (!folded.has(cwd) || q) above += Math.min(list.length, GROUP_CAP)
          return (
          <div className="session-group" key={cwd}>
            <GroupTitle cwd={cwd} list={listAll} folded={folded.has(cwd) && !q} onFold={() => fold(cwd)} drag={groupDrag(cwd)} />
            {(!folded.has(cwd) || Boolean(q)) && <GroupRows list={list} activeId={activeId} searching={Boolean(q)} lazy={lazy} above={before} onRemove={(id) => void removeSession(id)} />}
          </div>
          )
        })}
        {longList && (
          <button type="button" className="session-more phone-more" onClick={() => setRecentOnly(!recentOnly)}>
            {recentOnly ? tr("Arată mai multe ({n})", { n: everyone.length - PHONE_RECENT }) : tr("Arată mai puține")}
          </button>
        )}
        <ArchivedSection list={archived} onRemove={(id) => void removeSession(id)} />
      </div>
      <UsageMeter />
      <div className="account-row">
        <AccountChip />
        <BugReportButton />
        <MergeHost />
      </div>
      <DevBuild />
    </nav>
  )
}
