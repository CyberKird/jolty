// The choice behind "Ask another model": one or two models of the user's accounts (what was chosen last time is ticked, nothing
// else ever is), what would go out, file by file, and who receives it. A company that never got a question from here is named in
// a notice and in the button itself before anything is sent.
import { Check, FileText, Search, ShieldAlert, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { modelRow } from '@shared/claude-models'
import { companyOf, COUNCIL_PICKS, samePick, type CouncilDraft, type CouncilPick } from '@shared/council'
import { modelScore } from '@shared/scores'
import { tr, trn } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { api, errMsg, fmtTokens, useStore } from '../store'
import { useExitClose } from '../usePresence'
import { useCouncilOpen } from './Council'
import { PrivacyMark, UncensoredMark, useAllModels } from './ModelPicker'
import { Spin } from './Spin'

const WHY = { secret: tr("conține secrete"), outside: tr("e în afara proiectului"), big: tr("e prea mare"), other: tr("nu e text") }

export function CouncilPicker({ session }: { session: SessionMeta }) {
  const at = useCouncilOpen((s) => s.at)
  if (!at || at.sessionId !== session.id) return null
  return createPortal(<Sheet key={at.itemId} session={session} itemId={at.itemId} />, document.body)
}

function Sheet({ session, itemId }: { session: SessionMeta; itemId: string }) {
  const { state, close } = useExitClose(() => useCouncilOpen.setState({ at: undefined }))
  const all = useStore((s) => s.profiles)
  const profiles = useMemo(() => all.filter((p) => p.engine !== 'hermes'), [all])
  const groups = useAllModels(profiles)
  const [draft, setDraft] = useState<CouncilDraft>()
  const [picks, setPicks] = useState<CouncilPick[]>([])
  const [without, setWithout] = useState<string[]>([])
  const [find, setFind] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    api.sessions
      .councilDraft(session.id, itemId)
      .then((d) => {
        if (!alive) return
        setDraft(d)
        // only what the user chose last time
        setPicks((now) => (now.length ? now : d.picks))
      })
      .catch((err) => alive && setError(errMsg(err)))
    return () => {
      alive = false
    }
  }, [session.id, itemId])

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      } else if (e.key === 'Tab') {
        // the page behind stays out of reach while the choice is open
        const stops = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), summary') || [])].filter((x) => x.offsetParent)
        const first = stops[0]
        const last = stops[stops.length - 1]
        const now = document.activeElement
        if (e.shiftKey ? now === first || now === box.current : now === last) {
          e.preventDefault()
          ;(e.shiftKey ? last : first)?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (was?.isConnected) was.focus({ preventScroll: true })
    }
  }, [close])

  // a model that left the list since the last time cannot be asked, and its tick would be nowhere to see
  const usable = picks.filter((p) => {
    const g = groups.find((x) => x.profile.id === p.profileId)
    if (!g || g.error) return false
    return g.loading || (p.model ? g.models.some((m) => m.id === p.model) : g.profile.engine === 'gemini' && !g.models.length)
  })
  const loading = groups.some((g) => g.loading)
  const toggle = (p: CouncilPick): void => {
    setError(undefined)
    // a third tick takes the place of the older of the two
    setPicks(usable.some((x) => samePick(x, p)) ? usable.filter((x) => !samePick(x, p)) : [...usable, p].slice(-COUNCIL_PICKS))
  }
  const receive = [...new Set(usable.map((p) => companyOf(profiles.find((x) => x.id === p.profileId)!, p.model)))].filter(Boolean)
  const fresh = draft ? receive.filter((c) => !draft.told.includes(c)) : []
  const files = draft?.files.filter((f) => !without.includes(f.name)) ?? []
  const tokens = (draft?.tokens ?? 0) + files.reduce((n, f) => n + f.tokens, 0)
  const total = groups.reduce((n, g) => n + g.models.length, 0)
  const q = find.trim().toLowerCase()

  const send = async (): Promise<void> => {
    if (!usable.length || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await api.sessions.councilAsk(session.id, itemId, { picks: usable, without, agreed: fresh })
      close()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const option = (p: CouncilPick, label: string, marks?: React.ReactNode, tip?: string): React.ReactNode => {
    const on = usable.some((x) => samePick(x, p))
    return (
      <button key={p.model || 'page'} type="button" role="checkbox" aria-checked={on} className={`picker-opt council-opt ${on ? 'on' : ''}`} onClick={() => toggle(p)} title={tip}>
        <span className="council-box" aria-hidden>{on && <Check size={11} strokeWidth={3} />}</span>
        <span className="picker-opt-name">
          {label}
          {marks}
        </span>
      </button>
    )
  }

  return (
    <div className="modal-back council-back" data-state={state} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal council-modal" role="dialog" aria-modal="true" aria-labelledby="council-title" tabIndex={-1} ref={box}>
        <div className="council-top">
          <h2 id="council-title" className="modal-title">{tr("Întreabă alt model")}</h2>
          <button type="button" className="btn ghost small icon" onClick={close} title={tr("Închide")} aria-label={tr("Închide")}>
            <X size={15} />
          </button>
        </div>
        <p className="council-lead">{tr("Alege unul sau două. Primesc aceeași întrebare și doar răspund: nu pot deschide sau schimba fișiere.")}</p>
        {draft && <p className="council-question" title={draft.question}>{draft.question}</p>}
        {total > 12 && (
          <label className="council-find">
            <Search size={13} aria-hidden />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={tr("Caută un model")} aria-label={tr("Caută un model")} />
          </label>
        )}
        <div className="council-list" role="group" aria-label={tr("Modele")}>
          {groups.map((g) => {
            const row = `${g.profile.name} ${companyOf(g.profile)}`.toLowerCase()
            const models = g.models.filter((m) => !m.id.includes('[') && (!q || `${m.id} ${m.label} ${row}`.toLowerCase().includes(q)))
            // Gemini's list is read from its page, once: until then the page answers with the model it is on
            const page = g.profile.engine === 'gemini' && !g.loading && !g.error && !g.models.length
            if (q && !models.length && !(page && row.includes(q))) return null
            return (
              <div className="picker-group" key={g.profile.id}>
                <div className="picker-group-head">
                  <span className="dot" style={{ width: 6, height: 6, background: g.profile.color }} />
                  <span className="ellipsis">{g.profile.name}</span>
                  <span className="picker-engine">{companyOf(g.profile) || tr("pe acest PC")}</span>
                </div>
                {g.loading && <div className="picker-empty">{tr("Se încarcă…")}</div>}
                {g.error && <div className="picker-empty">{tr("Neconectat. Intră în Conturi și chei.")}</div>}
                {page && option({ profileId: g.profile.id }, tr("Modelul ales în pagina Gemini"))}
                {models.map((m) => {
                  const sc = modelScore(g.profile, m)
                  const here = g.profile.id === session.profileId && m.id === modelRow(g.models, session.model)?.id
                  return option(
                    { profileId: g.profile.id, model: m.id },
                    m.label,
                    <>
                      <UncensoredMark id={m.id} />
                      <PrivacyMark privacy={g.privacy?.[m.id]} />
                      {sc && (
                        <span className={`picker-score ${sc.measured ? 'est' : sc.iq >= 45 ? 'hi' : sc.iq < 25 ? 'lo' : ''}`} title={tr("Inteligența modelului (Artificial Analysis)")}>
                          {sc.measured ? `~${sc.iq}` : sc.iq}
                        </span>
                      )}
                      {here && <span className="council-here">{tr("modelul conversației")}</span>}
                    </>,
                    m.description || m.tip
                  )
                })}
              </div>
            )
          })}
        </div>
        {picks.length > usable.length && !loading && <p className="council-lost">{tr("Un model ales data trecută nu mai e disponibil. Alege altul.")}</p>}

        {!draft && !error && (
          <p className="council-lead">
            <Spin size={13} /> {tr("Pregătesc ce ar pleca…")}
          </p>
        )}
        {draft && (
          <details className="council-out">
            <summary>
              {tr("Ce pleacă: ~{n} tokeni la fiecare model", { n: fmtTokens(tokens) })}
              <span className="council-parts">
                {[
                  tr("întrebarea"),
                  draft.messages ? trn("{n} mesaje dinainte", draft.messages, undefined, { one: "un mesaj dinainte", many: "{n} de mesaje dinainte" }) : '',
                  files.length ? trn("{n} fișiere din proiect", files.length, undefined, { one: "un fișier din proiect", many: "{n} de fișiere din proiect" }) : '',
                  draft.images ? trn("{n} imagini", draft.images, undefined, { one: "o imagine", many: "{n} de imagini" }) : ''
                ].filter(Boolean).join(', ')}
              </span>
            </summary>
            <div className="council-files">
              {draft.files.map((f) => (
                <label key={f.name}>
                  <input type="checkbox" checked={!without.includes(f.name)} onChange={(e) => setWithout(e.target.checked ? without.filter((x) => x !== f.name) : [...without, f.name])} />
                  <FileText size={12} aria-hidden />
                  <span className="mono ellipsis" title={f.name}>{f.name}</span>
                  <span className="council-size">~{fmtTokens(f.tokens)}</span>
                  {f.changed && <span className="council-here" title={tr("Primul răspuns l-a modificat. Celelalte modele îl primesc așa cum e acum.")}>{tr("modificat")}</span>}
                </label>
              ))}
              {draft.skipped.map((f, i) => (
                <p key={`${f.name}${i}`}>
                  <span className="mono">{f.name}</span>: {tr("nu pleacă, {why}", { why: WHY[f.why] })}
                </p>
              ))}
              {draft.attached.length > 0 && <p>{tr("Fișierele atașate de tine nu pleacă, modelele află doar numele lor: {names}", { names: draft.attached.join(', ') })}</p>}
              {draft.hidden > 0 && <p>{trn("{n} chei sau parole sunt scoase din text înainte.", draft.hidden, undefined, { one: "O cheie sau o parolă este scoasă din text înainte.", many: "{n} de chei sau parole sunt scoase din text înainte." })}</p>}
              <p>{tr("După ce răspund, primul model ales primește și răspunsurile, ca să spună unde diferă. Consumul e pe conturile tale.")}</p>
            </div>
          </details>
        )}

        <div className={`council-company ${fresh.length ? 'fresh' : ''}`} role={fresh.length ? 'alert' : 'status'}>
          {fresh.length > 0 && <ShieldAlert size={16} aria-hidden />}
          <span>
            {fresh.length
              ? tr("Prima dată când trimiți de aici la {company}. Primește întrebarea, rezumatul conversației, fișierele de mai sus și răspunsurile de comparat. Data viitoare nu te mai întreb.", { company: fresh.join(', ') })
              : receive.length
                ? tr("Textul ajunge la: {company}.", { company: receive.join(', ') })
                : usable.length
                  ? tr("Textul rămâne pe acest PC.")
                  : tr("Încă nu pleacă nimic. Aici scrie cine primește textul.")}
          </span>
        </div>
        {error && <p className="council-error" role="alert">{error}</p>}
        <div className="council-foot">
          <button type="button" className="btn ghost" onClick={close}>{tr("Anulează")}</button>
          <button type="button" className="btn primary" disabled={!usable.length || !draft || busy} onClick={() => void send()}>
            {busy && <Spin size={13} />}
            {fresh.length ? tr("De acord, trimite la {company}", { company: fresh.join(', ') }) : tr("Întreabă")}
          </button>
        </div>
      </div>
    </div>
  )
}
