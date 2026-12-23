import { Bell, BellOff, Gauge, LoaderCircle, Pencil, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LineTest, RemoteDevice, RemoteStatus } from '@shared/remote'
import { tr } from '@shared/i18n'
import { api, errMsg } from '../store'

/** What a test of the line found, in words: the way, the time, and what it feels like. */
export function lineText(t: LineTest): string {
  const way = t.path === 'direct' ? tr("Legătură directă, {ms} ms.", { ms: t.ms }) : t.path === 'relay' ? tr("Prin releul Tailscale {name}, {ms} ms.", { name: t.relay ? `(${t.relay})` : '', ms: t.ms }).replace(/ +/g, ' ').replace(' ,', ',') : tr("Răspunde în {ms} ms.", { ms: t.ms })
  const feel = t.ms < 120 ? tr("Se simte imediat.") : t.ms < 350 ? tr("Bun, cu o mică întârziere.") : tr("Lent: Jolty merge, dar răspunde greu.")
  // a relay is not a fault: where the phone is now, the network lets no straight line through
  return `${way} ${feel}${t.path === 'relay' && t.ms >= 120 ? ` ${tr("Rețeaua telefonului nu lasă acum o legătură directă; pe alt Wi-Fi sau pe date mobile poate fi mai rapid.")}` : ''}`
}

/** The button that tests a line and the sentence with what it found. */
export function LineButton({ test, disabled, title }: { test: () => Promise<LineTest>; disabled?: boolean; title: string }) {
  const [state, setState] = useState<{ busy?: boolean; text?: string; bad?: boolean }>({})
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const go = async (): Promise<void> => {
    setState({ busy: true })
    const next = await test().then(
      (t) => ({ text: lineText(t) }),
      (e) => ({ text: errMsg(e), bad: true })
    )
    if (alive.current) setState(next)
  }
  return (
    <>
      <button className="btn ghost small ph-line-go" disabled={disabled || state.busy} title={title} onClick={() => void go()}>
        {state.busy ? <LoaderCircle size={14} className="ph-spin" /> : <Gauge size={14} />} {state.busy ? tr("Se testează…") : tr("Testează conexiunea")}
      </button>
      {state.text && (
        <p className={`small ph-line ${state.bad ? 'ph-error' : ''}`} role="status">
          {state.text}
        </p>
      )}
    </>
  )
}

/** A phone's name, with a pencil that turns it into a field. Enter or leaving the field keeps it, Esc does not. */
export function DeviceName({ device, busy, onSave, onEditing }: { device: Pick<RemoteDevice, 'id' | 'name'>; busy?: boolean; onSave: (name: string) => Promise<unknown>; onEditing?: (on: boolean) => void }) {
  const [text, setText] = useState<string>()
  const box = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const editing = text !== undefined
  useEffect(() => {
    onEditing?.(editing)
    if (editing) box.current?.select()
    // only when the field comes or goes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])
  const end = (keep: boolean): void => {
    if (done.current) return
    done.current = true
    const name = (text ?? '').trim()
    setText(undefined)
    if (keep && name && name !== device.name) void onSave(name)
  }
  if (editing)
    return (
      <input
        ref={box}
        className="input ph-name-box"
        value={text}
        maxLength={40}
        autoFocus
        aria-label={tr("Numele telefonului")}
        placeholder={tr("De exemplu: iPhone-ul meu")}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => end(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') end(true)
          if (e.key === 'Escape') {
            e.stopPropagation()
            end(false)
          }
        }}
      />
    )
  return (
    <span className="ph-name">
      <b className="ellipsis">{device.name}</b>
      <button
        className="ph-mini"
        disabled={busy}
        title={tr("Schimbă numele")}
        aria-label={tr("Schimbă numele")}
        onClick={() => {
          done.current = false
          setText(device.name)
        }}
      >
        <Pencil size={13} />
      </button>
    </span>
  )
}

/** The paired phones: name, last visit, notifications, a test of the line, removal. */
export function PhoneDevices({ devices, busy, run }: { devices: RemoteDevice[]; busy: boolean; run: (job: () => Promise<RemoteStatus | void>) => Promise<void> }) {
  if (!devices.length) return <p className="muted small" style={{ margin: 0 }}>{tr("Niciun telefon împerecheat încă")}</p>
  return devices.map((d) => {
    const app = devices.find((x) => x.from === d.id)
    const parent = devices.find((x) => x.id === d.from)
    return (
      <div key={d.id} className="ph-device">
        <span className={`ph-dev-icon ${d.online ? 'on' : ''}`}>
          <Smartphone size={16} />
        </span>
        <span className="ph-dev-text">
          <DeviceName device={d} busy={busy} onSave={(name) => run(() => api.remote.rename(d.id, name))} />
          <span className="muted small">
            {d.online ? tr("Conectat acum") : d.lastSeen ? tr("Văzut ultima dată: {when}", { when: new Date(d.lastSeen).toLocaleString() }) : tr("Încă neconectat")}
          </span>
          {parent && <span className="muted small">{tr("Împerecheat prin {name}: se elimină odată cu el.", { name: parent.name })}</span>}
        </span>
        <span className="ph-dev-acts">
          {d.notify && (
            <button className="btn ghost small ph-bell" disabled={busy} title={tr("Notificările sunt pornite pe acest telefon. Apasă ca să le oprești; se pornesc din nou doar de pe telefon.")} onClick={() => void run(() => api.remote.quiet(d.id))}>
              <Bell size={14} className="ph-bell-on" />
              <BellOff size={14} className="ph-bell-off" /> {tr("Oprește notificările")}
            </button>
          )}
          <LineButton
            disabled={!d.online}
            title={d.online ? tr("Vezi dacă telefonul ajunge direct la PC sau printr-un releu și cât de repede răspunde.") : tr("Telefonul nu e conectat acum. Deschide Jolty pe el și încearcă din nou.")}
            test={() => api.remote.testLine(d.id)}
          />
          <button className="btn ghost small" disabled={busy} title={app ? tr("Se elimină și {name}, care s-a împerecheat prin el.", { name: app.name }) : undefined} onClick={() => void run(() => api.remote.revoke(d.id))}>
            {tr("Elimină")}
          </button>
        </span>
      </div>
    )
  })
}
