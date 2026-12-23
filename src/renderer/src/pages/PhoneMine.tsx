import { Bell, Send, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { tr } from '@shared/i18n'
import { api, errMsg } from '../store'
import { pushOff, pushOn, pushView, type PushView } from '../remote/push'
import { DeviceName, LineButton } from './PhoneDevices'

const WHY: Partial<Record<PushView, () => string>> = {
  install: () => tr("Pe iPhone și iPad, notificările merg doar din aplicația de pe ecranul principal: în Safari apasă Partajează, apoi „Adaugă pe ecranul principal”, deschide Jolty de acolo și pornește-le de aici."),
  none: () => tr("Browserul acesta nu poate primi notificări. Pe Android folosește Chrome; pe iPhone e nevoie de iOS 16.4 sau mai nou."),
  blocked: () => tr("Notificările de la Jolty sunt blocate în setările telefonului. Permite-le acolo, apoi revino aici.")
}

/** Settings on a paired phone: the phone's name, its notifications, and how well it reaches the PC. */
export function PhoneMine() {
  const [me, setMe] = useState<{ id: string; name: string }>()
  const [view, setView] = useState<PushView>(pushView)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad?: boolean }>()
  useEffect(() => {
    void api.remote.me().then(setMe, () => undefined)
    const read = (): void => setView(pushView())
    window.addEventListener('jolty:push', read)
    // back from the phone's own settings, where the permission may have been changed
    document.addEventListener('visibilitychange', read)
    return () => {
      window.removeEventListener('jolty:push', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [])

  // called straight from the tap: the browser asks for the permission only then
  const act = async (job: () => Promise<PushView | void>, done?: string): Promise<void> => {
    setBusy(true)
    setNote(undefined)
    try {
      const next = await job()
      if (next) setView(next)
      if (done) setNote({ text: done })
    } catch (e) {
      setView(pushView())
      setNote({ text: errMsg(e), bad: true })
    } finally {
      setBusy(false)
    }
  }
  const why = WHY[view]?.()

  return (
    <div className="card phone-mine" style={{ marginBottom: 14 }}>
      <div className="phone-mine-head">
        <Smartphone size={16} color="var(--volt)" />
        {me ? <DeviceName device={me} onSave={async (name) => setMe(await api.remote.setMyName(name))} /> : <b>{tr("Telefon")}</b>}
      </div>
      <label className={`phone-mine-row ${why ? 'off' : ''}`}>
        <input type="checkbox" checked={view === 'on'} disabled={busy || Boolean(why)} onChange={(e) => void act(e.target.checked ? pushOn : pushOff)} />
        <span>
          <b>{tr("Notificări pe acest telefon")}</b>
          <span className="muted small">{tr("Când Jolty termină sau are nevoie de tine, și cu aplicația închisă. Notificarea spune doar atât, fără nimic din conversație; atinge-o ca să deschizi conversația.")}</span>
          {why && <span className="small phone-mine-why">{why}</span>}
        </span>
      </label>
      {view === 'on' && (
        <>
          <p className="faint small phone-mine-quiet">
            <Bell size={13} /> {tr("Una pentru fiecare conversație până o vezi, și niciuna cât lucrezi în Jolty pe PC.")}
          </p>
          <button className="btn ghost small" disabled={busy} title={tr("Trimite acum o notificare pe acest telefon")} onClick={() => void act(() => api.remote.pushTest(), tr("Trimisă. Apare în câteva secunde."))}>
            <Send size={14} /> {tr("Trimite una de probă")}
          </button>
        </>
      )}
      {note && (
        <p className={`small phone-mine-note ${note.bad ? 'ph-error' : ''}`} role="status">
          {note.text}
        </p>
      )}
      <div className="phone-mine-line">
        <LineButton title={tr("Vezi dacă telefonul ajunge direct la PC sau printr-un releu și cât de repede răspunde.")} test={() => api.remote.testMine()} />
      </div>
    </div>
  )
}
