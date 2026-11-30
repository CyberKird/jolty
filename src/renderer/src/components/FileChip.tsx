import { memo, useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import type { FileInfo } from '@shared/types'
import { fileName, formatSize } from '@shared/file-size'
import { tr } from '@shared/i18n'
import { api } from '../store'
import { fileSize, knownSize } from './file-sizes'
import './info-chips.css'

/** Chips for the files a finished write or edit left on disk: name and size, a click shows the file in Explorer. */
export const FileChips = memo(function FileChips({ itemId, paths }: { itemId: string; paths: string[] }) {
  const key = paths.join('\n')
  const [infos, setInfos] = useState<FileInfo[]>(() => paths.map((p) => knownSize(p, itemId)).filter((x): x is FileInfo => Boolean(x)))
  useEffect(() => {
    let live = true
    void Promise.all(paths.map((p) => fileSize(p, itemId))).then((all) => live && setInfos(all))
    return () => {
      live = false
    }
    // paths is the same list as key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, itemId])
  const shown = infos.filter((i) => i.exists)
  if (!shown.length) return null
  return (
    <div className="file-chips">
      {shown.map((f) => (
        <button
          key={f.path}
          type="button"
          className="file-chip"
          title={`${f.path}\n${tr("Arată în Explorer")}`}
          onClick={() => void api.app.revealPath(f.path).catch(() => undefined)}
        >
          <FileText size={12} aria-hidden />
          <span className="file-chip-name">{fileName(f.path)}</span>
          <span className="file-chip-size">{formatSize(f.size)}</span>
        </button>
      ))}
    </div>
  )
})
