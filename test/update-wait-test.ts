import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { endLeftovers, families, listProcs, type Proc } from '../src/main/orphans'
import { EngineTimers, nextCron } from '../src/main/engines/claude-timers'
import { readResume, Unread } from '../src/main/resume'
import { UpdateWaiter } from '../src/main/update-wait'
import type { UpdateHold, UpdateWaitMode } from '../src/shared/update-wait'

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const work: UpdateHold = { kind: 'working', sessionId: 'a', title: 'A' }

function waiter(): { w: UpdateWaiter; holds: UpdateHold[]; went: UpdateWaitMode[]; told: () => number } {
  const holds: UpdateHold[] = []
  const went: UpdateWaitMode[] = []
  let told = 0
  const w = new UpdateWaiter({ holds: () => [...holds], changed: () => told++, go: (m) => went.push(m) }, 60, 90, 10)
  return { w, holds, went, told: () => told }
}

test('it restarts only after the quiet time and the countdown, and never while something runs', async () => {
  const { w, holds, went } = waiter()
  holds.push(work)
  w.start('restart')
  await pause(250)
  assert.deepEqual(went, [])
  assert.deepEqual(w.state(), { mode: 'restart', holds: [work] })
  holds.length = 0
  await pause(30)
  assert.equal(w.state()?.at, undefined, 'a moment of silence is not the end: a queued message may go out')
  await pause(70)
  assert.ok(w.state()?.at, 'the countdown is shown')
  assert.deepEqual(went, [])
  await pause(130)
  assert.deepEqual(went, ['restart'])
  assert.equal(w.state(), undefined)
})

test('work that starts during the countdown takes it away, and it waits again', async () => {
  const { w, holds, went } = waiter()
  w.start('quit')
  await pause(90)
  assert.ok(w.state()?.at)
  holds.push(work)
  await pause(30)
  assert.equal(w.state()?.at, undefined)
  await pause(150)
  assert.deepEqual(went, [])
  holds.length = 0
  await pause(260)
  assert.deepEqual(went, ['quit'])
})

test('cancel stops it for good, and the windows hear of each change once', async () => {
  const { w, holds, went, told } = waiter()
  holds.push(work)
  w.start('restart')
  await pause(50)
  assert.equal(told(), 1, 'the same list is not sent at every look')
  w.cancel()
  assert.equal(told(), 2)
  assert.equal(w.state(), undefined)
  holds.length = 0
  await pause(250)
  assert.deepEqual(went, [])
  w.cancel()
  assert.equal(told(), 2)
})

const at = (s: string): number => new Date(s).getTime()

test('the next time of a cron line', () => {
  const now = at('2026-12-27T10:07:30')
  assert.equal(nextCron('*/5 * * * *', now), at('2026-12-27T10:10:00'))
  assert.equal(nextCron('7 * * * *', now), at('2026-12-27T11:07:00'))
  assert.equal(nextCron('0 9 * * 1-5', now), at('2026-12-28T09:00:00'), 'the 27th is a Sunday')
  assert.equal(nextCron('30 14 28 2 *', now), at('2027-02-28T14:30:00'))
  assert.equal(nextCron('0 0 1 * 7', now), at('2027-01-01T00:00:00'), 'both days named: either is enough')
  for (const bad of ['', '* * * *', '61 * * * *', 'a * * * *', '*/0 * * * *', '5-1 * * * *']) assert.equal(nextCron(bad, now), undefined, bad)
})

test('timers a model set: one wake up at a time, crons until they are deleted or have fired', () => {
  const now = at('2026-12-27T10:07:30')
  const t = new EngineTimers()
  t.done({ id: '1', name: 'ScheduleWakeup', input: { delaySeconds: 600 } }, '', now)
  t.done({ id: '2', name: 'ScheduleWakeup', input: { delaySeconds: 5 } }, '', now)
  assert.deepEqual(t.list(now), [{ until: now + 60_000 }], 'the engine keeps the last one, and never under a minute')
  assert.deepEqual(t.list(now + 60_000 + 91_000), [], 'fired: it became a turn')
  t.done({ id: '3', name: 'CronCreate', input: { cron: '*/5 * * * *' } }, 'Scheduled job ab12', now)
  t.done({ id: '4', name: 'CronCreate', input: { cron: '10 10 * * *', recurring: false } }, 'Scheduled job cd34', now)
  assert.deepEqual(t.list(now), [{ endless: true }, { until: at('2026-12-27T10:10:00') }])
  t.done({ id: '5', name: 'CronDelete', input: { id: 'ab12' } }, '', now)
  assert.deepEqual(t.list(now), [{ until: at('2026-12-27T10:10:00') }])
  assert.deepEqual(t.list(at('2026-12-27T10:12:00')), [])
  t.done({ id: '6', name: 'ScheduleWakeup', input: { delaySeconds: 600 } }, '', now)
  t.done({ id: '7', name: 'ScheduleWakeup', input: { stop: true } }, '', now)
  assert.deepEqual(t.list(now), [])
})

test('messages the engine never read are known by chat; an ended turn has read them all', () => {
  const u = new Unread()
  u.sent('a', '1')
  u.sent('a', '2')
  u.sent('b', '3')
  u.sent('temp', '4')
  u.read('a', '1')
  u.ended('b')
  assert.deepEqual(u.dump((id) => id !== 'temp'), { a: ['2'] })
  u.read('a', '2')
  assert.deepEqual(u.dump(() => true), { temp: ['4'] })
})

test('a chat whose engine read nothing yet had no answer to cut', () => {
  const u = new Unread()
  u.sent('a', '1')
  assert.ok(u.untouched('a'))
  u.read('a', '1')
  u.sent('a', '2')
  assert.ok(!u.untouched('a'), 'the first one is being answered')
  u.ended('a')
  assert.ok(!u.untouched('a'), 'nothing is left')
  u.sent('a', '3')
  assert.ok(u.untouched('a'))
})

test('resume.json: what was written comes back; anything else is nothing, never an error', () => {
  const r = { v: 1 as const, at: 5, restart: true, leads: { unseen: [['l', ['k']]] as [string, string[]][], paused: ['p'], told: [['k', { job: 'j', said: 's' }]] as [string, { job: string; said: string }][] }, cut: ['c'], unread: { c: ['m'] }, untouched: ['c'], timers: ['t'], lines: ['q'] }
  assert.deepEqual(readResume(JSON.parse(JSON.stringify(r))), r)
  for (const bad of [undefined, null, 'x', 3, [], {}, { v: 2, at: 1 }]) assert.equal(readResume(bad), undefined)
  assert.deepEqual(readResume({ v: 1, at: 1, leads: { unseen: [['l', 'no'], 4], told: [['k', {}]] }, cut: [1, 'c'], unread: [], timers: null }), {
    v: 1,
    at: 1,
    restart: false,
    leads: { unseen: [['l', []]], paused: [], told: [] },
    cut: ['c'],
    unread: {},
    untouched: [],
    timers: [], lines: []
  })
})

test('what an engine left running is told apart from what the user has open', () => {
  const p = (pid: number, parent: number, born = pid, window = false): Proc => ({ pid, parent, born: String(born), window })
  const all = [p(10, 1), p(11, 10), p(12, 11), p(13, 12, 13, true), p(14, 13), p(20, 1, 20, true), p(21, 20), p(30, 11, 5), p(1, 99, 1)]
  const got = families(all, 1).map((f) => [f.root.pid, f.below.map((x) => x.pid)])
  // 13 has a window and 20 too: they stay with what they started; 30 is older than its "parent", which only took the number
  assert.deepEqual(got, [[10, [11, 12]]])
})

test('the command an engine started ends with it, the one of an engine that stays does not', { skip: process.platform !== 'win32' }, async () => {
  const grand = "const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore',detached:true,windowsHide:true});console.log(c.pid);setTimeout(()=>{},60000)"
  const start = async (): Promise<{ root: ReturnType<typeof spawn>; below: number }> => {
    const root = spawn(process.execPath, ['-e', grand], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const below = Number(await new Promise<string>((r) => root.stdout!.once('data', (d) => r(String(d)))))
    return { root, below }
  }
  const alive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  const [a, b] = [await start(), await start()]
  try {
    const before = await listProcs(30000)
    assert.ok(before.some((x) => x.pid === a.below))
    a.root.kill()
    await pause(300)
    assert.ok(alive(a.below), 'Windows leaves it running')
    assert.equal(await endLeftovers(before, process.pid, 500), 1)
    await pause(300)
    assert.ok(!alive(a.below))
    assert.ok(alive(b.below))
  } finally {
    for (const pid of [a.below, b.below]) if (alive(pid)) process.kill(pid)
    a.root.kill()
    b.root.kill()
  }
})
