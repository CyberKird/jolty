// The connectors (MCP servers) of one chat on a button of their own: a long list would drown the Tools menu.
// Every server the chat really has is listed (user, the folder's .mcp.json, plugins, the claude.ai account, the engine's own), grouped
// by where it comes from, with how it is doing. A chat follows the default list from Settings until it is changed here.
import { Check, Pin, Plug } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isOn, SOURCES, type ChatConnectors, type ConnectorInfo, type ConnectorSource, type ConnectorStatus } from '@shared/connectors'
import { tr } from '@shared/i18n'
import { usePopover } from './ModelPicker'
import { api, errMsg, useStore } from '../store'
import './connectors.css'

function sourceLabel(s: ConnectorSource): string {
  switch (s) {
    case 'project':
      return tr("Din folderul proiectului")
    case 'local':
      return tr("Doar pentru acest folder")
    case 'user':
      return tr("Ale tale")
    case 'plugin':
      return tr("Din pluginuri")
    case 'claudeai':
      return tr("Din contul claude.ai")
    case 'engine':
      return tr("Din configurația agentului")
    default:
      return tr("Altele")
  }
}

function statusLabel(s: ConnectorStatus): string {
  switch (s) {
    case 'connected':
      return tr("conectat")
    case 'needs-auth':
      return tr("cere autentificare")
    case 'failed':
      return tr("nu pornește")
    case 'pending':
      return tr("se conectează")
    case 'disabled':
      return tr("oprit din Claude Code pentru acest folder")
    case 'off':
      return tr("oprit")
    default:
      return ''
  }
}

/** A claude.ai connector is named "claude.ai Gmail" by Claude Code: the group already says where it is from. */
const shortName = (c: ConnectorInfo): string => (c.source === 'claudeai' ? c.name.replace(/^claude\.ai /, '') : c.name)

export const groupConnectors = (items: ConnectorInfo[]): { source: ConnectorSource; label: string; items: ConnectorInfo[] }[] =>
  SOURCES.map((source) => ({ source, label: sourceLabel(source), items: items.filter((c) => c.source === source) })).filter((g) => g.items.length)

/**
 * One connector with its switch: the dot shows how it is doing, the line under the name says what is wrong, the word at the end how it is
 * loaded. The pin, where the engine takes the choice, keeps its tools in the context all the time.
 */
export function ConnectorRow({ c, onToggle, onAlways, hint, role }: { c: ConnectorInfo; onToggle: () => void; onAlways: () => void; hint: string; role: 'menuitemcheckbox' | 'switch' }) {
  const on = isOn(c)
  const loads = c.always ? tr("Mereu: uneltele lui stau în context de la primul mesaj (ocupă mai mult loc)") : tr("Auto: uneltele lui intră în context când modelul are nevoie de ele")
  const problem = ['needs-auth', 'failed', 'disabled'].includes(c.status) ? [statusLabel(c.status), c.error].filter(Boolean).join(': ') : ''
  const note = c.locked ? tr("Se oprește doar din configurația agentului") : problem
  const title = [c.name, statusLabel(c.status), c.tools ? tr("unelte: {n}", { n: String(c.tools) }) : '', on ? loads : '', c.locked ? note : hint].filter(Boolean).join(' · ')
  const row = (
    <button data-opt role={role} aria-checked={on} aria-disabled={c.locked || undefined} className={`picker-opt conn-row ${on ? 'on' : ''}`} onClick={() => !c.locked && onToggle()} title={title}>
      <span className={`conn-dot conn-${c.status}`} aria-hidden />
      <span className="picker-opt-text">
        <span className="picker-opt-name conn-name">{shortName(c)}</span>
        {note && <span className="picker-opt-desc conn-note">{note}</span>}
      </span>
      {on && <span className={`conn-mode ${c.used ? 'used' : ''}`}>{c.always ? tr("mereu") : c.used ? tr("folosit") : tr("auto")}</span>}
      {on && <Check size={14} />}
    </button>
  )
  if (!c.canAlways) return row
  const pin = c.always ? tr("Auto: uneltele lui intră în context când modelul are nevoie de ele") : tr("Mereu: uneltele lui stau în context de la primul mesaj (ocupă mai mult loc)")
  return (
    <div className="conn-line">
      {row}
      <button data-opt className={`conn-pin ${c.always ? 'on' : ''}`} aria-pressed={Boolean(c.always)} disabled={!on} onClick={onAlways} title={`${c.name} · ${pin}`} aria-label={`${c.name} · ${pin}`}>
        <Pin size={13} />
      </button>
    </div>
  )
}

const without = (list: string[], name: string): string[] => list.filter((n) => n !== name)

export function ConnectorsMenu({ sessionId, running }: { sessionId: string; running: boolean }) {
  const { open, setOpen, ref, shown, state } = usePopover()
  const toast = useStore((s) => s.toast)
  const [data, setData] = useState<ChatConnectors>()
  // answers may arrive out of order: only the last question counts
  const asked = useRef(0)
  const load = useCallback((): Promise<void> => {
    const n = ++asked.current
    return api.sessions.connectors(sessionId).then((d) => void (n === asked.current && setData(d))).catch(() => undefined)
  }, [sessionId])
  // when the chat opens, after each turn (servers connect while it runs), and each time the list opens
  useEffect(() => void load(), [load, running])
  useEffect(() => {
    if (open) void load()
  }, [open, load])
  // the button may sit near the edge of a narrow window: the list moves in as far as it would stick out
  useLayoutEffect(() => {
    const pop = shown ? ref.current?.querySelector<HTMLElement>('.connectors-pop') : undefined
    if (!pop || !ref.current) return
    const fit = (): void => {
      pop.style.marginInlineStart = ''
      // a sheet (phone) is placed by its own rules
      if (getComputedStyle(pop).position !== 'absolute' || !ref.current) return
      const at = ref.current.getBoundingClientRect()
      const over = getComputedStyle(pop).direction === 'rtl' ? 8 - (at.right - pop.offsetWidth) : at.left + pop.offsetWidth + 8 - window.innerWidth
      if (over > 0 && pop.offsetParent === ref.current) pop.style.marginInlineStart = `${-over}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [shown, ref])
  if (!data?.items.length) return null
  const { items, off, custom, defaults, always, alwaysDefaults } = data
  const free = items.filter((c) => !c.locked)
  const on = items.filter(isOn).length
  const label = tr("Conectori: {on} din {total} pornite", { on: String(on), total: String(items.length) })
  const allOff = !free.some(isOn)
  const set = (names: string[] | null, enable?: string): void => {
    // the switch moves at once; the answer of the app puts it right if something else came out
    const next = names ?? defaults
    asked.current++
    setData({ ...data, off: next, custom: names !== null, items: items.map((c) => (c.locked ? c : next.includes(c.name) ? { ...c, status: 'off' } : c.status === 'off' || c.name === enable ? { ...c, status: 'unknown' } : c)) })
    void api.sessions.setMcpOff(sessionId, names, enable).catch((e) => toast(errMsg(e), true)).then(load)
  }
  const toggle = (c: ConnectorInfo): void => (isOn(c) ? set([...off, c.name]) : set(without(off, c.name), c.status === 'disabled' ? c.name : undefined))
  const pin = (c: ConnectorInfo): void => {
    const next = c.always ? without(always, c.name) : [...always, c.name]
    asked.current++
    setData({ ...data, always: next, custom: true, items: items.map((x) => (x.name === c.name ? { ...x, always: !c.always } : x)) })
    void api.sessions.setMcpAlways(sessionId, next).catch((e) => toast(errMsg(e), true)).then(load)
  }
  const saveDefault = (): void => {
    // names from other folders stay in the default as they are: this chat knows nothing about them
    const elsewhere = (list: string[]): string[] => list.filter((n) => !items.some((c) => c.name === n))
    void api.app
      .saveSettings({ mcpOffDefault: [...new Set([...elsewhere(defaults), ...off])], mcpAlwaysDefault: [...new Set([...elsewhere(alwaysDefaults), ...always])] })
      .then(() => api.sessions.setMcpOff(sessionId, null))
      .then(load)
      .then(() => toast(tr("Conversațiile noi pornesc cu această listă.")))
      .catch((e) => toast(errMsg(e), true))
  }
  const changed = free.some((c) => off.includes(c.name) !== defaults.includes(c.name) || always.includes(c.name) !== alwaysDefaults.includes(c.name))
  return (
    <div className="picker" ref={ref}>
      <button className="chrome-toggle" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={label} aria-label={label}>
        <Plug size={14} strokeWidth={1.8} />
        <span className="connector-count">
          {on}/{items.length}
        </span>
      </button>
      {shown && (
        <div className="picker-pop connectors-pop" data-state={state} role="menu" aria-label={label}>
          <div className="picker-list">
            {groupConnectors(items).map((g) => (
              <div className="picker-group" role="group" aria-label={g.label} key={g.source}>
                <div className="picker-group-head">{g.label}</div>
                {g.items.map((c) => (
                  <ConnectorRow key={c.name} c={c} role="menuitemcheckbox" hint={isOn(c) ? tr("Clic: îl oprești în această conversație") : tr("Clic: îl pornești în această conversație")} onToggle={() => toggle(c)} onAlways={() => pin(c)} />
                ))}
              </div>
            ))}
          </div>
          <div className="conn-foot">
            <p className="conn-foot-note">
              {running ? tr("Schimbările se aplică după răspunsul de acum.") : tr("Schimbările se aplică de la următorul mesaj.")} {custom ? tr("Conversația are lista ei.") : tr("Conversația urmează lista implicită din Setări.")}
            </p>
            <button data-opt className="btn small ghost connectors-all" onClick={() => set(allOff ? [] : [...new Set([...off, ...free.map((c) => c.name)])])} title={allOff ? tr("Pornește toți conectorii în această conversație") : tr("Oprește toți conectorii în această conversație")}>
              {allOff ? tr("Pornește toate") : tr("Oprește toate")}
            </button>
            {custom && (
              <button data-opt className="btn small ghost connectors-follow" onClick={() => set(null)} title={tr("Conversația renunță la lista ei și urmează lista implicită din Setări")}>
                {tr("Revino la implicit")}
              </button>
            )}
            {changed && (
              <button data-opt className="btn small ghost connectors-default" onClick={saveDefault} title={tr("Ce e oprit aici pornește oprit și în conversațiile noi")}>
                {tr("Fă implicit")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
