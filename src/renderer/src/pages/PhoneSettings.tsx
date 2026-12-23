import { Check, Copy, LoaderCircle, Monitor, Smartphone, TriangleAlert, Wrench } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RemoteProblem, RemoteStatus } from '@shared/remote'
import { tr } from '@shared/i18n'
import { api, errMsg } from '../store'
import { QrCode } from '../components/QrCode'
import { WakeSetup } from './WakeSetup'
import { PhoneMotion } from './PhoneMotion'
import './phone-settings.css'

interface Pairing {
  code: string
  link?: string
  /** when the code stops working */
  until: number
  /** the phones that were paired before, so a new one is recognised */
  known: string[]
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** What is wrong with the address, in words the user can act on. */
function explain(p: RemoteProblem, port: number): string {
  switch (p.kind) {
    case 'missing':
      return tr("Tailscale nu e instalat pe acest PC. Instalează-l de la tailscale.com, intră în cont, apoi revino aici.")
    case 'off':
      return tr("Tailscale nu e conectat pe PC, așa că telefonul nu poate ajunge aici. Pornește-l și intră în cont: Jolty pune adresa la loc singur.")
    case 'gone':
      return tr("Adresa pentru telefon lipsește din Tailscale. Apasă Repară ca să fie pusă la loc.")
    case 'taken':
      return tr("Tailscale partajează deja altceva pe portul 443 al acestui PC, iar Jolty nu înlocuiește ce ai pus tu. Oprește acea partajare în Tailscale, apoi apasă Repară.")
    case 'public':
      return tr("Adresa e deschisă spre internet prin Tailscale Funnel. Apasă Repară ca să fie din nou doar a dispozitivelor tale.")
    case 'consent':
      return tr("Tailscale Serve nu e activat în contul tău. Activează-l o dată, apoi apasă Repară.")
    case 'unreadable':
      return tr("Tailscale nu a spus ce partajează acum, așa că Jolty nu a schimbat nimic. Apasă Repară peste câteva clipe.")
    case 'port':
      return tr("Serverul pentru telefon nu a pornit: portul {port} e folosit de alt program. Închide-l, apoi apasă Repară.", { port })
    default:
      return tr("Tailscale nu a acceptat adresa: {detail}", { detail: p.detail || '?' })
  }
}

/** Use Jolty from a paired phone over Tailscale (main/remote.ts). Only shown in the desktop window. */
export function PhoneSettings() {
  const [st, setSt] = useState<RemoteStatus>()
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pairing, setPairing] = useState<Pairing>()
  const [left, setLeft] = useState(0)
  const [joined, setJoined] = useState('')
  const [copied, setCopied] = useState('')
  const total = useRef(300)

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

  // the code counts down to the second it stops working
  useEffect(() => {
    if (!pairing) return
    const tick = (): void => setLeft(Math.max(0, Math.round((pairing.until - Date.now()) / 1000)))
    tick()
    const t = setInterval(tick, 500)
    return () => clearInterval(t)
  }, [pairing])

  // a phone that used the code: the panel says so and folds away
  useEffect(() => {
    if (!pairing || !st) return
    const fresh = st.devices.find((d) => !pairing.known.includes(d.id))
    if (!fresh) return
    setJoined(fresh.name)
    setPairing(undefined)
  }, [st, pairing])
  // on its own: closing the pairing above would take a timer started there down with it, and the welcome stayed for good
  useEffect(() => {
    if (!joined) return
    const t = setTimeout(() => setJoined(''), 3600)
    return () => clearTimeout(t)
  }, [joined])

  // on the phone itself this card is about the phone: how it moves (the link is managed from the PC)
  if (document.documentElement.classList.contains('remote')) return <PhoneMotion />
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
    setJoined('')
    try {
      const p = await api.remote.pair()
      total.current = p.minutes * 60
      // set with the code: counted only a moment later, a new code showed as expired first
      setLeft(total.current)
      setPairing({ code: p.code, link: p.link, until: Date.now() + p.minutes * 60_000, known: now.devices.map((d) => d.id) })
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (what: 'link' | 'url', text: string): Promise<void> => {
    await api.app.copyText(text)
    setCopied(what)
    setTimeout(() => setCopied(''), 1600)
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
  // the address can come after the code (Tailscale was still connecting): the QR code appears then, without another press
  const link = pairing?.link ?? (pairing && st.url ? `${st.url}/#pair=${pairing.code}` : undefined)
  const online = st.devices.filter((d) => d.online).length
  const expired = Boolean(pairing) && left === 0
  const R = 46
  const ring = pairing ? (left / total.current) * 2 * Math.PI * R : 0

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
              <button className="btn ghost small" onClick={() => void copy('url', st.url!)}>
                {copied === 'url' ? <Check size={14} /> : <Copy size={14} />} {copied === 'url' ? tr("Copiat") : tr("Copiază")}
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
                  <b>{tr("{name} s-a conectat", { name: joined })}</b>
                  <span className="muted small">{tr("Gata, poți folosi Jolty de pe telefon.")}</span>
                </div>
              ) : (
                pairing && (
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
                          ? tr("Scanează codul QR cu camera telefonului (Tailscale trebuie să fie pornit pe el). Codul e valabil {n} minute și merge o singură dată.", { n: Math.round(total.current / 60) })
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
                          <button className="btn primary small" disabled={busy} onClick={() => void pair()}>
                            {tr("Cod nou")}
                          </button>
                        ) : (
                          <button className="btn small" onClick={() => void copy('link', link)}>
                            {copied === 'link' ? <Check size={14} /> : <Copy size={14} />} {copied === 'link' ? tr("Copiat") : tr("Copiază linkul")}
                          </button>
                        )}
                        <button className="btn ghost small" onClick={() => setPairing(undefined)}>
                          {tr("Închide")}
                        </button>
                      </div>
                    </div>
                  </div>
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
          {st.devices.length === 0 && <p className="muted small" style={{ margin: 0 }}>{tr("Niciun telefon împerecheat încă")}</p>}
          {st.devices.map((d) => (
            <div key={d.id} className="ph-device">
              <span className={`ph-dev-icon ${d.online ? 'on' : ''}`}>
                <Smartphone size={16} />
              </span>
              <span className="ph-dev-text">
                <b>{d.name}</b>
                <span className="muted small">
                  {d.online ? tr("Conectat acum") : d.lastSeen ? tr("Văzut ultima dată: {when}", { when: new Date(d.lastSeen).toLocaleString() }) : tr("Încă neconectat")}
                </span>
              </span>
              <button className="btn ghost small" disabled={busy} onClick={() => void run(() => api.remote.revoke(d.id))}>
                {tr("Elimină")}
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
