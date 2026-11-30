import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { tr } from '@shared/i18n'
import { api } from '../store'
import './info-chips.css'

/** The computer's name before the folder in the chat header, when the setting is on (it follows the setting live). */
export function MachineChip({ profileName }: { profileName?: string }) {
  const [name, setName] = useState('')
  useEffect(() => {
    let live = true
    const read = (): void => {
      void Promise.all([api.app.settings(), api.app.machineName()])
        .then(([s, host]) => live && setName(s.showMachine === true ? (s.machineLabel || '').trim() || host : ''))
        .catch(() => undefined)
    }
    read()
    window.addEventListener('jolty:settings', read)
    return () => {
      live = false
      window.removeEventListener('jolty:settings', read)
    }
  }, [])
  if (!name) return null
  return (
    <span className="machine-chip" title={`${tr("Calculator")}: ${name}${profileName ? `\n${tr("Profil")}: ${profileName}` : ''}`}>
      <span className="machine-chip-name">{name}</span>
      <ChevronRight size={11} aria-hidden />
    </span>
  )
}
