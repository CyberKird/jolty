import { FileDown, Folder, FolderPlus, X } from 'lucide-react'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import '../components/path-pics.css'
import { onPhone } from '../remote/save-image'
import { api, errMsg, useStore } from '../store'

/** Where a model may save a file it takes from the browser (main/jbrowser/save-guard.ts). Both choices are made at the PC only. */
export function SavedFilesSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const atPc = !onPhone()
  const folders = s.saveFolders ?? []
  const run = (p: Promise<AppSettings>): void => void p.then(setS).catch((e) => useStore.getState().toast(errMsg(e), true))
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <FileDown size={16} color="var(--volt)" />
        <b>{tr("Fișiere salvate din browser")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {tr("Modelul poate salva un fișier sau date dintr-o pagină fără fereastra de salvare. Scrie doar în folderul proiectului, în folderul temporar Jolty și în folderele de mai jos, și nu înlocuiește niciodată un fișier.")}
      </p>
      {folders.length > 0 && (
        <div className="pic-folders">
          {folders.map((dir) => (
            <div className="pic-folder" key={dir}>
              <Folder size={13} aria-hidden />
              <span className="ellipsis" title={dir}>
                {dir}
              </span>
              {atPc && (
                <button className="btn ghost small icon" title={tr("Nu mai salva în acest folder")} aria-label={tr("Nu mai salva în acest folder")} onClick={() => run(api.app.removeSaveFolder(dir))}>
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {atPc && (
        <button className="btn small" title={tr("Alege un folder în care modelele au voie să salveze")} onClick={() => run(api.app.addSaveFolder())}>
          <FolderPlus size={14} /> {tr("Adaugă un folder")}
        </button>
      )}
      <label className="row" style={{ marginTop: 14, gap: 8, cursor: atPc ? 'pointer' : 'default' }}>
        <input type="checkbox" disabled={!atPc} checked={s.saveExecutables === true} onChange={(e) => run(api.app.saveSettings({ saveExecutables: e.target.checked }))} />
        <span>
          <b>{tr("Permite salvarea programelor și a scripturilor")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Fișiere ca .exe, .bat, .ps1 sau .js pot face orice pe PC dacă sunt deschise. Lasă debifat dacă nu ai nevoie. Se schimbă doar de la PC.")}
          </span>
        </span>
      </label>
    </div>
  )
}
