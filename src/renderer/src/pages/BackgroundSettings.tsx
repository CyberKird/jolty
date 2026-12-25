import { Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { BackgroundState } from '@shared/types'
import { DEFAULT_QUICK_KEY } from '@shared/background'
import { tr } from '@shared/i18n'
import { api, errMsg } from '../store'
import { HotkeyField } from '../components/HotkeyField'
import { Select } from '../components/Select'

/** Tray and background mode, start with Windows, and the quick entry shortcut (main/background.ts, main/quick.ts). */
export function BackgroundSettings() {
  const [st, setSt] = useState<BackgroundState>()
  const [error, setError] = useState('')
  useEffect(() => void api.background.state().then(setSt, () => undefined), [])
  if (!st) return null

  const save = async (patch: Parameters<typeof api.app.saveSettings>[0]): Promise<void> => {
    await api.app.saveSettings(patch)
    setSt(await api.background.state())
  }
  const setKey = async (key: string): Promise<void> => {
    setError('')
    try {
      setSt(await api.background.setQuickKey(key))
    } catch (e) {
      setError(errMsg(e))
    }
  }

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <Zap size={16} color="var(--volt)" />
        <b>{tr("Fundal și intrare rapidă")}</b>
      </div>
      <label className="row" style={{ marginBottom: 12, cursor: 'pointer', gap: 8 }}>
        <input type="checkbox" checked={st.keepInBackground} onChange={(e) => void save({ keepInBackground: e.target.checked })} />
        <span>
          <b>{tr("Rămâne pornit în fundal când închizi fereastra")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Fereastra se ascunde în bara de sistem, iar conversațiile, sarcinile programate și sesiunile paralele merg mai departe. Ieșire din meniul iconiței îl închide de tot.")}
          </span>
        </span>
      </label>
      <label className="row" style={{ marginBottom: 12, cursor: st.canStartWithWindows ? 'pointer' : 'default', gap: 8 }}>
        <input type="checkbox" disabled={!st.canStartWithWindows} checked={st.startWithWindows} onChange={(e) => void save({ startWithWindows: e.target.checked })} />
        <span>
          <b style={st.canStartWithWindows ? undefined : { color: 'var(--grey-2)' }}>{tr("Pornește odată cu Windows")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {st.canStartWithWindows ? tr("Jolty pornește ascuns în bara de sistem, gata pentru sarcinile programate și intrarea rapidă.") : tr("Doar în aplicația instalată.")}
          </span>
        </span>
      </label>
      <div className="field" style={{ marginBottom: 12 }}>
        <label>{tr("Scurtătura intrării rapide")}</label>
        <p className="muted small" style={{ marginTop: 0 }}>
          {tr("Deschide oriunde ai fi o casetă mică: scrii sau dictezi, Enter pornește o conversație nouă, Esc o închide.")}
        </p>
        <HotkeyField value={st.quickKey} def={DEFAULT_QUICK_KEY} busy={st.quickKeyBusy} error={error} onChange={(key) => void setKey(key)} label={tr("Scurtătura intrării rapide")} />
      </div>
      <div className="field" style={{ marginBottom: 0 }}>
        <label>{tr("Enter în intrarea rapidă")}</label>
        <Select className="select" value={st.quickOpens} onChange={(e) => void save({ quickOpens: e.target.value as BackgroundState['quickOpens'] })}>
          <option value="window">{tr("Deschide conversația în fereastra Jolty")}</option>
          <option value="background">{tr("O pornește în fundal și anunță printr-o notificare")}</option>
        </Select>
      </div>
    </div>
  )
}
