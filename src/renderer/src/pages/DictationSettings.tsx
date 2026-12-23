import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { api } from '../store'

/** Dictation: hold Alt in the message box to talk, and the words shown while you speak (both on unless switched off). */
export function DictationSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const mac = /Mac/i.test(navigator.platform)
  return (
    <>
      <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={s.pushToTalk !== 'off'}
          onChange={async (e) => {
            setS(await api.app.saveSettings({ pushToTalk: e.target.checked ? 'alt' : 'off' }))
            window.dispatchEvent(new Event('jolty:ptt'))
          }}
        />
        <span>
          <b>{tr("Dictare cu tasta apăsată")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Cu cursorul în câmpul de mesaj, ține apăsat {key} cât vorbești și eliberează: textul apare la cursor, transcris pe PC-ul tău. Alt+cifră și celelalte combinații merg ca înainte; Esc renunță.", { key: mac ? '⌥' : 'Alt' })}
          </span>
        </span>
      </label>
      <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.liveDictation !== 'off'} onChange={async (e) => setS(await api.app.saveSettings({ liveDictation: e.target.checked ? 'on' : 'off' }))} />
        <span>
          <b>{tr("Cuvintele apar în timp ce vorbești")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Cele încă nesigure sunt mai șterse, iar la final textul se verifică o dată întreg. Placa video lucrează cât dictezi: oprește opțiunea dacă îți încetinește un joc.")}
          </span>
        </span>
      </label>
    </>
  )
}
