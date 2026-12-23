import { useEffect, useState } from 'react'
import type { SessionMeta } from '@shared/types'
import { rowSubtitle, runningTool, type RowState } from '@shared/row-subtitle'
import { tr } from '@shared/i18n'
import { api, resetAt, useStore } from '../store'

let enabled = true
let loaded = false
const listeners = new Set<(on: boolean) => void>()

function read(): void {
  void api.app.settings().then((s) => {
    enabled = s.sessionSubtitles !== false
    loaded = true
    listeners.forEach((l) => l(enabled))
  })
}

/** The "sessionSubtitles" setting (on unless false); follows a change made in Settings or on another device. */
export function useSubtitlesOn(): boolean {
  const [on, setOn] = useState(enabled)
  useEffect(() => {
    listeners.add(setOn)
    if (!loaded) read()
    else setOn(enabled)
    window.addEventListener('jolty:settings', read)
    return () => {
      listeners.delete(setOn)
      window.removeEventListener('jolty:settings', read)
    }
  }, [])
  return on
}

/** What the second line, the status mark and the clock of one sidebar row show (primitives only, so a row renders when its own line changes). */
export function useRowSub(s: SessionMeta): { state: RowState; subtitle: string; since?: number } {
  const state = useStore((st): RowState => (st.permissions[s.id]?.length ? 'waiting' : st.status[s.id] === 'running' ? 'running' : st.unseen[s.id] ? 'done' : undefined))
  const permission = useStore((st) => (state === 'waiting' ? st.permissions[s.id]?.[0]?.title : undefined))
  const step = useStore((st) => (state === 'running' ? st.plans[s.id]?.find((x) => x.status === 'active')?.text : undefined))
  const tool = useStore((st) => (state === 'running' && !st.plans[s.id]?.some((x) => x.status === 'active') ? runningTool(st.transcripts[s.id] || []) : undefined))
  const since = useStore((st) => (state === 'running' ? st.clocks[s.id]?.turn : undefined))
  // stopped by a usage limit: that says more than the last answer
  const stopped = s.limit && (s.limit.resumeAt ? tr("Limită atinsă, reia {when}", { when: resetAt(s.limit.resumeAt) }) : tr("Limită atinsă, așteaptă să continui"))
  return { state, subtitle: rowSubtitle({ state, permission, step, tool, snippet: stopped || s.lastSnippet }), since }
}
