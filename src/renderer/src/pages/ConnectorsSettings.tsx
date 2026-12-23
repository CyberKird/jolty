// Settings, "Browser and computer": which connectors (MCP servers) start switched off in every chat that has no list of its own.
import { Plug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isOn, type ChatConnectors, type ConnectorInfo } from '@shared/connectors'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { ConnectorRow, groupConnectors } from '../components/ConnectorsMenu'
import { api, errMsg, useStore } from '../store'

export function ConnectorsSettings({ setS }: { setS: (v: AppSettings) => void }) {
  const toast = useStore((s) => s.toast)
  const [data, setData] = useState<ChatConnectors>()
  useEffect(() => {
    let gone = false
    void api.sessions.knownConnectors().then((d) => void (!gone && setData(d))).catch((e) => toast(errMsg(e), true))
    return () => {
      gone = true
    }
  }, [toast])
  const toggle = (c: ConnectorInfo): void => {
    if (!data) return
    const off = isOn(c) ? [...data.off, c.name] : data.off.filter((n) => n !== c.name)
    setData({ ...data, off, items: data.items.map((x) => (x.name === c.name ? { ...x, status: isOn(c) ? 'off' : 'unknown' } : x)) })
    // the page keeps a copy of the settings and saves all of it with its own button: it has to know
    void api.app.saveSettings({ mcpOffDefault: off }).then(setS).catch((e) => {
      setData(data)
      toast(errMsg(e), true)
    })
  }
  const pin = (c: ConnectorInfo): void => {
    if (!data) return
    const always = c.always ? data.always.filter((n) => n !== c.name) : [...data.always, c.name]
    setData({ ...data, always, items: data.items.map((x) => (x.name === c.name ? { ...x, always: !c.always } : x)) })
    void api.app.saveSettings({ mcpAlwaysDefault: always }).then(setS).catch((e) => {
      setData(data)
      toast(errMsg(e), true)
    })
  }
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <Plug size={16} color="var(--volt)" />
        <b>{tr("Conectori")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {tr("Ce e oprit aici pornește oprit în conversațiile noi, în sesiunile paralele și în cele programate. O conversație cu listă proprie (butonul Conectori de lângă mesaj) nu se schimbă.")}
      </p>
      <p className="muted small">
        {tr("Pe auto, un conector e la îndemâna modelului, dar uneltele lui ocupă loc în context abia când are nevoie de ele; conversația îți spune când și de ce a pornit.")}
      </p>
      {data && !data.items.length && <p className="muted small" style={{ margin: 0 }}>{tr("Niciun conector găsit pe acest PC.")}</p>}
      {data &&
        groupConnectors(data.items).map((g) => (
          <div className="conn-known-group" role="group" aria-label={g.label} key={g.source}>
            <div className="picker-group-head">{g.label}</div>
            <div className="conn-known">
              {g.items.map((c) => (
                <ConnectorRow key={c.name} c={c} role="switch" hint={isOn(c) ? tr("Clic: oprit în conversațiile noi") : tr("Clic: pornit în conversațiile noi")} onToggle={() => toggle(c)} onAlways={() => pin(c)} />
              ))}
            </div>
          </div>
        ))}
    </div>
  )
}
