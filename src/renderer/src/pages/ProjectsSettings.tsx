import { FolderOpen, FolderSync, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { Select } from '../components/Select'
import { onPhone } from '../remote/save-image'
import { api, errMsg, useStore } from '../store'

/** The general Jolty folder, where a chat started without a project works: on or off, and where it is. */
export function ProjectsSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const toast = useStore((x) => x.toast)
  const [dir, setDir] = useState('')
  useEffect(() => {
    void api.app.projectsFolder().then(setDir).catch(() => undefined)
  }, [])
  const change = async (how: 'pick' | 'default'): Promise<void> => {
    try {
      setDir(await api.app.setProjectsFolder(how))
      setS(await api.app.settings())
    } catch (e) {
      toast(errMsg(e), true)
    }
  }
  const on = s.autoProject !== false
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <label className="row" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={on} onChange={async (e) => setS(await api.app.saveSettings({ autoProject: e.target.checked }))} />
        <span>
          <b>{tr("Proiect automat")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("O conversație fără folder ales lucrează în folderul Jolty: modelul folosește un proiect potrivit de acolo sau creează unul nou, iar conversația apare la acel proiect. Debifat, Jolty îți cere întâi un folder.")}
          </span>
        </span>
      </label>
      {on && (
        <div className="row" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
          <span className="small" style={{ flex: '1 1 200px' }}>{tr("O conversație nouă pornește pe")}</span>
          <Select className="select" style={{ width: 'auto' }} title={tr("Oricum ai lăsa aici, poți alege alt folder pentru o conversație din caseta de mesaj")} value={s.newChatFolder ?? 'auto'} onChange={async (e) => setS(await api.app.saveSettings({ newChatFolder: e.target.value as 'auto' | 'last' }))}>
            <option value="auto">{tr("Proiect automat")}</option>
            <option value="last">{tr("Ultimul folder ales")}</option>
          </Select>
        </div>
      )}
      {on && (
        <div className="row" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
          <FolderSync size={16} color="var(--volt)" aria-hidden />
          <span className="muted small mono ellipsis" style={{ flex: '1 1 200px', minWidth: 0 }} title={dir}>
            {dir}
          </span>
          {/* the folder is picked in the PC's own dialog */}
          {!onPhone() && (
            <>
              <button className="btn small" onClick={() => void change('pick')} title={tr("Alege unde stau proiectele noi. Cele de acum rămân unde sunt.")}>
                <FolderOpen size={13} /> {tr("Schimbă folderul")}
              </button>
              {s.projectsDir && (
                <button className="btn ghost small icon" onClick={() => void change('default')} title={tr("Înapoi la folderul implicit")} aria-label={tr("Înapoi la folderul implicit")}>
                  <RotateCcw size={13} />
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
