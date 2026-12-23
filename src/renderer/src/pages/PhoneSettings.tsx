import { Check, Copy, LoaderCircle, Monitor, Smartphone, TriangleAlert, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RemoteStatus } from '@shared/remote'
import { tr } from '@shared/i18n'
import { api, errMsg } from '../store'
import { newPairing, PairBox, type Pairing } from '../components/PairBox'
import { explain } from './phone-problem'
import { DeviceName, PhoneDevices } from './PhoneDevices'
import { PhoneMine } from './PhoneMine'
import { WakeSetup } from './WakeSetup'
import { PhoneMotion } from './PhoneMotion'
import './phone-settings.css'

/** Use Jolty from a paired phone over Tailscale (main/remote.ts). Only shown in the desktop window. */
export function PhoneSettings() {
  const [st, setSt] = useState<RemoteStatus>()
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pairing, setPairing] = useState<Pairing>()
  const [joined, setJoined] = useState<string>()
  const [naming, setNaming] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const load = (): void => void api.remote.status().then((s) => (setSt(s), setHidden(false)), () => setHidden(true))
    load()
    const off = api.remote.onChange(load)
    // while the panel is in view: Tailscale started, signed out or changed outside Jolty shows here without leaving the page
    const phone = document.documentElement.classList.contains('remote')
    const t = phone ? undefined : setInterval(() => document.visibilityState === 'visible' && load(), 10_000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [])

  // a phone that used the code: the panel says so and folds away
  useEffect(() => {
    if (!pairing || !st) return
    const fresh = st.devices.find((d) => !pairing.known.includes(d.id))
    if (!fresh) return
    setJoined(fresh.id)
    setPairing(undefined)
  }, [st, pairing])
  // on its own: closing the pairing above would take a timer started there down with it, and the welcome stayed for good
  useEffect(() => {
    // it waits while the phone is being given a name
    if (!joined || naming) return
    const t = setTimeout(() => setJoined(undefined), 5500)
    return () => clearTimeout(t)
  }, [joined, naming])

  // on the phone itself this card is about the phone: its name, its notifications, how it moves (the link is managed from the PC)
  if (document.documentElement.classList.contains('remote')) return (
    <>
      <PhoneMine />
      <PhoneMotion />
    </>
  )
  if (hidden || !st) return null

  const run = async (job: () => Promise<RemoteStatus | void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const next = await job()
      if (next) setSt(next)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const pair = async (now = st): Promise<void> => {
    setBusy(true)
    setError('')
    setJoined(undefined)
    try {
      setPairing(await newPairing(now.devices.map((d) => d.id)))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (text: string): Promise<void> => {
    await api.app.copyText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  // switched on: with no phone yet, the next step is always the QR code, so it opens by itself
  const toggle = (want: boolean): Promise<void> =>
    run(async () => {
      const next = await api.remote.enable(want)
      if (want && next.enabled && next.running && !next.devices.length) void pair(next)
      if (!want) setPairing(undefined)
      return next
    })

  // Tailscale answers with a page of the user's own account to switch Serve on, once
  const serveLink = /https:\/\/login\.tailscale\.com\/[^\s]+/.exec(`${error} ${st.error || ''}`)?.[0]
  const tsNote = st.tailscale === 'missing' ? tr("Tailscale nu e instalat pe acest PC. Instalează-l de la tailscale.com, intră în cont, apoi revino aici.") : st.tailscale === 'off' ? tr("Tailscale nu e conectat. Pornește-l și intră în cont.") : ''
  const on = st.enabled
  const broken = on && !st.repairing ? st.problem : undefined
  const online = st.devices.filter((d) => d.online).length
  const guest = joined ? st.devices.find((d) => d.id === joined) : undefined

  return (
    <div className="card ph" style={{ marginBottom: 14 }}>
      <div className="ph-head">
        <span className={`ph-icon ${on ? 'on' : ''}`}>
          <Smartphone size={17} />
          {online > 0 && <i className="ph-live" />}
        </span>
        <b>{tr("Telefon")}</b>
        {on && online > 0 && (
          <span className="ph-pill">
            <i /> {tr("Conectat acum")}
          </span>
        )}
      </div>

      <label className="row" style={{ marginBottom: 12, cursor: 'pointer', gap: 8 }}>
        <input type="checkbox" checked={on} disabled={busy || (!on && st.tailscale !== 'ready')} onChange={(e) => void toggle(e.target.checked)} />
        <span>
          <b>{tr("Folosește Jolty de pe telefon")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Telefonul vede aceleași conversații și lucrează pe acest PC, cu toate uneltele lui. Conexiunea trece privat prin Tailscale, fără porturi deschise. Jolty trebuie să rămână pornit pe PC.")}
          </span>
        </span>
      </label>
      {!on && tsNote && <p className="muted small">{tsNote}</p>}
      {on ? (
        error && <p className="small ph-error" role="alert">{error}</p>
      ) : serveLink ? (
        <div style={{ marginBottom: 10 }}>
          <p className="muted small" style={{ marginTop: 0 }}>{tr("Tailscale Serve nu e activat în contul tău. Activează-l o dată, apoi bifează din nou.")}</p>
          <button className="btn small" onClick={() => void api.app.openExternal(serveLink)}>
            {tr("Activează Tailscale Serve")}
          </button>
        </div>
      ) : (
        (st.error || error) && <p className="small ph-error" role="alert">{error || st.error}</p>
      )}

      {on && (
        <>
          <ol className="ph-steps" aria-label={tr("Conexiune")}>
            {(
              [
                [tr("Tailscale conectat"), st.tailscale === 'ready'],
                [tr("Serverul rulează"), st.running],
                [tr("Adresa privată e gata"), Boolean(st.url) && !st.problem]
              ] as const
            ).map(([label, ok], i) => (
              <li key={label} className={ok ? '' : 'no'} style={{ animationDelay: `${i * 140}ms` }}>
                <span className="ph-tick" role="img" aria-label={ok ? tr("Gata") : tr("Lipsește")}>
                  {ok && <Check size={11} strokeWidth={3} />}
                </span>
                {label}
              </li>
            ))}
          </ol>

          {st.repairing && (
            <p className="ph-fix" role="status">
              <LoaderCircle size={15} className="ph-spin" />
              {tr("Se reface adresa pentru telefon…")}
            </p>
          )}
          {broken && (
            <div className="ph-fix bad" role="alert">
              <TriangleAlert size={15} />
              <span>{explain(broken, st.port)}</span>
              <span className="ph-fix-acts">
                {broken.link && (
                  <button className="btn small" onClick={() => void api.app.openExternal(broken.link!)}>
                    {tr("Activează Tailscale Serve")}
                  </button>
                )}
                <button className="btn primary small" disabled={busy} onClick={() => void run(() => api.remote.repair())}>
                  <Wrench size={14} /> {tr("Repară")}
                </button>
              </span>
            </div>
          )}
          {st.url && (
            <div className="ph-url">
              <span className="muted small">{tr("Adresa de deschis pe telefon")}</span>
              <code>{st.url}</code>
              <button className="btn ghost small" onClick={() => void copy(st.url!)}>
                {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? tr("Copiat") : tr("Copiază")}
              </button>
            </div>
          )}

          <div className="ph-actions">
            <button className={`btn small ${broken ? '' : 'primary'}`} disabled={busy} onClick={() => void pair()}>
              <Smartphone size={14} /> {tr("Împerechează un telefon")}
            </button>
            {st.devices.length > 0 && (
              <button className="btn ghost small" disabled={busy || !online} title={tr("Telefoanele rămân împerecheate. Fiecare se reconectează când apeși Reconectează pe el.")} onClick={() => void run(() => api.remote.disconnect())}>
                {tr("Deconectează telefoanele acum")}
              </button>
            )}
          </div>

          <div className={`ph-collapse ${pairing || joined ? 'open' : ''}`} inert={!pairing && !joined}>
            <div className="ph-collapse-in">
              {joined ? (
                <div className="ph-done" role="status">
                  <span className="ph-done-mark">
                    <Check size={26} strokeWidth={3} />
                  </span>
                  <b>{tr("{name} s-a conectat", { name: guest?.name ?? tr("Telefon") })}</b>
                  <span className="muted small">{tr("Gata, poți folosi Jolty de pe telefon.")}</span>
                  {guest && <DeviceName device={guest} busy={busy} onEditing={setNaming} onSave={(name) => run(() => api.remote.rename(guest.id, name))} />}
                </div>
              ) : (
                pairing && (
                  <PairBox st={st} pairing={pairing} busy={busy} onNew={() => void pair()} onClose={() => setPairing(undefined)} />
                )
              )}
            </div>
          </div>

          <label className="row ph-screen" style={{ gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={st.screen.allowed}
              onChange={async (e) => {
                await api.app.saveSettings({ remoteScreen: e.target.checked })
                setSt(await api.remote.status())
              }}
            />
            <Monitor size={15} style={{ flex: 'none', marginTop: 2 }} />
            <span>
              <b>{tr("Permite ecranul PC-ului pe telefon")}</b>
              <span className="muted small" style={{ display: 'block' }}>
                {tr("Telefonul poate vedea acest ecran și folosi mouse-ul și tastatura. Ctrl+Alt+Esc îl oprește oricând.")}
              </span>
            </span>
          </label>

          <WakeSetup />

          <div className="ph-list-head">{tr("Dispozitive împerecheate")}</div>
          <PhoneDevices devices={st.devices} busy={busy} run={run} />
        </>
      )}
    </div>
  )
}
