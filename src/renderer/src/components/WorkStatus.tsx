import { dateLocale, tr } from '@shared/i18n'
import { useLayoutEffect, useRef } from 'react'
import { activityText, LONG_STEP_MS, type Activity } from '@shared/activity'
import type { ChatItem, PermissionRequest } from '@shared/types'
import { workElapsed, workParts } from '@shared/work-status'
import { awaitingText } from '@shared/lead-wake'
import { fmtTokens, useStore } from '../store'
import { useNow } from './Tasks'
import { activityFor, stepSince, useQuiet } from './useActivity'
import { endKindNow, offerEnd, OrbitDots, readMark, withdrawEnd, type EndKind } from './OrbitDots'
import { useEffort } from './useEffort'
import './composer-status.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

const EMPTY: ChatItem[] = []
const NONE: PermissionRequest[] = []

/** What the turn does now, read from the store on the clock's tick (once a second), so streamed tokens re-render nothing here. */
function useActivityNow(sessionId: string, now: number, turn: number | undefined): { act: Activity; text: string; step?: string } {
  const st = useStore.getState()
  const items = st.transcripts[sessionId] || EMPTY
  const quiet = useQuiet(items)
  const drafts = Object.values(st.drafts[sessionId] || {}).sort((a, b) => a.at - b.at)
  const act = activityFor(items, st.permissions[sessionId] || NONE, drafts, runningChildren(st.sessions, st.status).get(sessionId) ?? 0, quiet, st.compactions[sessionId]?.active)
  const ran = act.step ? now - stepSince(act.step, now) : 0
  // a step that began with the turn has the turn's time already: its own would only repeat it
  const own = ran >= LONG_STEP_MS && now - (turn || now) - ran > 5000
  return { act, text: activityText(act), step: own ? workElapsed(ran) : undefined }
}

/**
 * Says the activity to a screen reader only when its words change, and not more often than every few seconds (the clock beside it
 * ticks every second and is not announced).
 */
function useSaid(words: string): string {
  const said = useRef({ words, at: 0 })
  const now = Date.now()
  if (said.current.words !== words && now - said.current.at > 4000) said.current = { words, at: now }
  return said.current.words
}

/** What the end beat says: the turn's answer is done, the user stopped it, or it failed. */
const END_WORDS: Record<EndKind, () => string> = {
  done: () => tr("Gata"),
  stopped: () => tr("S-a oprit"),
  error: () => tr("S-a oprit cu o eroare")
}

/**
 * The status mark of a turn that leaves without the line it sat in being drawn again (the task strip's clock): when the turn ended,
 * it offers where it was and how it looked to the footer of that turn, which plays the end from there.
 */
function useOfferOnLeave(sessionId: string, row: React.RefObject<HTMLElement | null>, effort: { position: number; tier: number }): void {
  const last = useRef({ effort })
  last.current = { effort }
  useLayoutEffect(
    () => () => {
      const status = useStore.getState().status[sessionId]
      if (status === 'running') return
      // read now, while it is still in the page (the cleanup runs before React takes it out)
      const kind = endKindNow(sessionId, status)
      const pose = readMark(row.current?.querySelector('.orbit-dots'), kind, last.current.effort)
      if (pose) offerEnd(() => pose)
    },
    [sessionId, row]
  )
}

/**
 * The quiet line above the composer while the model works: what it does, then the time: "Rulează comanda: npm test · 30 s · ↓2,7k
 * tokeni". A step that runs long shows its own time after its words ("Rulează comanda: npm run build · 7 min"); a turn that waits on a
 * command in the background or on the sessions it started says so. It ticks on its own clock, so the chat does not re-render each
 * second; the words fade in when they change. The tokens are the output the engine has reported so far. Its dots move for as long as
 * the turn runs, whatever else in the chat moves.
 *
 * `ending`: the turn just ended (the composer keeps this line a moment). The footer of the turn takes the mark over when there is one
 * (the dots then turn into the end mark down there); else the dots turn into the end mark here, the words say how it ended, and the
 * line leaves (`onEnded`).
 */
export function WorkStatus({ sessionId, ending, onEnded }: { sessionId: string; ending?: EndKind; onEnded?: () => void }) {
  const turn = useStore((s) => s.clocks[sessionId]?.turn)
  const out = useStore((s) => s.clocks[sessionId]?.out)
  const now = useNow(!ending)
  const effort = useEffort(sessionId)
  const row = useRef<HTMLDivElement>(null)
  const { act, text, step } = useActivityNow(sessionId, now, turn)
  const parts = workParts(now - (turn || now), out, tokens)
  // the time stops where the turn ended
  const held = useRef(parts)
  if (!ending) held.current = parts
  const { time, tokens: down } = ending ? held.current : parts
  const said = useSaid(ending ? END_WORDS[ending]() : text)
  const done = useRef(onEnded)
  done.current = onEnded
  useLayoutEffect(() => {
    if (!ending) return
    const leave = (): void => done.current?.()
    const taken = offerEnd(() => readMark(row.current?.querySelector('.orbit-dots'), ending, effort), leave)
    if (taken) return
    const t = setTimeout(() => {
      withdrawEnd()
      leave()
    }, 2000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ending])
  if (ending)
    return (
      <div className="work-status ending" data-end={ending} ref={row} title={END_WORDS[ending]()}>
        <OrbitDots effort={effort} clock={`work:${sessionId}`} end={ending} />
        <span className="work-status-text" aria-hidden="true">
          <span className="work-act">
            <span className="work-head">{END_WORDS[ending]()}</span>
          </span>
          <span className="work-meta">
            {` · ${time}`}
            {down && <span className="work-tokens">{` · ${down}`}</span>}
          </span>
        </span>
        <span className="sr-only" role="status" aria-live="polite">
          {said}
        </span>
      </div>
    )
  return (
    <div className="work-status" data-kind={act.kind} title={text} ref={row}>
      <OrbitDots effort={effort} clock={`work:${sessionId}`} />
      <span className="work-status-text" aria-hidden="true">
        <span className="work-act" key={text}>
          <span className="work-head">{act.head}</span>
          {act.detail && <span className="work-detail">{`: ${act.detail}`}</span>}
        </span>
        {act.live && <span className="work-live">{` · ${act.live}`}</span>}
        {step && <span className="work-step">{` · ${step}`}</span>}
        <span className="work-meta">
          {` · ${time}`}
          {down && <span className="work-tokens">{` · ${down}`}</span>}
        </span>
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  )
}

/**
 * The same clock folded into the task strip when the chat has a list: "Rulează comanda · 30 s · ↓2,7k tokeni" before the strip's
 * chevron, so no separate line sits between the strip and the composer. The strip names the task; this names the step. It ticks on its
 * own; the strip and the chat do not re-render with it. The tokens go first when the strip is narrow (task-strip CSS), then the words.
 */
export function StripClock({ sessionId }: { sessionId: string }) {
  const turn = useStore((s) => s.clocks[sessionId]?.turn)
  const out = useStore((s) => s.clocks[sessionId]?.out)
  const now = useNow(true)
  const effort = useEffort(sessionId)
  const row = useRef<HTMLSpanElement>(null)
  useOfferOnLeave(sessionId, row, effort)
  const { act, text, step } = useActivityNow(sessionId, now, turn)
  const { time, tokens: down } = workParts(now - (turn || now), out, tokens)
  const said = useSaid(text)
  return (
    <span className="tasks-clock" data-kind={act.kind} title={text} ref={row}>
      <OrbitDots effort={effort} clock={`work:${sessionId}`} />
      <span className="tasks-clock-act" key={act.head} aria-hidden="true">
        {act.head}
        {step ? ` · ${step}` : ''}
      </span>
      <span className="tasks-clock-time" aria-hidden="true">
        {time}
        {down && <span className="tasks-clock-tokens">{` · ${down}`}</span>}
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </span>
  )
}

/** How many sessions this chat started are working now (a lead that ended its turn and waits for them). */
export function useAwaiting(sessionId: string): number {
  return useStore((s) => runningChildren(s.sessions, s.status).get(sessionId) ?? 0)
}

// The selector runs on every store update, and a streaming answer updates the store dozens of times a second. Walking all the
// conversations each time (thousands on a used install) cost a quarter of the main thread, so the counts are built once per change
// of the session list or the status map, which streaming text never touches.
let countsFor: { sessions: unknown; status: unknown } | null = null
let counts = new Map<string, number>()
function runningChildren(sessions: ReturnType<typeof useStore.getState>['sessions'], status: ReturnType<typeof useStore.getState>['status']): Map<string, number> {
  if (countsFor && countsFor.sessions === sessions && countsFor.status === status) return counts
  const next = new Map<string, number>()
  for (const x of sessions) if (x.parentId && !x.leadClosed && status[x.id] === 'running') next.set(x.parentId, (next.get(x.parentId) ?? 0) + 1)
  countsFor = { sessions, status }
  counts = next
  return next
}

/** The same quiet line while the chat waits for its sessions: no model runs, Jolty wakes it when one ends. */
export function AwaitingStatus({ count }: { count: number }) {
  return (
    <div className="work-status awaiting" role="status">
      <span className="awaiting-mark" aria-hidden="true" />
      <span className="work-status-text">{awaitingText(count)}</span>
    </div>
  )
}
