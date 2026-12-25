import { ChevronDown, X } from 'lucide-react'
import { useMemo } from 'react'
import type { ChatItem, Profile, SessionMeta } from '@shared/types'
import { tr } from '@shared/i18n'
import { clock } from '@shared/eta'
import type { Phase } from './LivePanel'
import { AiLogo, EngineMark } from './EngineMark'
import { usePopover } from './ModelPicker'
import { NODES, type Node } from './activity-geometry'
import { nodeOf, statsOf } from './activity-stats'
import './live-now.css'

type Tool = Extract<ChatItem, { kind: 'tool' }>
export type LiveTab = 'files' | 'terminal' | 'browser'
/** the tab that shows what a kind of call did */
const OPENS: Partial<Record<Node, LiveTab>> = { files: 'files', shell: 'terminal', browser: 'browser' }

/**
 * The head of the Live panel, two lines: what happens now, on what and for how long; then how full the context is and what failed. A click
 * on the second line lists everything the conversation used (messages, files, commands, network, skills, memory, subagents) and each
 * failure; what has a tab of its own opens it.
 */
export function LiveNow(p: {
  session?: SessionMeta
  profile?: Profile
  items: ChatItem[]
  phase: Phase
  failed: boolean
  /** ms at work on the current message */
  ms?: number
  context?: number
  model?: string
  effort?: string
  iq?: number
  touched: { reads: number; edits: number }
  onTab: (t: LiveTab) => void
  onClose: () => void
}) {
  const { open, setOpen, ref, shown, state } = usePopover()
  const stats = useMemo(() => statsOf(p.items, { key: p.phase.key }), [p.items, p.phase.key])
  const wrong = useMemo(() => p.items.filter((i): i is Tool => i.kind === 'tool' && i.status === 'error').reverse(), [p.items])
  const waiting = p.phase.key === 'approval'
  const pct = p.context === undefined ? undefined : Math.round(p.context)
  const go = (tab: LiveTab | undefined): void => {
    if (!tab) return
    setOpen(false)
    p.onTab(tab)
  }
  return (
    <div className="live-now">
      <div className="ln-now">
        {p.session && <EngineMark engine={p.session.engine} profile={p.profile} model={p.session.model} state={waiting ? 'waiting' : p.phase.on ? 'running' : p.failed ? 'error' : ''} size={16} />}
        <span className={`ln-what ${waiting ? 'waiting' : p.phase.on ? 'on' : ''}`}>{p.phase.name}</span>
        <span className={`ln-on ${p.phase.code ? 'code' : ''}`} title={p.phase.detail}>
          {p.phase.on || p.failed ? p.phase.detail : ''}
        </span>
        {p.ms !== undefined && (
          <span className="ln-time" title={tr("Cât lucrează la mesajul curent")}>
            {clock(p.ms)}
          </span>
        )}
        <button className="live-close" onClick={p.onClose} aria-label={tr("Închide panoul Live")} title={tr("Închide panoul Live")}>
          <X size={14} />
        </button>
      </div>
      <div className="ln-pop-anchor" ref={ref} hidden={!p.session}>
        <button type="button" className="ln-sum picker-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} title={tr("Ce a folosit conversația")}>
          <span className={`ln-bar ${pct !== undefined && pct >= 80 ? 'high' : ''}`} aria-hidden>
            <i style={{ transform: `scaleX(${(pct ?? 0) / 100})` }} />
          </span>
          <span>{pct === undefined ? tr("context") : tr("{pct}% din context", { pct })}</span>
          {wrong.length > 0 && <span className="ln-wrong">{wrong.length === 1 ? tr("{n} eșuat", { n: 1 }) : tr("{n} eșuate", { n: wrong.length })}</span>}
          <ChevronDown size={13} className="sel-arrow" aria-hidden />
        </button>
        {shown && (
          <div className="picker-pop ln-pop" data-state={state} role="dialog" aria-label={tr("Ce a folosit conversația")}>
            {p.session && (
              <div className="ln-model">
                <AiLogo engine={p.session.engine} profile={p.profile} model={p.session.model} size={14} />
                <span className="ellipsis">{p.model || p.session.model || p.profile?.name}</span>
                <span className="faint">{[p.effort, p.iq ? `IQ ${p.iq}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
            )}
            <div className="picker-list">
              {NODES.map((n) => {
                const tab = OPENS[n.id]
                const count = stats.count[n.id]
                const more = n.id === 'files' && count ? `${p.touched.reads} ${tr("citite")}, ${p.touched.edits} ${tr("modificate")}` : ''
                const inner = (
                  <>
                    <n.icon size={14} strokeWidth={1.7} />
                    <span className="ln-kind">
                      {n.label()}
                      {more && <span className="faint"> · {more}</span>}
                    </span>
                    {stats.failed[n.id] > 0 && <span className="ln-wrong">{stats.failed[n.id] === 1 ? tr("{n} eșuat", { n: 1 }) : tr("{n} eșuate", { n: stats.failed[n.id] })}</span>}
                    <b>{count}</b>
                  </>
                )
                return tab ? (
                  <button key={n.id} type="button" data-opt className={`picker-opt ln-row ${count ? '' : 'none'}`} onClick={() => go(tab)} title={tr("Deschide fila {tab}", { tab: tab === 'files' ? tr("Fișiere") : tab === 'terminal' ? tr("Terminal") : tr("Browser") })}>
                    {inner}
                  </button>
                ) : (
                  <div key={n.id} className={`ln-row ${count ? '' : 'none'}`}>
                    {inner}
                  </div>
                )
              })}
            </div>
            {wrong.length > 0 && (
              <div className="ln-fails">
                {wrong.slice(0, 6).map((t) => (
                  <button key={t.id} type="button" className="ln-fail" data-opt onClick={() => go(OPENS[nodeOf(t.name)] ?? 'terminal')} title={(t.output || t.title).slice(0, 600)}>
                    {t.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
