// The calm card above the message box when the next message would make the model read a big old chat again at full price, the mark of
// it in the header, and the line on top of a chat that goes on from another one.
import { CornerLeftUp, MessageSquarePlus, X } from 'lucide-react'
import { dateLocale, tr } from '@shared/i18n'
import { pauseText, type ResumeCost } from '@shared/resume-cost'
import type { SessionMeta } from '@shared/types'
import { useStore } from '../store'
import { Spin } from './Spin'
import type { CostlyChat } from './useCostlyChat'
import './costly-chat.css'

const k = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}M` : `${Math.round(n / 1000)}k`)

export const costTip = (c: ResumeCost): string =>
  tr("Pauză de {pause}: la următorul mesaj modelul citește din nou toată conversația, la preț întreg.", { pause: pauseText(c.idle, dateLocale()) })

export function CostlyCard({ chat, onDone }: { chat: CostlyChat; onDone: () => void }) {
  const c = chat.cost
  if (!c) return null
  return (
    <div className={`costly ${chat.held ? 'held' : ''}`} role="group" aria-label={tr("Conversația asta costă mult la reluare")}>
      <div className="costly-text">
        <b>{tr("Conversația asta costă mult la reluare")}</b>
        <span>
          {tr("Are {k} tokeni și o pauză de {pause}, deci modelul ar citi-o din nou pe toată, la preț întreg. Un chat nou primește un rezumat scurt și caută în ea doar ce îi lipsește.", { k: k(c.used), pause: pauseText(c.idle, dateLocale()) })}
        </span>
        {chat.held > 0 && (
          <span key={chat.held} className="costly-held" role="status">
            {tr("Mesajul așteaptă. Trimite-l încă o dată ca să rămâi aici.")}
          </span>
        )}
      </div>
      <div className="costly-acts">
        <button
          type="button"
          className="btn small primary"
          disabled={chat.busy}
          onClick={() => void chat.fresh()}
          title={tr("Chat nou în același proiect, cu același model și aceleași setări. Mesajul și fișierele atașate vin cu tine, iar conversația asta rămâne neatinsă.")}
        >
          {chat.busy ? <Spin size={13} /> : <MessageSquarePlus size={13} />}
          {tr("Chat nou cu referință")}
        </button>
        <button
          type="button"
          className="btn small"
          disabled={chat.busy}
          onClick={() => {
            chat.goOn()
            onDone()
          }}
          title={tr("Rămâi în conversația asta. Modelul o recitește o dată, apoi merge iar din cache.")}
        >
          {tr("Continuă aici")}
        </button>
        <button
          type="button"
          className="btn small ghost"
          disabled={chat.busy}
          onClick={() => {
            chat.mute()
            onDone()
          }}
          title={tr("Nu mai apare în conversația asta. Pentru toate conversațiile se oprește din Setări.")}
        >
          <X size={13} />
          {tr("Nu mai întreba aici")}
        </button>
      </div>
    </div>
  )
}

/** On top of a chat that goes on from an earlier one: which, and the way back to it. */
export function EarlierChatLine({ session }: { session: SessionMeta }) {
  const from = useStore((s) => (session.refFrom ? s.sessions.find((x) => x.id === session.refFrom) : undefined))
  if (!from) return null
  return (
    <div className="earlier-chat">
      <CornerLeftUp size={14} aria-hidden />
      <span>{tr("Continuă din „{title}”. Modelul primește un rezumat scurt al ei și caută acolo doar ce îi lipsește.", { title: from.title })}</span>
      <button type="button" className="btn small ghost" onClick={() => void useStore.getState().openSession(from.id)} title={tr("Conversația veche e întreagă, exact cum ai lăsat-o.")}>
        {tr("Deschide-o")}
      </button>
    </div>
  )
}
