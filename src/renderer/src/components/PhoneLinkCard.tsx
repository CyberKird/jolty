import { Check, QrCode as QrIcon, Settings2, Smartphone, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RemoteStatus } from '@shared/remote'
import { tr } from '@shared/i18n'
import { api, errMsg, useStore } from '../store'
import { explain } from '../pages/phone-problem'
import { openPhoneSettings } from '../phone-trouble'
import { newPairing, PairBox, type Pairing } from './PairBox'
import '../pages/phone-settings.css'

/** cards that already showed their code by themselves: scrolled back to, or drawn again, they wait for a press */
const shown = new Set<string>()
const FRESH_MS = 90_000

const fresh = (id: string): boolean => !shown.has(id) && Date.now() - Number(/^phone-link-(\d+)$/.exec(id)?.[1] ?? 0) < FRESH_MS

/**
 * The way to open Jolty on a phone, asked for in the chat (show_phone_link in main/jolty-tools.ts). The conversation holds only the
 * fact that the card is here. The code is asked for by this card, straight from the PC's pairing, and lives in it alone: not in the
 * transcript, not in an event, not on a phone. A model that may look at the screen would read it there, so while one works the
 * card waits.
 */
export function PhoneLinkCard({ id }: { id: string }) {
  const phone = document.documentElement.classList.contains('remote')
  const [st, setSt] = useState<RemoteStatus>()
  const [pairing, setPairing] = useState<Pairing>()
  const [joined, setJoined] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [want, setWant] = useState(() => !phone && fresh(id))
  const asking = useRef(false)
  const eyes = useStore((s) => s.sessions.some((x) => x.computer && s.status[x.id] === 'running'))

  useEffect(() => {
    if (phone) return
    const load = (): void => void api.remote.status().then(setSt, () => undefined)
    load()
    return api.remote.onChange(load)
  }, [phone])

  const ask = async (now: RemoteStatus): Promise<void> => {
    if (asking.current) return
    asking.current = true
    shown.add(id)
    setWant(false)
    setBusy(true)
    setError('')
    setJoined('')
    try {
      setPairing(await newPairing(now.devices.map((d) => d.id)))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      asking.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (want && st?.enabled && !eyes) void ask(st)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, st, eyes])
  // a phone that used the code: the card says so and the code goes
  useEffect(() => {
    const guest = pairing && st?.devices.find((d) => !pairing.known.includes(d.id))
    if (!guest) return
    setJoined(guest.name)
    setPairing(undefined)
  }, [st, pairing])
  // a model with eyes started to work: the code leaves the screen
  useEffect(() => {
    if (eyes) setPairing(undefined)
  }, [eyes])

  const turnOn = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const next = await api.remote.enable(true)
      setSt(next)
      if (next.enabled) setWant(true)
      else setError(next.error || tr("Tailscale nu e conectat. Pornește-l și intră în cont."))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const text = phone
    ? tr("Codul QR apare doar în această conversație pe PC: telefonul acesta e deja împerecheat.")
    : !st
      ? ''
      : !st.enabled
        ? tr("Folosirea de pe telefon e oprită. Pornită, telefonul ajunge privat la acest PC prin Tailscale, fără porturi deschise.")
        : joined
          ? tr("{name} s-a conectat", { name: joined })
          : eyes
            ? tr("Un model care vede ecranul lucrează acum. Codul apare după ce termină, ca să rămână doar al tău.")
            : pairing
              ? ''
              : tr("Codul de împerechere nu se păstrează în conversație. Cere unul nou când ai telefonul la îndemână.")
  const trouble = !phone && st?.enabled && !st.repairing ? st.problem : undefined

  return (
    <div className="ph phone-card">
      <div className="ph-head">
        <span className={`ph-icon ${st?.enabled ? 'on' : ''}`}>{joined ? <Check size={17} /> : <Smartphone size={17} />}</span>
        <b>{tr("Jolty pe telefon")}</b>
        {!phone && (
          <button className="ph-mini phone-card-set" title={tr("Deschide setările telefonului")} aria-label={tr("Deschide setările telefonului")} onClick={openPhoneSettings}>
            <Settings2 size={15} />
          </button>
        )}
      </div>
      {text && <p className="muted small phone-card-text">{text}</p>}
      {trouble && (
        <div className="ph-fix bad" role="alert">
          <TriangleAlert size={15} />
          <span>{explain(trouble, st!.port)}</span>
        </div>
      )}
      {error && (
        <p className="small ph-error" role="alert">
          {error}
        </p>
      )}
      {!phone && st && pairing && <PairBox st={st} pairing={pairing} busy={busy} onNew={() => void ask(st)} onClose={() => setPairing(undefined)} />}
      {!phone && st && !pairing && !joined && (
        <div className="ph-actions">
          {st.enabled ? (
            <button className="btn small" disabled={busy || eyes} onClick={() => void ask(st)}>
              <QrIcon size={14} /> {tr("Arată codul QR")}
            </button>
          ) : (
            <button className="btn small" disabled={busy} onClick={() => void turnOn()}>
              <Smartphone size={14} /> {tr("Pornește și arată codul QR")}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
