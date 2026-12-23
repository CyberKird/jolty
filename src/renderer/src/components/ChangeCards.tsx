import { ArrowRight, Check, ShieldAlert, Undo2, Wand2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ChangeAsk, ConfigEngine, ModelChange } from '@shared/model-access'
import { isSettingKey, SETTINGS, showValue } from '@shared/settings-registry'
import type { PermissionDecision } from '@shared/types'
import { tr } from '@shared/i18n'
import { Spin } from './Spin'
import { undoChange, useChanges } from './useChanges'
import './model-access.css'

const ENGINES: Record<ConfigEngine, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', hermes: 'Hermes' }

/** What a change is about, as the Settings page would call it. */
export function changeLabel(c: Pick<ModelChange, 'kind' | 'key' | 'engine' | 'name'>): string {
  if (c.kind === 'setting') return isSettingKey(c.key) ? SETTINGS[c.key].label() : c.key
  if (c.kind === 'engine') return `${c.engine ? ENGINES[c.engine] : ''}: ${c.key}`
  const name = c.name ?? ''
  switch (c.key) {
    case 'rename_chat': return tr("Redenumește conversația „{name}”", { name })
    case 'pin_chat': return tr("Fixează conversația „{name}”", { name })
    case 'archive_chat': return tr("Arhivează conversația „{name}”", { name })
    case 'delete_chat': return tr("Șterge conversația „{name}”", { name })
    case 'schedule': return tr("Schimbă sarcina programată „{name}”", { name })
    case 'run_task': return tr("Pornește acum sarcina „{name}”", { name })
    case 'clean_disk': return tr("Curăță {name} de pe disc", { name })
    default: return c.key
  }
}

/** From what, to what; a deletion or a cleanup has no before. */
function Values({ c }: { c: Pick<ModelChange, 'kind' | 'key' | 'from' | 'to'> }) {
  if (c.from === undefined && c.to === undefined && c.kind === 'app') return null
  if (c.key === 'clean_disk' && Array.isArray(c.to)) return <pre className="chg-value">{c.to.join('\n')}</pre>
  const show = (v: unknown): string => (c.kind === 'engine' && v !== undefined && typeof v !== 'string' ? JSON.stringify(v, null, 1) : c.kind !== 'setting' && v === undefined ? tr("nesetat") : showValue(c.kind === 'setting' ? c.key : '', v))
  return (
    <div className="chg-values">
      <pre className="chg-value">{show(c.from)}</pre>
      <ArrowRight size={14} className="chg-arrow" aria-label={tr("devine")} />
      <pre className="chg-value to">{show(c.to)}</pre>
    </div>
  )
}

/** A card that comes up under the pointer is not a yes: the button takes a click only after it could be read. */
const READ_MS = 700

/** A change that needs the user's own click (main/model-changes.ts). Everything the model says is marked as its words. */
export function ChangeAskCard({ ask, leaving, onDecide }: { ask: ChangeAsk; leaving: boolean; onDecide: (d: PermissionDecision) => void }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), READ_MS)
    return () => window.clearTimeout(t)
  }, [])
  const away = Boolean(ask.pcOnly) && document.documentElement.classList.contains('remote')
  const title = ask.kind === 'setting' ? tr("Modelul cere să schimbe o setare") : ask.kind === 'engine' ? tr("Modelul cere să schimbe configurarea unui motor") : tr("Modelul cere acordul tău")
  return (
    <div className="permission chg-ask" data-state={leaving ? 'closed' : 'open'} role="alertdialog" aria-label={title}>
      <div className="chg-head">
        <ShieldAlert size={16} color="var(--volt)" aria-hidden />
        <b>{title}</b>
      </div>
      <div className="chg-what">{changeLabel(ask)}</div>
      {ask.file && <div className="chg-file mono" title={ask.file}>{ask.file}</div>}
      <Values c={ask} />
      {ask.reason && <p className="chg-reason">{tr("Modelul spune: „{reason}”", { reason: ask.reason })}</p>}
      {ask.risky && <p className="chg-risk">{tr("Poate rula programe, poate slăbi o protecție sau poate trimite date în altă parte. Permite doar dacă recunoști exact ce scrie mai sus.")}</p>}
      <p className="chg-note">{away ? tr("Această aprobare se dă doar de la PC.") : tr("Permite doar dacă tu ai cerut asta. O pagină sau un fișier citit de model nu poate cere în locul tău.")}</p>
      <div className="chg-buttons">
        {!away && (
          <button className="btn primary" disabled={!ready || leaving} onClick={() => onDecide('allow')} title={tr("Se aplică acum și rămâne în lista de schimbări")}>
            {tr("Permite schimbarea")}
          </button>
        )}
        <button className="btn ghost danger" disabled={leaving} onClick={() => onDecide('deny')} title={tr("Rămâne totul cum e")}>
          {tr("Refuză")}
        </button>
      </div>
    </div>
  )
}

export function UndoButton({ c }: { c: ModelChange }) {
  const [busy, setBusy] = useState(false)
  if (c.undoneAt)
    return (
      <span className="chg-undone">
        <Check size={13} aria-hidden /> {tr("Anulată")}
      </span>
    )
  if (c.final) return null
  return (
    <button
      className="btn small chg-undo"
      disabled={busy}
      title={tr("Pune la loc ce era înainte")}
      onClick={() => {
        setBusy(true)
        void undoChange(c.id).finally(() => setBusy(false))
      }}
    >
      {busy ? <Spin size={13} /> : <Undo2 size={13} aria-hidden />} {tr("Anulează")}
    </button>
  )
}

/** The line in the chat after a change: what it was, what it is, and the way back. */
export function ChangeCard({ change, text }: { change: string; text: string }) {
  const c = useChanges()?.find((x) => x.id === change)
  return (
    <div className={`msg-notice info chg-line ${c?.undoneAt ? 'undone' : ''}`}>
      <Wand2 size={14} color="var(--volt)" aria-hidden />
      <span className="chg-text" title={c?.reason}>{text}</span>
      {c && <UndoButton c={c} />}
    </div>
  )
}

/** One row of the list in Settings. */
export function ChangeRow({ c, when }: { c: ModelChange; when: string }) {
  return (
    <li className={`chg-row ${c.undoneAt ? 'undone' : ''}`}>
      <div className="chg-row-main">
        <b>{changeLabel(c)}</b>
        <Values c={c} />
        <span className="faint small chg-meta">
          {[when, c.chat && tr("în „{chat}”", { chat: c.chat }), c.approved && tr("cu acordul tău")].filter(Boolean).join(' · ')}
        </span>
      </div>
      <UndoButton c={c} />
    </li>
  )
}
