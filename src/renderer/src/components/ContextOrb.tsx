// The context of a conversation, in the header: a glass sphere as full as the context is. A click compacts it, a right click (the menu key,
// a long press) opens what can be set about it, and resting on it tells the numbers. Compacting by itself is the engine's work
// (shared/autocompact.ts): what is said here is what the engine answered, or that it did not.
import { FoldVertical } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { AUTOCOMPACT_MIN, autoCompactControl, autoCompactFor, autoCompactFrom, autoCompactSizes, type AutoCompactState, type OwnWindow } from '@shared/autocompact'
import type { AppSettings, SessionMeta } from '@shared/types'
import { tr } from '@shared/i18n'
import { api, ENGINE_LABEL, errMsg, useStore } from '../store'
import { refreshMenu, showMenu, type Entry } from './ContextMenu'
import { costTip } from './CostlyChat'
import { useResumeCost } from './useCostlyChat'
import { useTip } from './Tooltip'
import './context-orb.css'

const Liquid = lazy(() => import('./Liquid').then((m) => ({ default: m.Liquid })))
const Orb = (p: { pct: number; size: number; high: boolean; calm: boolean; nudge?: number }): ReactNode => (
  <Suspense fallback={<span style={{ width: p.size, height: p.size, flex: 'none' }} />}>
    <Liquid {...p} />
  </Suspense>
)

const k = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : `${Math.round(n / 1000)}k`)

/** The one line about compacting by itself, for the card. */
function autoLine(s: AutoCompactState | undefined, chosen: number | undefined, engine: string): string {
  if (!s) return ''
  if (s.control === 'none') return tr("{engine} își gestionează singur contextul.", { engine })
  if (!s.enabled) return tr("Autocompact e oprit: compactezi tu când e nevoie.")
  if (s.at) return tr("Se compactează singură la circa {n} tokeni.", { n: k(s.at) })
  if (chosen) return tr("Se compactează singură până la {n} tokeni.", { n: k(chosen) })
  return s.control === 'size' ? tr("Se compactează singură la 90% din fereastra modelului (valoarea Codex).") : tr("Se compactează singură la pragul recomandat de Claude Code pentru model.")
}

function OrbCard({ session, engine, pct, used, size, high, running, extra }: { session: SessionMeta; engine: string; pct?: number; used: number; size?: number; high: boolean; running: boolean; extra?: string }) {
  const [auto, setAuto] = useState<{ state: AutoCompactState; chosen?: number; own: boolean }>()
  const { id: sessionId, autoCompactWindow, parentId } = session
  useEffect(() => {
    let here = true
    void Promise.all([api.sessions.autoCompact(sessionId), api.app.settings()])
      .then(([state, s]) => here && setAuto({ state, chosen: autoCompactFor(s, { autoCompactWindow, parentId }).autoCompactWindow, own: autoCompactWindow !== undefined }))
      .catch(() => undefined)
    return () => void (here = false)
  }, [sessionId, autoCompactWindow, parentId])
  return (
    <div className="orb-card">
      <Orb pct={pct ?? 0} size={92} high={high} calm={!running} nudge={1} />
      <div className="orb-card-text">
        <b>{pct === undefined ? k(used) : `${Math.round(pct)}%`}</b>
        <span>{size ? tr("{used} din {window} tokeni în context", { used: k(used), window: k(size) }) : tr("tokeni în context")}</span>
        {/* the line keeps its place while the engine is asked */}
        <span className="orb-card-auto">{autoLine(auto?.state, auto?.chosen, engine) || '\u00a0'}</span>
        {auto?.own && auto.state.enabled && auto.state.control !== 'none' && <span>{tr("Pragul e doar al acestei conversații.")}</span>}
        {extra && <span>{extra}</span>}
        <span className="orb-card-keys">{running ? tr("Se poate compacta după ce se termină tura.") : tr("Clic: compactează acum. Clic dreapta: opțiuni.")}</span>
      </div>
    </div>
  )
}

/** What the menu holds. The thresholds are the general ones, until the box above them makes them this chat's own. */
function entries(o: { chat: Pick<SessionMeta, 'parentId' | 'autoCompactWindow'>; own: (window: OwnWindow | null) => void; engine: SessionMeta['engine']; name: string; window?: number; running: boolean; s: AppSettings; auto?: AutoCompactState; compact: () => void; set: (patch: Partial<AppSettings>) => void }): Entry[] {
  const control = autoCompactControl(o.engine)
  const chosen = autoCompactFor(o.s, o.chat).autoCompactWindow
  const from = autoCompactFrom(o.s, o.chat)
  // the engine's word goes first: something outside Jolty may have turned it off
  const on = control === 'size' || (control === 'all' && (o.auto?.live ? o.auto.enabled : o.s.autoCompact !== false))
  const why = control === 'none' ? tr("{engine} își gestionează singur contextul: Jolty nu îi poate schimba autocompactul.", { engine: o.name }) : ''
  const scope = tr("Se aplică în toate conversațiile și conturile Claude Code și Codex.")
  const reach = from === 'chat' ? tr("Se aplică doar în conversația asta.") : from === 'started' ? tr("Se aplică în toate sesiunile pornite de un chat.") : scope
  const at = o.auto?.live && o.auto.at ? `~${k(o.auto.at)}` : undefined
  const size = (label: string, title: string, value: number | undefined): Entry => ({
    label,
    title: why || (on ? `${title}\n${reach}` : tr("Bifează întâi Autocompact.")),
    radio: chosen === value,
    hint: chosen === value && on ? at : undefined,
    disabled: Boolean(why) || !on,
    keep: true,
    run: () => (from === 'chat' ? o.own(value ?? 'auto') : o.set(from === 'started' ? { childAutoCompactWindow: value ?? 'auto' } : { autoCompactWindow: value }))
  })
  return [
    {
      label: tr("Compactează acum"),
      icon: FoldVertical,
      disabled: o.running || o.engine === 'gemini',
      title: o.engine === 'gemini' ? why : o.running ? tr("Se poate compacta după ce se termină tura.") : tr("Modelul rezumă conversația și eliberează loc. Mesajele rămân în chat."),
      run: o.compact
    },
    'sep',
    {
      label: tr("Autocompact"),
      check: on,
      disabled: control !== 'all',
      title:
        why ||
        (control === 'size'
          ? tr("Codex compactează mereu singur și nu are o opțiune ca să fie oprit. Poți alege doar pragul.")
          : `${tr("Când contextul se apropie de prag, Claude Code rezumă singur conversația și merge mai departe. Nebifat, se oprește la limita modelului până compactezi tu.")}\n${scope}`),
      keep: true,
      run: () => o.set({ autoCompact: !on })
    },
    'sep',
    {
      label: tr("Prag doar pentru conversația asta"),
      check: from === 'chat',
      disabled: Boolean(why) || !on,
      title: why || (on ? tr("Bifat: pragul ales mai jos e doar al ei, celelalte rămân cum sunt. Nebifat: urmează din nou pragul general.") : tr("Bifează întâi Autocompact.")),
      keep: true,
      run: () => o.own(from === 'chat' ? null : chosen ?? 'auto')
    },
    size(
      tr("Prag recomandat"),
      o.engine === 'codex' ? tr("Valoarea Codex: 90% din fereastra modelului.") : tr("Valoarea aleasă de Claude Code pentru fiecare model, cea recomandată în documentația lui: circa 400k la modelele cu 1M, limita modelului la celelalte."),
      undefined
    ),
    ...autoCompactSizes(o.window, chosen).map((n) =>
      size(tr("Prag de {n} tokeni", { n: k(n) }), n === AUTOCOMPACT_MIN ? tr("Cel mai mic prag acceptat: rezumă des, iar mesajele costă mai puțin.") : tr("Rezumă când contextul se apropie de {n}. Un prag mai mic face mesajele mai ieftine, unul mai mare păstrează mai multe detalii.", { n: k(n) }), n)
    )
  ]
}

export function ContextOrb({ session, running }: { session: SessionMeta; running: boolean }) {
  const sessionId = session.id
  const now = useStore((s) => s.contexts[sessionId])
  // a chat from before this start of Jolty: the size it was left with
  const ctx = now ?? session.ctx
  const cold = useResumeCost(session)
  const toast = useStore((s) => s.toast)
  const button = useRef<HTMLButtonElement>(null)
  const [nudge, setNudge] = useState(0)
  const press = useRef<{ timer: number; x: number; y: number }>(undefined)
  // the menu key and a long press are followed by a contextmenu (and a click) of their own
  const openedAt = useRef(0)
  const touched = useRef(false)
  const latest = useRef({ running, window: ctx?.window })
  latest.current = { running, window: ctx?.window }

  const engine = session.engine === 'claude' ? 'Claude Code' : ENGINE_LABEL[session.engine]
  const used = ctx?.used ?? 0
  const pct = ctx?.window ? Math.min(100, (used / ctx.window) * 100) : undefined
  const high = pct !== undefined && pct >= 80
  const extra = cold && !running ? costTip(cold) : undefined
  useTip(button, used ? () => <OrbCard session={session} engine={engine} pct={pct} used={used} size={ctx?.window} high={high} running={running} extra={extra} /> : undefined)
  useEffect(() => () => window.clearTimeout(press.current?.timer), [])
  if (!used) return null

  const fail = (e: unknown): void => toast(errMsg(e), true)
  const compact = (): void => {
    if (latest.current.running) return
    void api.sessions.compact(sessionId).then(() => toast(tr("Compactez conversația…"))).catch(fail)
  }
  // under the button, not at the pointer: the sphere stays in sight and answers to what is chosen
  const open = async (kbd = false): Promise<void> => {
    openedAt.current = Date.now()
    let s = await api.app.settings()
    let auto: AutoCompactState | undefined
    let chat: Pick<SessionMeta, 'parentId' | 'autoCompactWindow'> = { parentId: session.parentId, autoCompactWindow: session.autoCompactWindow }
    let token: object | undefined
    const list = (): Entry[] => entries({ chat, own, engine: session.engine, name: engine, window: latest.current.window, running: latest.current.running, s, auto, compact, set })
    // the menu is there at once; what the engine says about itself comes a moment later
    const ask = async (): Promise<void> => {
      auto = await api.sessions.autoCompact(sessionId)
      refreshMenu(token, list())
    }
    const changed = (): Promise<void> => {
      auto = undefined
      refreshMenu(token, list())
      return ask()
    }
    const set = (patch: Partial<AppSettings>): void => {
      void api.app
        .saveSettings(patch)
        .then((saved) => {
          s = saved
          return changed()
        })
        .catch(fail)
    }
    const own = (window: OwnWindow | null): void => {
      void api.sessions
        .setAutoCompactWindow(sessionId, window)
        .then(() => {
          chat = { ...chat, autoCompactWindow: window ?? undefined }
          return changed()
        })
        .catch(fail)
    }
    token = showMenu({ ...under(), preventDefault: () => undefined }, list(), kbd)
    await ask()
  }
  const under = (): { clientX: number; clientY: number } => {
    const r = button.current!.getBoundingClientRect()
    return { clientX: r.left, clientY: r.bottom + 6 }
  }
  const letGo = (): void => {
    window.clearTimeout(press.current?.timer)
    press.current = undefined
  }
  const label = tr("Contextul conversației: {n}. Clic compactează acum, clic dreapta deschide opțiunile.", { n: `${pct === undefined ? '' : `${Math.round(pct)}%, `}${k(used)}${ctx?.window ? ` / ${k(ctx.window)}` : ''}` })
  // not `disabled` while a turn runs: a disabled button gets no hover at all, and the person should still see what it is
  return (
    <button
      ref={button}
      className={`context-meter ${high ? 'high' : ''} ${cold && !running ? 'cold' : ''}`}
      aria-disabled={running || undefined}
      aria-label={extra ? `${label} ${extra}` : label}
      aria-haspopup="menu"
      aria-keyshortcuts="Shift+F10"
      onPointerEnter={(e: PointerEvent) => e.pointerType !== 'touch' && setNudge((n) => n + 1)}
      onClick={() => {
        if (Date.now() - openedAt.current < 800) return
        // a finger gets no card that says what a click does: it is asked first
        if (touched.current) void open().catch(fail)
        else compact()
      }}
      onContextMenu={(e: MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        letGo()
        if (Date.now() - openedAt.current > 600) void open().catch(fail)
      }}
      onKeyDown={(e: KeyboardEvent) => {
        touched.current = false
        if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return
        e.preventDefault()
        e.stopPropagation()
        void open(true).catch(fail)
      }}
      onPointerDown={(e: PointerEvent) => {
        touched.current = e.pointerType === 'touch'
        // iOS has no contextmenu for a held finger
        if (!touched.current) return
        letGo()
        press.current = {
          x: e.clientX,
          y: e.clientY,
          timer: window.setTimeout(() => {
            letGo()
            void open().catch(fail)
          }, 550)
        }
      }}
      onPointerMove={(e: PointerEvent) => press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10 && letGo()}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      <Orb pct={pct ?? 0} size={26} high={high} calm={!running} nudge={nudge} />
      {pct !== undefined ? `${Math.round(pct)}%` : k(used)}
    </button>
  )
}
