// The timers a model sets inside its own engine process (wake up later, cron): the process forgets them when it
// ends, so a restart of Jolty has to know they are there. Read from the tool calls, because the engine has no way to
// list them from outside. Monitors are background tasks and are counted with those.

export interface EngineTimer {
  /** the next time it fires, when known */
  until?: number
  /** repeats until the model takes it away */
  endless?: boolean
}

/** a timer that has fired starts a turn; one that is still here after this long never will */
const LATE_MS = 90_000

/** One field of a cron line, as the set of values it allows. */
function field(text: string, min: number, max: number): Set<number> | undefined {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|\d+(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!m) return undefined
    const step = m[3] ? Number(m[3]) : 1
    const from = m[1] === '*' ? min : parseInt(m[1], 10)
    const to = m[1] === '*' || (m[3] && !m[2]) ? max : m[2] ? Number(m[2]) : from
    if (step < 1 || from < min || to > max || from > to) return undefined
    for (let i = from; i <= to; i += step) out.add(i)
  }
  return out
}

/** The next minute after `now` a five field cron line names, in local time; undefined for one that cannot be read. */
export function nextCron(expr: string, now: number): number | undefined {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return undefined
  const [min, hour, dom, month, dow] = [field(parts[0], 0, 59), field(parts[1], 0, 23), field(parts[2], 1, 31), field(parts[3], 1, 12), field(parts[4], 0, 7)]
  if (!min || !hour || !dom || !month || !dow) return undefined
  if (dow.has(7)) dow.add(0)
  const day = (d: Date): boolean => {
    const a = dom.has(d.getDate())
    const b = dow.has(d.getDay())
    // cron's own rule: with both named, either is enough
    return parts[2] !== '*' && parts[4] !== '*' ? a || b : a && b
  }
  const d = new Date(now)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (!month.has(d.getMonth() + 1) || !day(d)) {
      d.setDate(d.getDate() + 1)
      d.setHours(0, 0, 0, 0)
      continue
    }
    if (hour.has(d.getHours()) && min.has(d.getMinutes())) return d.getTime()
    d.setMinutes(d.getMinutes() + 1)
  }
  return undefined
}

export class EngineTimers {
  private all = new Map<string, EngineTimer & { text: string }>()
  private wake?: number

  /** a tool call that ended well */
  done(call: { id: string; name: string; input?: unknown }, output: string, now: number): void {
    const input = (call.input ?? {}) as Record<string, unknown>
    if (call.name === 'ScheduleWakeup') {
      // one at a time: a new one takes the place of the last
      this.wake = input.stop === true ? undefined : now + Math.min(3600, Math.max(60, Number(input.delaySeconds) || 0)) * 1000
    } else if (call.name === 'CronCreate') {
      const endless = input.recurring !== false
      this.all.set(call.id, { text: output, ...(endless ? { endless } : {}), until: nextCron(String(input.cron ?? ''), now) })
    } else if (call.name === 'CronDelete') {
      const id = String(input.id ?? '')
      if (id) for (const [k, t] of this.all) if (t.text.includes(id)) this.all.delete(k)
    }
  }

  clear(): void {
    this.all.clear()
    this.wake = undefined
  }

  list(now: number): EngineTimer[] {
    if (this.wake && now > this.wake + LATE_MS) this.wake = undefined
    for (const [k, t] of this.all) if (!t.endless && t.until && now > t.until + LATE_MS) this.all.delete(k)
    return [...(this.wake ? [{ until: this.wake }] : []), ...[...this.all.values()].map(({ until, endless }) => (endless ? { endless } : { until }))]
  }
}
