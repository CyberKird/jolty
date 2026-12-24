import { useEffect, useState } from 'react'
import { Monitor, X } from 'lucide-react'
import { computerPace, type AppSettings, type BackgroundState } from '@shared/types'
import { DEFAULT_SKYDIVE_KEY } from '@shared/background'
import { api, errMsg } from '../store'
import { PaceDemo } from '../components/PaceDemo'
import { HotkeyField } from '../components/HotkeyField'
import { tr } from '@shared/i18n'
import { Select } from '../components/Select'

type Human = NonNullable<AppSettings['computerHuman']>

const LEVELS: { id: Human; label: string }[] = [
  { id: 'max', label: tr("Maxim: mișcare și scris ca ale unui om, cu mici greșeli corectate") },
  { id: 'normal', label: tr("Normal: ca un om care se grăbește puțin") },
  { id: 'fast', label: tr("Rapid: mișcări scurte, fără pauze de citit") },
  { id: 'skydive', label: 'Skydive' }
]

export function ComputerSettings({ s, setS }: { s: AppSettings; setS: (v: AppSettings) => void }) {
  const trusted = s.computerTrusted ?? []
  const [bg, setBg] = useState<BackgroundState>()
  const [keyError, setKeyError] = useState('')
  const human = computerPace(s)
  // the shortcut comes and goes with the level
  useEffect(() => void api.background.state().then(setBg, () => undefined), [human, s.skydiveKey])
  const setKey = async (key: string): Promise<void> => {
    setKeyError('')
    try {
      setBg(await api.background.setSkydiveKey(key))
    } catch (e) {
      setKeyError(errMsg(e))
    }
  }
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <Monitor size={16} color="var(--volt)" />
        <b>{tr("Computer")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {tr("Cu butonul Computer din conversație, modelul vede ecranul și folosește mouse-ul și tastatura ca un om, doar în programele pe care le aprobi. Nu atinge Jolty, managerele de parole, ferestrele de securitate Windows și paginile de bancă. Dacă miști mouse-ul sau apeși o tastă, se oprește. Ctrl+Alt+Esc îl oprește oricând.")}
      </p>
      <div className="field" style={{ marginBottom: 12 }}>
        <label>{tr("Cât de uman")}</label>
        <Select className="select" value={human} onChange={async (e) => setS(await api.app.saveSettings({ computerHuman: e.target.value as Human }))}>
          {LEVELS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </Select>
        <PaceDemo pace={human} />
        {human === 'skydive' && (
          <p className="muted small" style={{ margin: '6px 0 0' }}>
            {tr("Lucrează cât de repede se poate: cursorul sare direct la țintă, textul intră dintr-odată, mai mulți pași merg într-o singură cerere. Îți scrie și îți arată pe ecran ce face. Îl oprești cu Stop de pe ecran, cu Esc de două ori sau cu scurtătura lui. Când recunoaște că un pas trimite un mesaj sau șterge definitiv, vezi întâi o numărătoare de câteva secunde și poți renunța.")}
          </p>
        )}
      </div>
      {(human === 'skydive' || Boolean(bg?.skydiveKey)) && bg && (
        <div className="field" style={{ marginBottom: 12 }}>
          <label>{tr("Scurtătura Skydive")}</label>
          <p className="muted small" style={{ marginTop: 0 }}>
            {tr("Oriunde ai fi: spui sau scrii ce vrei, Enter pornește lucrul pe PC. Apăsată din nou cât lucrează, îl oprește.")}
          </p>
          <HotkeyField value={bg.skydiveKey} def={DEFAULT_SKYDIVE_KEY} busy={bg.skydiveKeyBusy} error={keyError} onChange={(key) => void setKey(key)} label={tr("Scurtătura Skydive")} />
        </div>
      )}
      <label className="row" style={{ marginBottom: 12, cursor: 'pointer', gap: 8 }}>
        <input type="checkbox" checked={s.computerPaste === true} onChange={async (e) => setS(await api.app.saveSettings({ computerPaste: e.target.checked }))} />
        <span>
          <b>{tr("Textele lungi pot fi lipite")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Oprit: modelul scrie tot, tastă cu tastă. Pornit: un text lung poate intra prin clipboard (mai repede, dar nu arată ca scrisul de mână).")}
          </span>
        </span>
      </label>
      <div className="field" style={{ marginBottom: 0 }}>
        <label>{tr("Programe aprobate pentru totdeauna")}</label>
        {trusted.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            {tr("Niciunul încă: modelul te întreabă prima dată când vrea să lucreze într-un program.")}
          </p>
        ) : (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {trusted.map((t) => (
              <span key={t} className="row mono small" style={{ gap: 4 }}>
                {t}
                <button className="btn ghost small" title={tr("Șterge")} onClick={async () => setS(await api.app.saveSettings({ computerTrusted: trusted.filter((x) => x !== t) }))}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
