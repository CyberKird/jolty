// A chat stopped by its account's usage limit: one click goes on now on the best free account or model, another plans it for the
// reset. The rules and the order are in shared/limit-stop.ts, the work in main/limit-continue.ts.
import { ArrowRight, CalendarClock, Check, ChevronDown, Hourglass, RotateCcw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/shallow'
import { tr } from '@shared/i18n'
import type { LimitStop, LimitTarget } from '@shared/limit-stop'
import type { ChatItem, SessionMeta } from '@shared/types'
import { api, errMsg, resetAt, resetIn, useStore } from '../store'
import { Collapse } from './Collapse'
import { Spin } from './Spin'
import './limit-strip.css'

const NONE: ChatItem[] = []
const LIMIT_HIT = /limita abonamentului/i

/** A chat an older Jolty left at its limit carries only the notice. */
function oldStop(items: ChatItem[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user') return undefined
    if (it.kind === 'notice' && LIMIT_HIT.test(it.text)) return it.id
  }
  return undefined
}

const place = (t: LimitTarget): string => (t.modelLabel ? `${t.profileName} · ${t.modelLabel}` : t.profileName)

/** What going on there means, in plain words: who gets the conversation, how much of it, and whether it costs. */
function meaning(t: LimitTarget): string {
  return [
    t.keeps === 'full' ? tr("Cu toată conversația") : tr("Primește un rezumat și lista a ce s-a făcut"),
    ...(t.otherProvider ? [tr("conversația ajunge la alt furnizor")] : []),
    ...(t.paid ? [tr("se plătește la consum")] : []),
    ...(t.usedPercent !== undefined ? [tr("{pct}% folosit", { pct: Math.round(t.usedPercent) })] : [])
  ].join(' · ')
}

export function LimitStrip({ session }: { session: SessionMeta }) {
  const old = useStore((s) => (session.limit ? undefined : oldStop(s.transcripts[session.id] || NONE)))
  const running = useStore((s) => s.status[session.id] === 'running')
  const [hidden, setHidden] = useState<string>()
  if (running || (!session.limit && (!old || old === hidden))) return null
  const stop = session.limit ?? { at: 0, profileId: session.profileId }
  return <Card key={`${session.id}:${stop.at}`} session={session} stop={stop} onHide={() => (session.limit ? void api.sessions.limitDismiss(session.id) : setHidden(old))} />
}

function Card({ session, stop, onHide }: { session: SessionMeta; stop: LimitStop; onHide: () => void }) {
  const id = session.id
  const { toast, name } = useStore(useShallow((s) => ({ toast: s.toast, name: s.profiles.find((p) => p.id === stop.profileId)?.name ?? '' })))
  const [targets, setTargets] = useState<LimitTarget[]>()
  const [open, setOpen] = useState(false)
  const [auto, setAuto] = useState<boolean>()
  const [now, setNow] = useState(Date.now)
  const card = useRef<HTMLElement>(null)
  // on the message box of a conversation (not in the inbox) the chat makes room for the card: limit-strip.css
  useLayoutEffect(() => {
    const box = card.current?.parentElement
    if (!box?.matches('.main > .composer-wrap')) return
    const marked = [box, box.parentElement!]
    marked.forEach((el) => el.setAttribute('data-limit', ''))
    return () => marked.forEach((el) => el.removeAttribute('data-limit'))
  }, [])
  useEffect(() => {
    let alive = true
    api.sessions.limitTargets(id).then((t) => alive && setTargets(t), () => alive && setTargets([]))
    void api.app.settings().then((s) => alive && setAuto(s.limitAuto === true))
    // the time left is told in minutes
    const tick = setInterval(() => setNow(Date.now()), 20_000)
    return () => {
      alive = false
      clearInterval(tick)
    }
  }, [id])

  const go = async (t?: LimitTarget, keeps?: LimitTarget['keeps']): Promise<void> => {
    const { onEvent } = useStore.getState()
    // shown as working at once, like a message sent from the box
    onEvent({ type: 'status', sessionId: id, status: 'running' })
    try {
      await api.sessions.limitContinue(id, t && { profileId: t.profileId, model: t.model, keeps: keeps ?? t.keeps })
    } catch (err) {
      onEvent({ type: 'status', sessionId: id, status: 'idle' })
      toast(errMsg(err), true)
    }
  }
  const resume = (on: boolean): void => void api.sessions.limitResume(id, on).catch((err) => toast(errMsg(err), true))

  const free = stop.resetsAt === undefined || stop.resetsAt <= now
  const over = stop.resetsAt !== undefined && free
  const best = targets?.[0]
  const rest = targets?.slice(1) ?? []
  const extra = (best?.keeps === 'full' ? 1 : 0) + rest.length
  const here = tr("Același cont și model, de unde s-a oprit")
  return (
    <section ref={card} className={`limit-strip ${stop.resumeAt ? 'planned' : ''}`} role="status" aria-label={tr("Limita contului {name} e atinsă", { name })}>
      <span className="limit-mark" aria-hidden>
        {stop.resumeAt ? <CalendarClock size={16} /> : <Hourglass size={16} />}
      </span>
      <div className="limit-words">
        <b>{over ? tr("Limita contului {name} s-a resetat", { name }) : tr("Limita contului {name} e atinsă", { name })}</b>
        <span title={stop.resetsAt ? resetAt(stop.resetsAt) : undefined}>
          {stop.resumeAt
            ? tr("Continuă singur la resetare, {when}, dacă Jolty e deschis.", { when: resetAt(stop.resumeAt) })
            : over
              ? tr("Nimic nu s-a pierdut: continuă de unde s-a oprit.")
              : stop.resetsAt
                ? `${resetAt(stop.resetsAt)}, ${resetIn(stop.resetsAt)}`
                : tr("Contul nu spune când se resetează limita.")}
        </span>
      </div>
      <button type="button" className="limit-close" onClick={onHide} title={tr("Ascunde cardul; conversația rămâne cum este")} aria-label={tr("Ascunde cardul; conversația rămâne cum este")}>
        <X size={14} />
      </button>
      <div className="limit-actions">
        {over && !stop.resumeAt && (
          <button type="button" className="btn small primary" onClick={() => void go()} title={here}>
            <RotateCcw size={13} /> {tr("Continuă aici")}
          </button>
        )}
        {!targets && (
          <span className="limit-wait">
            <Spin size={13} /> {tr("Caut un cont liber…")}
          </span>
        )}
        {best && (
          <button type="button" className={`btn small ${over || stop.resumeAt || best.paid ? '' : 'primary'} limit-go`} onClick={() => void go(best)} title={meaning(best)}>
            <span className="ellipsis">{tr("Continuă pe {name}", { name: place(best) })}</span>
            <ArrowRight size={13} />
          </button>
        )}
        {stop.resumeAt ? (
          <button type="button" className="btn small" onClick={() => resume(false)} title={tr("Conversația rămâne oprită până continui tu")}>
            {tr("Anulează reluarea")}
          </button>
        ) : stop.resetsAt && !over && !session.temporary ? (
          <button type="button" className="btn small" onClick={() => resume(true)} title={tr("Jolty continuă singur pe același cont, când se resetează limita")}>
            <CalendarClock size={13} /> {tr("Reia la resetare")}
          </button>
        ) : (
          !stop.resetsAt && (
            <button type="button" className="btn small" onClick={() => void go()} title={here}>
              <RotateCcw size={13} /> {tr("Încearcă din nou aici")}
            </button>
          )
        )}
        {!session.temporary && targets && (
          <button type="button" className={`btn small ghost limit-more ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)} title={tr("Alte conturi și modul automat")}>
            {extra ? tr("Alte variante ({n})", { n: extra }) : tr("Opțiuni")} <ChevronDown size={13} aria-hidden />
          </button>
        )}
      </div>
      {best && <p className="limit-note">{meaning(best)}</p>}
      {targets && !best && !over && !session.temporary && <p className="limit-note">{tr("Niciun alt cont nu e liber acum.")}</p>}
      <Collapse open={open}>
        <div className="limit-list">
          {best?.keeps === 'full' && (
            <button type="button" className="limit-row" onClick={() => void go(best, 'brief')}>
              <span>{tr("{name}, cu un rezumat compact", { name: place(best) })}</span>
              <small>{tr("Consumă mai puțin decât recitirea întregii conversații")}</small>
            </button>
          )}
          {rest.map((t) => (
            <button type="button" className="limit-row" key={`${t.profileId}:${t.model}`} onClick={() => void go(t)}>
              <span>{place(t)}</span>
              <small>{meaning(t)}</small>
            </button>
          ))}
          <button
            type="button"
            className="limit-row limit-auto"
            role="switch"
            aria-checked={auto === true}
            onClick={() => {
              setAuto(!auto)
              void api.app.saveSettings({ limitAuto: !auto }).catch((err) => (setAuto(auto), toast(errMsg(err), true)))
            }}
          >
            <span>
              <i aria-hidden>{auto && <Check size={11} />}</i>
              {tr("De acum încolo continuă singur")}
            </span>
            <small>{tr("Doar pe conturi de la același furnizor sau pe cele bifate în Setări, niciodată pe o cheie plătită. Altfel, la resetare.")}</small>
          </button>
        </div>
      </Collapse>
    </section>
  )
}
