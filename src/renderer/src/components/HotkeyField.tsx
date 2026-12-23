import { useState } from 'react'
import { hotkeyFromEvent } from '@shared/background'
import { tr } from '@shared/i18n'

/** Records a global shortcut: click, press the combination. `def`: what the Default button goes back to. */
export function HotkeyField({ value, def, busy, error, onChange, label }: { value: string; def: string; busy: boolean; error: string; onChange: (key: string) => void; label?: string }) {
  const [recording, setRecording] = useState(false)
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <input
          className="input mono"
          readOnly
          aria-label={label}
          style={{ flex: 1, minWidth: 0 }}
          value={recording ? tr("Apasă combinația…") : value || tr("Oprită")}
          onFocus={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (e.key === 'Tab') return
            e.preventDefault()
            if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) return e.currentTarget.blur()
            const key = hotkeyFromEvent(e)
            if (!key) return
            e.currentTarget.blur()
            onChange(key)
          }}
        />
        {value !== def && (
          <button className="btn small" onClick={() => onChange(def)}>
            {tr("Implicit")}
          </button>
        )}
        {value && (
          <button className="btn ghost small" onClick={() => onChange('')}>
            {tr("Oprește")}
          </button>
        )}
      </div>
      {(error || busy) && (
        <p className="small" role="alert" style={{ color: 'var(--critical)', margin: '6px 0 0' }}>
          {error || tr("{key} e folosită deja de alt program. Alege altă combinație.", { key: value })}
        </p>
      )}
    </>
  )
}
