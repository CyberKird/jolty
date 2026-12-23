import { Check, Copy, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RemoteStatus } from '@shared/remote'
import { tr } from '@shared/i18n'
import { api } from '../store'
import { QrCode } from './QrCode'

export interface Pairing {
  code: string
  link?: string
  /** when the code stops working */
  until: number
  /** how long it works, in seconds */
  total: number
  /** the phones that were paired before, so a new one is recognised */
  known: string[]
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** A new code from the PC. The one before stops working. */
export async function newPairing(known: string[]): Promise<Pairing> {
  const p = await api.remote.pair()
  return { code: p.code, link: p.link, until: Date.now() + p.minutes * 60_000, total: p.minutes * 60, known }
}

/** The seconds a code still works; counts down to the second it stops. */
export function useLeft(pairing?: Pairing): number {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!pairing) return
    const t = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(t)
  }, [pairing])
  return pairing ? Math.max(0, Math.round((pairing.until - Date.now()) / 1000)) : 0
}

/** The QR code with its frame, the code to type and the time left: in Settings and on the card in a chat. The code lives only here. */
export function PairBox({ st, pairing, busy, onNew, onClose }: { st: RemoteStatus; pairing: Pairing; busy: boolean; onNew: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const left = useLeft(pairing)
  const { total } = pairing
  // the address can come after the code (Tailscale was still connecting): the QR code appears then, without another press
  const link = pairing.link ?? (st.url ? `${st.url}/#pair=${pairing.code}` : undefined)
  const expired = left === 0
  const R = 46
  const ring = (left / total) * 2 * Math.PI * R
  const copy = async (text: string): Promise<void> => {
    await api.app.copyText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  return (
    <div className={`ph-pair ${expired ? 'expired' : ''}`}>
      {!link && st.repairing && (
        <div className="ph-qr wait" aria-hidden>
          <LoaderCircle size={26} className="ph-spin" />
        </div>
      )}
      {link && (
        <div className="ph-qr" title={tr("Scanează cu camera telefonului")}>
          <span className="ph-corner a" />
          <span className="ph-corner b" />
          <span className="ph-corner c" />
          <span className="ph-corner d" />
          <QrCode text={link} size={204} />
          {!expired && <span className="ph-scan" />}
        </div>
      )}
      <div className="ph-side">
        <p className="muted small" style={{ margin: 0 }}>
          {link
            ? tr("Scanează codul QR cu camera telefonului (Tailscale trebuie să fie pornit pe el). Codul e valabil {n} minute și merge o singură dată.", { n: Math.round(total / 60) })
            : st.repairing
              ? tr("Se reface adresa pentru telefon…")
              : tr("Codul QR apare aici imediat ce adresa e gata. Vezi mai sus ce lipsește.")}
        </p>
        <div className="ph-code" aria-label={tr("Cod de împerechere")}>
          {pairing.code.slice(0, 5)}
          <i /> {pairing.code.slice(5)}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {tr("Ai pus Jolty pe ecranul principal al telefonului? Scrie codul acesta acolo: aplicația se împerechează separat.")}
        </p>
        <div className="ph-timer">
          <svg viewBox="0 0 100 100" width="34" height="34" aria-hidden>
            <circle cx="50" cy="50" r={R} className="ph-ring-bg" />
            <circle cx="50" cy="50" r={R} className="ph-ring" strokeDasharray={`${ring} 999`} />
          </svg>
          <span>{expired ? tr("Codul a expirat") : tr("Valabil încă {t}", { t: clock(left) })}</span>
        </div>
        <div className="ph-actions">
          {expired || !link ? (
            <button className="btn primary small" disabled={busy} onClick={onNew}>
              {tr("Cod nou")}
            </button>
          ) : (
            <button className="btn small" onClick={() => void copy(link)}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? tr("Copiat") : tr("Copiază linkul")}
            </button>
          )}
          <button className="btn ghost small" onClick={onClose}>
            {tr("Închide")}
          </button>
        </div>
      </div>
    </div>
  )
}
