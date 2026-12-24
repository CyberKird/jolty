import { History, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { ACCESS_GROUPS, ACCESS_LABEL, accessOn, type AccessGroup } from '@shared/model-access'
import type { AppSettings } from '@shared/types'
import { dateLocale, tr } from '@shared/i18n'
import { ChangeRow } from '../components/ChangeCards'
import { useChanges } from '../components/useChanges'
import { api, errMsg, useStore } from '../store'

const HINTS: Record<AccessGroup, () => string> = {
  settings: () => tr("Citește și schimbă setările când îi ceri. Cele de siguranță așteaptă clicul tău."),
  engines: () => tr("Vede ce e în fișierele Claude Code, Codex, OpenCode și Hermes, fără chei și parole."),
  engineWrite: () => tr("Schimbă câte o valoare, după o copie cu data lângă fișier. Nu șterge nimic."),
  app: () => tr("Deschide pagini, redenumește, fixează și arhivează conversații, arată spațiul pe disc și cardul pentru telefon."),
  recall: () => tr("Găsește și citește conversațiile tale mai vechi de pe acest PC."),
  schedule: () => tr("Programează mesaje și vede sau oprește ce e programat."),
  sessions: () => tr("Pornește alte sesiuni pentru părți dintr-o sarcină și vorbește cu ele."),
  ledger: () => tr("Note comune pentru toate sesiunile care lucrează la același proiect."),
  models: () => tr("Trimite o întrebare unui alt cont sau model de-al tău."),
  skills: () => tr("Caută un skill potrivit pe PC și în skills.sh. Nu instalează nimic fără tine."),
  pc: () => tr("Vede cât de încărcat e PC-ul: memoria, procesorul, discurile, placa video și numele programelor care consumă cel mai mult.")
}
const FEW = 12

/** Settings, "Model access": what a model may do in Jolty, by group, and everything models changed, with the way back. */
export function ModelAccessSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const toast = useStore((x) => x.toast)
  const changes = useChanges()
  const [all, setAll] = useState(false)
  const toggle = async (g: AccessGroup, on: boolean): Promise<void> => {
    try {
      const now = (await api.app.settings()).modelAccess
      setS(await api.app.saveSettings({ modelAccess: { ...now, [g]: on } }))
    } catch (e) {
      toast(errMsg(e), true)
    }
  }
  const when = (at: number): string => new Date(at).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <>
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row" style={{ marginBottom: 10 }}>
          <Wand2 size={16} color="var(--volt)" />
          <b>{tr("Ce poate face modelul în Jolty")}</b>
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>
          {tr("Îi spui ce vrei, iar modelul face în aplicație ce ai face tu. Schimbările obișnuite se aplică pe loc și le poți anula. Setările de siguranță, ștergerile și ce poate rula programe cer mereu un clic de la tine. Cheile, parolele și conectarea la conturi rămân doar ale tale.")}
        </p>
        <div className="acc-groups">
          {ACCESS_GROUPS.map((g) => (
            <label key={g} className="acc-group" title={accessOn(s, g) ? tr("Bifat: modelul are voie") : tr("Debifat: modelul nu are uneltele acestea")}>
              <input type="checkbox" checked={accessOn(s, g)} disabled={g === 'engineWrite' && !accessOn(s, 'engines')} onChange={(e) => void toggle(g, e.target.checked)} />
              <span>
                <b>{ACCESS_LABEL[g]()}</b>
                <span className="muted small" style={{ display: 'block' }}>{HINTS[g]()}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row" style={{ marginBottom: 6 }}>
          <History size={16} color="var(--volt)" />
          <b>{tr("Ce a schimbat modelul")}</b>
        </div>
        {changes && !changes.length && <p className="muted small" style={{ margin: 0 }}>{tr("Nimic încă. Ce schimbă un model apare aici și în conversația lui, cu un buton care pune totul la loc.")}</p>}
        {changes && changes.length > 0 && (
          <ul className="chg-list">
            {(all ? changes : changes.slice(0, FEW)).map((c) => (
              <ChangeRow key={c.id} c={c} when={when(c.at)} />
            ))}
          </ul>
        )}
        {changes && changes.length > FEW && !all && (
          <button className="btn small" style={{ marginTop: 10 }} onClick={() => setAll(true)} title={tr("Arată și schimbările mai vechi")}>
            {tr("Arată toate ({n})", { n: changes.length })}
          </button>
        )}
      </div>
    </>
  )
}
