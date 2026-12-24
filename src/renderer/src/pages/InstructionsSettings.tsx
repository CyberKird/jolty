import { ScrollText } from 'lucide-react'
import { useState } from 'react'
import { cleanInstructions, INSTRUCTIONS_MAX } from '@shared/global-instructions'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { api, errMsg, useStore } from '../store'

/** What the user wants every model to follow, in every conversation: one text, saved with its own button. */
export function InstructionsSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const kept = s.globalInstructions ?? ''
  // undefined: nothing typed, so the box follows what is saved (a model with your yes, or a phone, may change it meanwhile)
  const [draft, setDraft] = useState<string>()
  const [busy, setBusy] = useState(false)
  const text = draft ?? kept
  const changed = (cleanInstructions(text) ?? '') !== kept
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      setS(await api.app.saveSettings({ globalInstructions: text }))
      setDraft(undefined)
      useStore.getState().toast(tr("Instrucțiuni salvate. Se aplică de la următorul mesaj, în toate conversațiile."))
    } catch (e) {
      useStore.getState().toast(errMsg(e), true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <ScrollText size={16} color="var(--volt)" />
        <b id="instr-title">{tr("Instrucțiuni pentru toate conversațiile")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }} id="instr-hint">
        {tr("Scrie o dată cum vrei să lucreze modelele: Jolty le dă textul în fiecare conversație, pe orice motor și orice cont. Se adaugă la fișierele tale CLAUDE.md și AGENTS.md, nu le înlocuiește. Un model îl poate schimba doar cu acordul tău.")}
      </p>
      <textarea
        className="textarea"
        style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 96 }}
        rows={6}
        maxLength={INSTRUCTIONS_MAX}
        aria-labelledby="instr-title"
        aria-describedby="instr-hint"
        placeholder={tr("De exemplu: Răspunde-mi scurt. Rulează testele înainte să spui că e gata.")}
        value={text}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="row" style={{ marginTop: 10, gap: 10, flexWrap: 'wrap' }}>
        <button className="btn primary small" disabled={!changed || busy} title={tr("Salvează instrucțiunile")} onClick={() => void save()}>
          {tr("Salvează")}
        </button>
        {changed && (
          <button className="btn ghost small" disabled={busy} title={tr("Revino la textul salvat")} onClick={() => setDraft(undefined)}>
            {tr("Renunță")}
          </button>
        )}
        <span className="muted small" style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>
          {tr("{n} din {max} caractere", { n: text.length, max: INSTRUCTIONS_MAX })}
        </span>
      </div>
    </div>
  )
}
