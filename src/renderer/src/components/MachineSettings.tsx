import { useEffect, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { api } from '../store'

/** Settings rows for the computer's name in the chat header: on or off, and the name to show instead of the PC's own. */
export function MachineSettings({ s, setS }: { s: AppSettings; setS: (next: AppSettings) => void }) {
  const [label, setLabel] = useState(s.machineLabel || '')
  const [host, setHost] = useState('')
  useEffect(() => {
    void api.app.machineName().then(setHost).catch(() => undefined)
  }, [])
  const save = async (): Promise<void> => {
    const next = label.trim().slice(0, 40)
    setLabel(next)
    if (next !== (s.machineLabel || '')) setS(await api.app.saveSettings({ machineLabel: next }))
  }
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <label className="row" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={s.showMachine === true} onChange={async (e) => setS(await api.app.saveSettings({ showMachine: e.target.checked }))} />
        <span>
          <b>{tr("Arată numele calculatorului în antetul conversației")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Un nume discret înaintea folderului, util când lucrezi pe mai multe calculatoare. Se ascunde în ferestrele înguste.")}
          </span>
        </span>
      </label>
      {s.showMachine === true && (
        <input
          className="input"
          style={{ marginTop: 10, width: '100%' }}
          value={label}
          maxLength={40}
          placeholder={host || tr("Numele calculatorului")}
          aria-label={tr("Numele afișat în loc de numele calculatorului")}
          title={tr("Lasă gol pentru numele calculatorului")}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
    </div>
  )
}
