import { ProfileDot } from '../components/Chat'
import { ArrowUp, Check, CheckCheck, ChevronRight, CircleAlert, CircleHelp, Inbox as InboxIcon, Power, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { newsIds, type Inbox, type InboxEntry } from '@shared/inbox'
import { tr, trn } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { useInbox } from '../components/InboxBadge'
import { BranchButton } from '../components/MergePanel'
import { LimitStrip } from '../components/LimitStrip'
import { RequestCard } from '../components/RequestCard'
import { sendChat } from '../outbox'
import { api, basename, errMsg, resetIn, timeAgo, useStore } from '../store'
import { exitMs } from '../usePresence'

type Kind = 'asks' | 'stopped' | 'finished'
type Entry = InboxEntry<SessionMeta>

/** finished conversations drawn at first; the rest is one click away */
const CAP = 30

const seen = (ids: string[]): Promise<void> => api.sessions.seen(ids).catch((err) => useStore.getState().toast(errMsg(err), true))

/** What needs the user and what happened since they last looked, across every chat and account. */
export function InboxPage() {
  const box = useInbox()
  const [all, setAll] = useState(false)
  // "5 min" stays true while the page is open
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => !document.hidden && tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  const news = [...box.asks, ...box.stopped, ...box.finished]
  const empty = !news.length && !box.waiting.length
  const shown = all ? box.finished : box.finished.slice(0, CAP)
  return (
    <div className="page">
      <div className="page-inner narrow inbox">
        <h1 className="page-title">{tr("Te așteaptă")}</h1>
        <p className="lead">{tr("Ce cer conversațiile de la tine și ce au terminat de când te-ai uitat ultima dată, pe toate conturile.")}</p>
        {(news.length > 0 || box.running > 0) && (
          <div className="inbox-bar">
            {box.running > 0 && (
              <span className="faint small inbox-running">
                <span className="dot running" />
                {trn("{n} conversații lucrează acum", box.running, undefined, { one: "O conversație lucrează acum", many: "{n} de conversații lucrează acum" })}
              </span>
            )}
            <div className="spacer" />
            {news.length > 0 && (
              <button className="btn ghost small" title={tr("Aprobările și întrebările rămân până le răspunzi.")} onClick={() => void seen(newsIds(news))}>
                <CheckCheck size={14} /> {tr("Marchează tot ca văzut")}
              </button>
            )}
          </div>
        )}
        {empty && (
          <div className="card empty inbox-empty">
            <InboxIcon size={18} />
            <div>{tr("Nimic nu te așteaptă.")}</div>
            <div className="small">{tr("Aprobările, întrebările și ce termină conversațiile cât nu te uiți apar aici.")}</div>
          </div>
        )}
        <Waiting rows={box.waiting} />
        <Group title={tr("Cer o decizie")} count={box.asks.length}>
          {box.asks.map((e) => (
            <Row key={e.session.id} e={e} kind="asks" />
          ))}
        </Group>
        <Group title={tr("S-au oprit")} count={box.stopped.length}>
          {box.stopped.map((e) => (
            <Row key={e.session.id} e={e} kind="stopped" />
          ))}
        </Group>
        <Group title={tr("Gata între timp")} count={box.finished.length}>
          {shown.map((e) => (
            <Row key={e.session.id} e={e} kind="finished" />
          ))}
          {box.finished.length > shown.length && (
            <button type="button" className="session-more" onClick={() => setAll(true)}>
              {tr("Arată încă {n}", { n: box.finished.length - shown.length })}
            </button>
          )}
        </Group>
      </div>
    </div>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (!count) return null
  return (
    <section className="inbox-group" aria-label={title}>
      <h2 className="inbox-head">
        <span className="label">{title}</span>
        <span className="label">{count}</span>
      </h2>
      {children}
    </section>
  )
}

/** Approvals and questions, answered here with the very cards of the chat. */
function Waiting({ rows }: { rows: Inbox<SessionMeta>['waiting'] }) {
  const ref = useRef<HTMLDivElement>(null)
  const ids = rows.flatMap((r) => r.requests.map((q) => q.id)).join()
  const last = useRef(ids)
  // a card that leaves (answered here, on the phone or in the chat) moves the next one under the pointer: for a moment no click counts,
  // so the second click of a double click never approves something nobody read
  useLayoutEffect(() => {
    const el = ref.current
    if (last.current === ids) return
    last.current = ids
    if (!el) return
    el.inert = true
    const t = setTimeout(() => (el.inert = false), 500)
    return () => {
      clearTimeout(t)
      el.inert = false
    }
  }, [ids])
  return (
    <Group title={tr("Așteaptă răspunsul tău")} count={rows.length}>
      <div ref={ref}>
        {rows.map(({ session, requests }) => (
          <article className="inbox-ask" key={session.id}>
            <Title s={session} />
            {requests.map((r) => (
              <RequestCard key={r.id} sessionId={session.id} req={r} ownKeys />
            ))}
          </article>
        ))}
      </div>
    </Group>
  )
}

/** The conversation's name (opens it) and where it belongs. */
function Title({ s, at }: { s: SessionMeta; at?: number }) {
  const profile = useStore((st) => st.profiles.find((p) => p.id === s.profileId))
  const lead = useStore((st) => (s.parentId ? st.sessions.find((x) => x.id === s.parentId)?.title : undefined))
  const openSession = useStore((st) => st.openSession)
  return (
    <div className="inbox-title-row">
      <ProfileDot profile={profile} model={s.model} />
      <div className="inbox-names">
        <span className="inbox-title-line">
          <BranchButton s={s} />
          <button type="button" className="inbox-title" title={`${tr("Deschide conversația")}\n${s.cwd}`} onClick={() => void openSession(s.id)}>
            {s.title}
          </button>
        </span>
        <span className="faint small inbox-where">
          {[basename(s.cwd), profile?.name, lead && tr("pornită de „{title}”", { title: lead }), s.scheduled && tr("Programată"), at && timeAgo(at)].filter(Boolean).join(' · ')}
        </span>
      </div>
    </div>
  )
}

function Row({ e, kind }: { e: Entry; kind: Kind }) {
  const { session: s, outcome: o, kids } = e
  const [leaving, setLeaving] = useState(false)
  const [open, setOpen] = useState(false)
  const hide = (): void => {
    setLeaving(true)
    window.setTimeout(() => void seen(newsIds([e])).finally(() => setLeaving(false)), exitMs() + 20)
  }
  const atLimit = kind === 'stopped' && Boolean(s.limit)
  const Icon = kind === 'finished' ? Check : kind === 'asks' ? CircleHelp : o.end === 'cut' ? Power : CircleAlert
  return (
    <article className={`inbox-row ${kind}`} data-state={leaving ? 'closed' : 'open'}>
      <div className="inbox-top">
        <Title s={s} at={o.at} />
        <button type="button" className="btn ghost small icon inbox-x" title={tr("Marchează ca văzută")} aria-label={tr("Marchează ca văzută")} onClick={hide}>
          <X size={14} />
        </button>
      </div>
      {/* stopped by a usage limit: the chat's own card, with its ways to go on */}
      {atLimit && <LimitStrip session={s} />}
      {!atLimit && <div className="inbox-say">
        <Icon size={14} className="inbox-icon" aria-hidden />
        <div className="inbox-text">
          {kind === 'stopped' ? <Stopped s={s} o={o} /> : <span dir="auto">{(kind === 'asks' && o.asks) || s.lastSnippet || tr("Gata")}</span>}
        </div>
      </div>}
      {(o.files || kids.length > 0) && (
        <div className="inbox-facts">
          {o.files ? <Files s={s} o={o} /> : null}
          {kids.length > 0 && (
            <button type="button" className="inbox-fact" aria-expanded={open} onClick={() => setOpen(!open)}>
              <ChevronRight size={12} className="inbox-chev" />
              {trn("{n} sesiuni terminate", kids.length, undefined, { one: "O sesiune terminată", many: "{n} de sesiuni terminate" })}
            </button>
          )}
        </div>
      )}
      {open && (
        <div className="inbox-kids">
          {kids.map((k) => (
            <Kid key={k.id} s={k} />
          ))}
        </div>
      )}
      {kind !== 'finished' && !atLimit && <Reply s={s} hint={kind === 'asks' ? tr("Răspunde aici...") : tr("Scrie ca să continue...")} />}
    </article>
  )
}

function Stopped({ s, o }: { s: SessionMeta; o: Entry['outcome'] }) {
  const full = useStore((st) => st.limits[s.profileId]?.windows.find((w) => w.usedPercent >= 99 && w.resetsAt && w.resetsAt > Date.now()))
  const head = o.end === 'limit' ? tr("Limita contului a fost atinsă") : o.end === 'cut' ? tr("Jolty s-a închis în timp ce lucra") : tr("S-a oprit cu o eroare")
  return (
    <>
      <span className="inbox-why">{o.end === 'limit' && full ? `${head}, ${resetIn(full.resetsAt)}` : head}</span>
      {o.why && (
        <span className="faint small inbox-detail" title={o.why} dir="auto">
          {o.why}
        </span>
      )}
    </>
  )
}

/** The files changed since the user last looked; a click opens the chat with its Changes. */
function Files({ s, o }: { s: SessionMeta; o: Entry['outcome'] }) {
  const more = (o.files ?? 0) - (o.names?.length ?? 0)
  return (
    <button
      type="button"
      className="inbox-fact"
      title={[tr("Vezi modificările"), ...(o.names ?? []), ...(more > 0 ? [`+${more}`] : [])].join('\n')}
      onClick={() => {
        useStore.getState().setLiveOpen(true)
        void useStore.getState().openSession(s.id)
      }}
    >
      {trn("{n} fișiere modificate", o.files ?? 0, undefined, { one: "Un fișier modificat", many: "{n} de fișiere modificate" })}
      <b className="plus">+{o.add ?? 0}</b>
      <b className="minus">-{o.del ?? 0}</b>
    </button>
  )
}

function Kid({ s }: { s: SessionMeta }) {
  const o = useStore((st) => st.outcomes[s.id])
  const openSession = useStore((st) => st.openSession)
  return (
    <div className="inbox-kid">
      <BranchButton s={s} />
      <button type="button" className="inbox-kid-title" title={s.lastSnippet} onClick={() => void openSession(s.id)}>
        {s.title}
      </button>
      {o?.files ? <Files s={s} o={o} /> : null}
    </div>
  )
}

/** One line back to the chat, sent like any message of the user. */
function Reply({ s, hint }: { s: SessionMeta; hint: string }) {
  const [text, setText] = useState('')
  const busy = useRef(false)
  const send = async (): Promise<void> => {
    if (!text.trim() || busy.current) return
    busy.current = true
    // the row leaves as the chat starts to work; a message that could not go waits in the chat, with "send again"
    if (await sendChat(s.id, text.trim())) setText('')
    busy.current = false
  }
  return (
    <form
      className="inbox-reply"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <input className="input" dir="auto" value={text} placeholder={hint} aria-label={hint} enterKeyHint="send" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.nativeEvent.isComposing && e.preventDefault()} />
      <button type="submit" className="btn icon" disabled={!text.trim()} title={tr("Trimite")} aria-label={tr("Trimite")}>
        <ArrowUp size={15} />
      </button>
    </form>
  )
}
