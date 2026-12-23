import { FolderPlus, Image as ImageIcon, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { approveFolder } from '../components/path-pics'
import { onPhone } from '../remote/save-image'
import { api } from '../store'

/** Images shown under the paths a chat mentions: on or off, and the folders they may be read from besides the usual ones. */
export function ImagePathsSettings({ s }: { s: AppSettings }) {
  const [now, setNow] = useState({ on: s.imagePreview !== false, folders: s.imageFolders ?? [] })
  // a folder can also be approved from the right-click menu of a path, or the switch changed on a phone
  useEffect(() => {
    const read = (): void => void api.app.settings().then((x) => setNow({ on: x.imagePreview !== false, folders: x.imageFolders ?? [] }))
    window.addEventListener('jolty:settings', read)
    return () => window.removeEventListener('jolty:settings', read)
  }, [])
  // folders are picked in the PC's own dialog
  const atPc = !onPhone()
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <label className="row" style={{ cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={now.on}
          onChange={(e) => {
            setNow({ ...now, on: e.target.checked })
            void api.app.saveSettings({ imagePreview: e.target.checked })
          }}
        />
        <span>
          <b>{tr("Previzualizează imaginile din căi")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Când un răspuns scrie calea unei imagini, o vezi mică sub acel rând. Se citesc doar imagini din folderul proiectului, din memoria ta, din fișierele temporare Jolty și din folderele de mai jos.")}
          </span>
        </span>
      </label>
      {now.folders.length > 0 && (
        <div className="pic-folders">
          {now.folders.map((dir) => (
            <div className="pic-folder" key={dir}>
              <ImageIcon size={13} aria-hidden />
              <span className="ellipsis" title={dir}>
                {dir}
              </span>
              {atPc && (
                <button className="btn ghost small icon" title={tr("Nu mai arăta imagini din acest folder")} aria-label={tr("Nu mai arăta imagini din acest folder")} onClick={() => void api.app.removeImageFolder(dir)}>
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {atPc && (
        <button className="btn small" style={{ marginTop: now.folders.length ? 0 : 12 }} title={tr("Alege un folder din care Jolty are voie să arate imagini")} onClick={() => void approveFolder()}>
          <FolderPlus size={14} /> {tr("Adaugă un folder")}
        </button>
      )}
    </div>
  )
}
