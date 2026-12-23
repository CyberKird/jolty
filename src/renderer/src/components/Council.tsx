// "Ask another model" on an answer: the button in the message's row opens the choice of one or two models (CouncilPicker.tsx),
// and this card under the answer shows what they said, side by side where there is room and as tabs where there is not, with where
// they disagree and one click to go on from any of them. Everything comes with the message (ChatItem.council), so a phone and
// another window show the same.
import { Check, CornerDownRight, Plus, RotateCcw, Scale, Square, Undo2 } from 'lucide-react'
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { COUNCIL_MAX, nameNote, pendingPick, sumUsage, type Council, type CouncilAnswer, type CouncilUsage } from '@shared/council'
import { dateLocale, tr } from '@shared/i18n'
import type { ChatItem, SessionMeta } from '@shared/types'
import { plainDashes, Markdown } from './Rich'
import { api, errMsg, fmtTokens, fmtUsd, useStore } from '../store'
import { CopyButton } from './CopyField'
import { Spin } from './Spin'
import './council.css'

/** the answer whose models are being chosen */
export const useCouncilOpen = create<{ at?: { sessionId: string; itemId: string } }>(() => ({}))
export const openCouncil = (itemId: string): void => {
  const sessionId = useStore.getState().activeId
  if (sessionId) useCouncilOpen.setState({ at: { sessionId, itemId } })
}

export const councilHint = (): string => tr("Întreabă alt model: aceeași întrebare, răspunsurile unul lângă altul")

/** The button in the action row of an answer. */
export function CouncilButton({ id }: { id: string }) {
  return (
    <button type="button" className="cp cp-council" aria-label={tr("Întreabă alt model")} title={councilHint()} onClick={() => openCouncil(id)}>
      <Scale size={13} aria-hidden />
    </button>
  )
}

const fail = (err: unknown): void => useStore.getState().toast(errMsg(err), true)
const comma = (s: string): string => ((1.5).toLocaleString(dateLocale()).includes(',') ? s.replace('.', ',') : s)
const count = (n: number): string => comma(fmtTokens(n))

function usageText(u: CouncilUsage): string {
  const sent = count(u.in + u.cached)
  const made = count(u.out)
  return [
    u.rough ? tr("~{sent} tokeni trimiși, ~{made} generați", { sent, made }) : tr("{sent} tokeni trimiși, {made} generați", { sent, made }),
    u.costUsd ? tr("≈ {usd} la prețuri API", { usd: fmtUsd(u.costUsd) }) : ''
  ].filter(Boolean).join(' · ')
}

const seconds = (ms: number): string => (ms < 60e3 ? tr("{n} s", { n: Math.max(1, Math.round(ms / 1000)) }) : tr("{m} min {s} s", { m: Math.floor(ms / 60e3), s: Math.floor((ms % 60e3) / 1000) }))

/** two answers of the same model are told apart by the account or by their number */
function namesOf(answers: CouncilAnswer[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const a of answers) {
    const twins = answers.filter((x) => x.label === a.label)
    const same = twins.filter((x) => x.profile === a.profile)
    out.set(a.id, `${a.label}${same.length < twins.length ? ` · ${a.profile}` : ''}${same.length > 1 ? ` (${same.indexOf(a) + 1})` : ''}`)
  }
  return out
}

/** A long answer shows its start; the rest is one click away. */
function Fold({ children, dep }: { children: React.ReactNode; dep: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const look = (): void => setLong(el.scrollHeight > 440)
    look()
    // the width decides how tall the text is (the window, the side chat, a phone turned around)
    const ro = new ResizeObserver(look)
    ro.observe(el)
    return () => ro.disconnect()
  }, [dep])
  return (
    <>
      <div ref={box} className={`council-text ${long && !open ? 'cut' : ''}`}>{children}</div>
      {long && (
        <button type="button" className="fold-btn council-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? tr("Restrânge") : tr("Arată tot răspunsul")}
        </button>
      )}
    </>
  )
}

function AnswerPanel({ sessionId, itemId, a, name, council, tabbed, labelledBy, id }: { sessionId: string; itemId: string; a: CouncilAnswer; name: string; council: Council; tabbed: boolean; labelledBy?: string; id: string }) {
  const [busy, setBusy] = useState(false)
  const picked = council.pick === a.id
  const act = (p: Promise<unknown>): void => {
    setBusy(true)
    void p.catch(fail).finally(() => setBusy(false))
  }
  const choose = (): void =>
    act(
      api.sessions.councilPick(sessionId, itemId, picked ? undefined : a.id).then(() => {
        // the next thing to do is write; on a phone the keyboard would cover what was just chosen
        if (!picked && !document.documentElement.classList.contains('remote')) document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus({ preventScroll: true })
      })
    )
  return (
    <div className={`council-answer ${picked ? 'picked' : ''}`} data-status={a.status} id={id} role={tabbed ? 'tabpanel' : 'group'} aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : name}>
      <div className="council-who">
        <span className="dot" style={{ width: 7, height: 7, background: a.color }} />
        <b title={name}>{name}</b>
        <span className="council-from" title={a.company ? tr("Textul a ajuns la {company}", { company: a.company }) : tr("Textul a rămas pe acest PC")}>
          {a.company || tr("pe acest PC")} · {a.profile}
        </span>
        {a.status === 'done' && <CopyButton label={tr("Copiază răspunsul")} said={tr("Răspuns copiat")} get={() => plainDashes(a.text || '')} />}
      </div>
      {a.status === 'running' && (
        <div className="council-wait" role="status">
          <Spin size={14} />
          <span>{tr("Răspunde la aceeași întrebare…")}</span>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => act(api.sessions.councilStop(sessionId, itemId, a.id))} title={tr("Oprește acest răspuns")}>
            <Square size={11} fill="currentColor" aria-hidden /> {tr("Oprește")}
          </button>
        </div>
      )}
      {(a.status === 'error' || a.status === 'stopped') && (
        <div className={`council-wait ${a.status}`} role={a.status === 'error' ? 'alert' : undefined}>
          <span>{a.status === 'stopped' ? tr("Oprit înainte să răspundă.") : tr("Nu a răspuns: {error}", { error: a.error || '?' })}</span>
          <button type="button" className="btn small" disabled={busy} onClick={() => act(api.sessions.councilAsk(sessionId, itemId, { picks: [{ profileId: a.profileId, model: a.model }] }))} title={tr("Trimite din nou aceeași întrebare la {name}", { name })}>
            <RotateCcw size={12} aria-hidden /> {tr("Încearcă din nou")}
          </button>
        </div>
      )}
      {a.status === 'done' && (
        <>
          {a.blind ? <p className="council-blind">{tr("Nu a văzut imaginile din întrebare.")}</p> : null}
          {a.left?.length ? <p className="council-blind">{tr("Nu a primit {names}: nu mai încăpea în mesaj.", { names: a.left.join(', ') })}</p> : null}
          <Fold dep={a.text || ''}>
            <Markdown text={a.text || ''} />
          </Fold>
          <div className="council-acts">
            <button type="button" className="btn small" disabled={busy} onClick={choose} title={picked ? tr("Conversația continuă din nou de la răspunsul inițial") : tr("Conversația pornește de la acest răspuns: modelul ei îl primește odată cu următorul tău mesaj")}>
              {picked ? <Undo2 size={12} aria-hidden /> : <CornerDownRight size={12} aria-hidden />}
              {picked ? tr("Înapoi la răspunsul inițial") : tr("Continuă cu acest răspuns")}
            </button>
            {picked && (
              <span className="council-on" role="status">
                <Check size={13} aria-hidden /> {tr("Conversația continuă de aici")}
              </span>
            )}
          </div>
        </>
      )}
      {(a.usage || a.ms) && a.status !== 'running' ? (
        <div className="council-use" title={tr("Cât a consumat acest răspuns din contul {profile}", { profile: a.profile })}>
          {[a.ms ? seconds(a.ms) : '', a.usage ? usageText(a.usage) : ''].filter(Boolean).join(' · ')}
        </div>
      ) : null}
    </div>
  )
}

const VERDICT = { same: tr("De acord"), partly: tr("Parțial de acord"), different: tr("Nu sunt de acord") }

function Note({ sessionId, itemId, council, names }: { sessionId: string; itemId: string; council: Council; names: Map<string, string> }) {
  const n = council.note
  const text = useMemo(() => (n?.text ? nameNote(n.text, tr("Răspunsul inițial"), n.of.map((id) => names.get(id) || '')) : ''), [n, names])
  if (!n) return null
  const by = names.get(n.by) || ''
  if (n.status === 'running') {
    return (
      <div className="council-note" role="status">
        <span className="council-wait"><Spin size={13} /> <span>{tr("{name} compară răspunsurile…", { name: by })}</span></span>
      </div>
    )
  }
  if (n.status === 'error') {
    return (
      <div className="council-note">
        <span className="council-wait error">
          <span>{tr("Comparația nu a mers: {error}", { error: n.error || '?' })}</span>
          <button type="button" className="btn ghost small" onClick={() => void api.sessions.councilCompare(sessionId, itemId).catch(fail)} title={tr("Compară din nou răspunsurile")}>
            <RotateCcw size={12} aria-hidden /> {tr("Încearcă din nou")}
          </button>
        </span>
      </div>
    )
  }
  return (
    <div className="council-note" data-verdict={n.verdict}>
      {n.verdict && <span className="council-verdict">{VERDICT[n.verdict]}</span>}
      <Markdown text={text} />
      <p className="council-fine">{tr("Comparație scrisă de {name}, care a dat și unul dintre răspunsuri. Poate greși.", { name: by })}</p>
    </div>
  )
}

/** Two answers fit side by side from this width of the card on. */
const WIDE = 680

export const CouncilCard = memo(function CouncilCard({ sessionId, itemId, council }: { sessionId: string; itemId: string; council: Council }) {
  const { answers } = council
  const box = useRef<HTMLElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const uid = useId()
  const [wide, setWide] = useState(true)
  const [tab, setTab] = useState<string>()
  const names = useMemo(() => namesOf(answers), [answers])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const look = (): void => setWide(el.clientWidth >= WIDE)
    look()
    const ro = new ResizeObserver(look)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // answers that come in while the reader is here must not make the chat run to its end under them
  const running = answers.some((a) => a.status === 'running')
  useEffect(() => {
    if (running) box.current?.dispatchEvent(new Event('jolty:hold', { bubbles: true }))
  }, [running])
  if (!answers.length) return null
  const columns = answers.length === 1 || (answers.length === 2 && wide)
  // the newest answers are what the user just asked for
  const at = answers.find((a) => a.id === tab) ?? answers.find((a) => a.id === council.pick) ?? answers[Math.max(0, answers.length - 2)]
  const total = answers.length > 1 || council.note?.usage ? sumUsage([...answers.map((a) => a.usage), council.note?.usage]) : undefined
  const full = answers.length >= COUNCIL_MAX
  const onKey = (e: React.KeyboardEvent): void => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = answers[(answers.indexOf(at) + (rtl ? -step : step) + answers.length) % answers.length]
    setTab(next.id)
    tabs.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus()
  }
  return (
    <section ref={box} className="council" aria-label={tr("Răspunsuri de la alte modele")}>
      <div className="council-head">
        <Scale size={14} aria-hidden />
        <span className="council-title">{tr("Alte modele, aceeași întrebare")}</span>
        <div className="spacer" />
        <button type="button" className="btn ghost small" disabled={full} onClick={() => useCouncilOpen.setState({ at: { sessionId, itemId } })} title={full ? tr("Sunt deja {n} răspunsuri sub acest mesaj, mai mult nu încape.", { n: answers.length }) : councilHint()}>
          <Plus size={13} aria-hidden /> {tr("Încă un model")}
        </button>
      </div>
      {!running && <Note sessionId={sessionId} itemId={itemId} council={council} names={names} />}
      {!columns && (
        <div className="council-tabs" role="tablist" aria-label={tr("Răspunsuri de la alte modele")} ref={tabs} onKeyDown={onKey}>
          {answers.map((a) => (
            <button key={a.id} type="button" role="tab" id={`${uid}t${a.id}`} data-tab={a.id} aria-selected={a.id === at.id} aria-controls={`${uid}p${a.id}`} tabIndex={a.id === at.id ? 0 : -1} className="council-tab" onClick={() => setTab(a.id)} title={names.get(a.id)}>
              {a.status === 'running' ? <Spin size={11} /> : <span className="dot" style={{ width: 7, height: 7, background: a.color }} />}
              <span className="ellipsis">{names.get(a.id)}</span>
              {council.pick === a.id && <Check size={12} aria-label={tr("Conversația continuă de aici")} />}
            </button>
          ))}
        </div>
      )}
      <div className={`council-answers ${columns && answers.length === 2 ? 'two' : ''}`}>
        {(columns ? answers : [at]).map((a) => (
          <AnswerPanel key={a.id} sessionId={sessionId} itemId={itemId} a={a} name={names.get(a.id) || a.label} council={council} tabbed={!columns} id={`${uid}p${a.id}`} labelledBy={columns ? undefined : `${uid}t${a.id}`} />
        ))}
      </div>
      {total && !running && council.note?.status !== 'running' && (
        <div className="council-total" title={tr("Răspunsurile de mai sus și comparația, împreună. Apar și în pagina de consum.")}>
          {tr("În total, cu tot cu comparația: {usage}", { usage: usageText(total) })}
        </div>
      )}
    </section>
  )
})

/** Above the message box while a chosen answer waits to go out with the next message. */
export function CouncilStrip({ session, items }: { session: SessionMeta; items: ChatItem[] }) {
  const waits = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]
      if (it.kind !== 'assistant' || !it.council) continue
      const p = pendingPick(it.council, items)
      if (p?.pick) return { itemId: it.id, name: namesOf(it.council.answers).get(p.pick.id) || p.pick.label }
    }
    return undefined
  }, [items])
  if (!waits) return null
  return (
    <div className="council-strip" role="status">
      <CornerDownRight size={13} aria-hidden />
      <span>{tr("Următorul tău mesaj pornește de la răspunsul lui {name}.", { name: waits.name })}</span>
      <button type="button" className="btn ghost small" onClick={() => void api.sessions.councilPick(session.id, waits.itemId).catch(fail)} title={tr("Conversația continuă din nou de la răspunsul inițial")}>
        {tr("Renunță")}
      </button>
    </div>
  )
}
