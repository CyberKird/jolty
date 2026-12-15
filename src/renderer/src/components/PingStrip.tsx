import { useEffect, useState } from 'react'
import { tr } from '@shared/i18n'
import { api, useStore } from '../store'

/** Asks once, after the first chat, whether Jolty may send the anonymous daily count. No answer means nothing is sent. */
export function PingStrip() {
  const sessions = useStore((s) => s.sessions)
  const [ask, setAsk] = useState(false)
  useEffect(() => {
    void api.app.settings().then((s) => setAsk(s.usagePing == null))
  }, [])
  if (!ask || sessions.length < 1) return null
  const answer = (yes: boolean): void => {
    setAsk(false)
    void api.app.saveSettings({ usagePing: yes })
  }
  return (
    <div className="verification-strip update-strip ping-strip" role="status">
      <span className="verification-text">{tr("Ajută-mă să știu câți folosesc Jolty: o dată pe zi trimit un număr anonim, versiunea și limba. Nimic din conversațiile tale. Detalii în Setări, Confidențialitate.")}</span>
      <button onClick={() => answer(true)} title={tr("Pornește numărarea anonimă; o poți opri oricând din Setări")}>{tr("Da, trimite")}</button>
      <button onClick={() => answer(false)} title={tr("Nu se trimite nimic și nu mai întreb")}>{tr("Nu, mulțumesc")}</button>
    </div>
  )
}
