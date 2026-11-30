import { useEffect, useState } from 'react'
import { api } from '../store'
import './info-chips.css'

/** "DEV  branch @ hash" under the sidebar, only in a build that runs from source; an installed build shows nothing. */
export function DevBuild() {
  const [dev, setDev] = useState<{ branch?: string; hash?: string } | null>(null)
  useEffect(() => {
    let live = true
    void api.app.devBuild().then((d) => live && setDev(d)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!dev) return null
  const where = [dev.branch, dev.hash].filter(Boolean).join(' @ ')
  return (
    <div className="dev-build" title={where ? `DEV\n${where}` : 'DEV'}>
      <b>DEV</b>
      {where ? <span>{where}</span> : null}
    </div>
  )
}
