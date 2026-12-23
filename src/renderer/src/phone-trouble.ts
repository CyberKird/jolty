// Paired phones cannot reach this PC and Jolty cannot repair it (main/remote-alarm.ts): one message, and a mark on Settings until it is solved.
import type { RemoteProblem } from '@shared/remote'
import { tr } from '@shared/i18n'
import { explain } from './pages/phone-problem'
import { useStore } from './store'

export function tellTrouble(problem: RemoteProblem, port: number): void {
  useStore.getState().toast(`${tr("Telefonul nu mai ajunge la acest PC.")} ${explain(problem, port)}`, true, { label: tr("Deschide setările telefonului"), run: openPhoneSettings })
}

/** Settings, on the tab and at the card of the phone. */
export function openPhoneSettings(): void {
  try {
    localStorage.setItem('jolty.settingsTab', 'general')
  } catch {
    // the tab is only a convenience
  }
  useStore.getState().setPage('settings')
  // the page loads its settings first, then draws the card
  let tries = 0
  const go = (): void => {
    const card = document.querySelector('.page .card.ph')
    if (card) card.scrollIntoView({ block: 'start' })
    else if (++tries < 40) window.setTimeout(go, 100)
  }
  window.setTimeout(go, 60)
}
