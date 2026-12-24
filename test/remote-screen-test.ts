import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DisplayInfo } from '../src/main/computer/geometry'
import type { Ev } from '../src/main/computer/plan'
import { LADDER } from '../src/main/remote-screen-adapt'
import { avcLevel, capsFloor, parseCaps } from '../src/main/remote-screen-caps'
import { BIN_AUDIO, BIN_JPEG, BIN_VIDEO, HEAD_AUDIO, HEAD_JPEG, HEAD_VIDEO, RemoteScreen, type EncoderConfig, type ScreenClient, type ScreenSource, type ScreenVideo, type VideoChunk } from '../src/main/remote-screen'

// the phone's screen: who may look, what is sent, how touches become input, and that everything lets go when it ends
const displays: DisplayInfo[] = [
  { index: 0, id: 1, x: 0, y: 0, w: 2560, h: 1440, primary: true, scaleFactor: 1 },
  { index: 1, id: 2, x: 2560, y: 0, w: 1920, h: 1080, primary: false, scaleFactor: 1 }
]
const source: ScreenSource = {
  displays: () => displays,
  cursor: () => ({ x: 1280, y: 720 }),
  frame: async (d, edge) => ({ jpeg: Buffer.from(`frame-${d.index}-${edge}`), width: 100, height: 50 })
}

type Phone = ScreenClient & { json: Array<Record<string, unknown>>; bin: Buffer[] }

function phone(id: string): Phone {
  const json: Array<Record<string, unknown>> = []
  const bin: Buffer[] = []
  return { id, json, bin, send: (m) => json.push(m as Record<string, unknown>), sendBinary: (b) => bin.push(b), backlog: () => 0 }
}

const calm = () => [{ model: '', speed: 0, times: { idle: 1e9, user: 0, nice: 0, sys: 0, irq: 0 } }]
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !f(); i++) await wait(20)
  assert.ok(f(), 'timed out')
}
const lastInfo = (p: Phone): { display: number } => p.json.filter((j) => j.op === 'info').at(-1) as { display: number }

function make(allowed = true) {
  const played: Ev[][] = []
  const state = { allowed, changes: 0 }
  const screen = new RemoteScreen(source, async () => ({ play: async (e) => void played.push(e) }), () => state.allowed, () => state.changes++)
  return { screen, played, state }
}

test('refused while the PC has not allowed it', () => {
  const { screen } = make(false)
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start' })
  assert.deepEqual(p.json[0], { t: 'screen', op: 'denied', reason: 'off' })
  assert.equal(screen.viewing(), 0)
})

test('start tells the displays, then sends frames with the cursor, and waits for the phone to take each', async () => {
  const { screen } = make()
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start' })
  const info = p.json[0] as { display: number; width: number; displays: unknown[] }
  assert.equal(info.display, 0)
  assert.equal(info.width, 2560)
  assert.equal(info.displays.length, 2)
  await until(() => p.bin.length === 1)
  assert.equal(p.bin[0][0], BIN_JPEG, 'a JPEG picture')
  assert.equal(p.bin[0].readUInt16LE(1), Math.round(0.5 * 65534), 'cursor x in the header')
  assert.match(p.bin[0].subarray(HEAD_JPEG).toString(), /^frame-0-/)
  assert.equal(p.bin[0].readUInt32LE(5), 1, 'numbered for the ack')
  await wait(150)
  assert.equal(p.bin.length, 1, 'no second picture before the phone answers, and it did not change anyway')
  screen.handle(p, { t: 'screen', op: 'ack', seq: 1 })
  screen.stopAll()
})

test('switching display sends that display, and a display that does not exist is ignored', async () => {
  const { screen } = make()
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start' })
  await until(() => p.bin.length === 1)
  screen.handle(p, { t: 'screen', op: 'display', index: 1 })
  assert.equal(lastInfo(p).display, 1)
  await until(() => p.bin.length === 2)
  assert.match(p.bin[1].subarray(HEAD_JPEG).toString(), /^frame-1-/)
  screen.handle(p, { t: 'screen', op: 'display', index: 9 })
  assert.equal(lastInfo(p).display, 1)
  screen.stopAll()
})

test('touches become input at the right place of the right display', async () => {
  const { screen, played } = make()
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start', display: 1 })
  screen.handle(p, { t: 'screen', op: 'click', x: 0.5, y: 0.5, button: 'l', count: 2 })
  await until(() => played.length === 1)
  assert.deepEqual(played[0][0], ['m', 0, 2560 + Math.round(0.5 * 1919), Math.round(0.5 * 1079)])
  assert.equal(played[0].filter((e) => e[0] === 'b').length, 4, 'two clicks, press and release each')
  screen.handle(p, { t: 'screen', op: 'wheel', notches: 3 })
  await until(() => played.length === 2)
  assert.equal(played[1].length, 3)
  assert.equal(played[1][0][2], -120, 'down on the phone is a wheel turn towards the user')
  screen.handle(p, { t: 'screen', op: 'wheel', notches: 2, horizontal: true })
  await until(() => played.length === 3)
  assert.deepEqual(played[2].map((e) => [e[2], e[3]]), [[120, 1], [120, 1]], 'right on the phone is right in Windows')
  screen.handle(p, { t: 'screen', op: 'wheel', notches: -1, horizontal: true })
  await until(() => played.length === 4)
  assert.deepEqual([played[3][0][2], played[3][0][3]], [-120, 1])
  screen.handle(p, { t: 'screen', op: 'text', text: 'ab\n' })
  await until(() => played.length === 5)
  assert.deepEqual(played[4].map((e) => e[0]), ['c', 'c', 'k', 'k'])
  screen.handle(p, { t: 'screen', op: 'key', combo: 'ctrl+shift+t' })
  await until(() => played.length === 6)
  assert.deepEqual(played[5].filter((e) => e[0] === 'k' && e[3] === 1).map((e) => e[2]), [0x11, 0x10, 0x54])
  screen.handle(p, { t: 'screen', op: 'key', combo: 'nonsense+key' })
  screen.handle(p, { t: 'screen', op: 'click', x: 5, y: -2 })
  await until(() => played.length === 7)
  assert.deepEqual(played[6][0], ['m', 0, 2560 + 1919, 0], 'coordinates are clamped to the display')
  screen.stopAll()
})

test('moves are merged while the helper is busy: only the newest runs', async () => {
  const played: Ev[][] = []
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  const screen = new RemoteScreen(source, async () => ({ play: async (e) => (played.push(e), played.length === 1 ? gate : undefined) }), () => true)
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start' })
  screen.handle(p, { t: 'screen', op: 'move', x: 0.1, y: 0.1 })
  await until(() => played.length === 1)
  for (let i = 2; i <= 9; i++) screen.handle(p, { t: 'screen', op: 'move', x: i / 10, y: 0.5 })
  release()
  await wait(100)
  assert.equal(played.length, 2, 'one move for the whole burst')
  assert.equal(played[1][0][2], Math.round(0.9 * 2559))
  screen.stopAll()
})

test('the last phone leaving lets go of buttons and modifiers; the kill key ends it for everyone', async () => {
  const { screen, played, state } = make()
  const a = phone('a')
  const b = phone('b')
  screen.handle(a, { t: 'screen', op: 'start' })
  screen.handle(b, { t: 'screen', op: 'start' })
  screen.handle(a, { t: 'screen', op: 'down', x: 0.2, y: 0.2 })
  await until(() => played.length === 1)
  screen.drop(a)
  assert.equal(screen.viewing(), 1)
  assert.equal(played.length, 1, 'still held for the other phone')
  screen.stopAll('stopped')
  assert.deepEqual(b.json.at(-1), { t: 'screen', op: 'ended', reason: 'stopped' })
  await until(() => played.length === 2)
  assert.ok(played[1].some((e) => e[0] === 'b' && e[2] === 'l' && e[3] === 0), 'the left button is let go')
  assert.ok(state.changes >= 3, 'the PC window is told each time')
  assert.equal(screen.viewing(), 0)
})

test('switching the setting off at the PC ends an open view at the next message', () => {
  const { screen, state } = make()
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start' })
  state.allowed = false
  screen.handle(p, { t: 'screen', op: 'click', x: 0.5, y: 0.5 })
  assert.deepEqual(p.json.at(-1), { t: 'screen', op: 'ended', reason: 'off' })
  assert.equal(screen.viewing(), 0)
})

// ---------------------------------------------------------------- video

function fakeVideo(over: { fail?: boolean } = {}) {
  const log = { starts: [] as number[], stops: 0, keys: 0, configs: [] as EncoderConfig[] }
  let onV: (c: VideoChunk) => void = () => undefined
  let onA: (c: { ts: number; data: Buffer }) => void = () => undefined
  const video: ScreenVideo = {
    available: () => true,
    start: async (d, opts) => {
      if (over.fail) throw new Error('no encoder')
      log.starts.push(d.index)
      log.configs.push(opts.config)
      return { codec: 'avc1.64002A', width: 1920, height: 1080, audio: opts.audio }
    },
    stop: () => void log.stops++,
    keyframe: () => void log.keys++,
    configure: (c) => void log.configs.push(c),
    onVideo: (cb) => (onV = cb),
    onAudio: (cb) => (onA = cb)
  }
  return { video, log, video$: (c: VideoChunk) => onV(c), audio$: (c: { ts: number; data: Buffer }) => onA(c) }
}

function withVideo(v: ScreenVideo, startLevel?: number) {
  const played: Ev[][] = []
  const screen = new RemoteScreen(source, async () => ({ play: async (e) => void played.push(e) }), () => true, () => undefined, v, { startLevel, cpus: calm })
  return { screen, played }
}

const chunk = (key: boolean, text: string): VideoChunk => ({ key, ts: 1000, data: Buffer.from(text) })

test('a phone that can play video gets the stream: the codec in info, whole pictures first, sound if asked', async () => {
  const f = fakeVideo()
  // at the top step: the sound is the first thing a weak link loses, so a phone starting low gets it a moment later
  const { screen } = withVideo(f.video, 0)
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start', video: true, audio: true })
  await until(() => p.json.some((j) => j.op === 'info'))
  const info = p.json.find((j) => j.op === 'info') as { video?: { codec: string; audio: boolean } }
  assert.equal(info.video?.codec, 'avc1.64002A')
  assert.equal(info.video?.audio, true)
  assert.ok(f.log.keys >= 1, 'a whole picture was asked for at the start')
  f.video$(chunk(false, 'delta-before-key'))
  assert.equal(p.bin.length, 0, 'no delta before the first whole picture')
  f.video$(chunk(true, 'KEY'))
  f.video$(chunk(false, 'not-yet'))
  assert.equal(p.bin.length, 1, 'before the first answer: one chunk at a time')
  screen.handle(p, { t: 'screen', op: 'ack', seq: 1 })
  f.video$(chunk(true, 'KEY'))
  screen.handle(p, { t: 'screen', op: 'ack', seq: 2 })
  p.bin.splice(1, 1)
  f.video$(chunk(false, 'delta'))
  f.audio$({ ts: 5, data: Buffer.from('opus') })
  assert.equal(p.bin.length, 3)
  assert.equal(p.bin[0][0], BIN_VIDEO)
  assert.equal(p.bin[0][1], 1, 'flagged as a whole picture')
  assert.equal(p.bin[0].readDoubleLE(2), 1000)
  assert.equal(p.bin[0].readUInt32LE(10), 1, 'numbered')
  assert.equal(p.bin[0].subarray(HEAD_VIDEO).toString(), 'KEY')
  assert.equal(p.bin[2][0], BIN_AUDIO)
  assert.equal(p.bin[2].readUInt32LE(9), 4, 'one count for pictures and sound')
  assert.equal(p.bin[2].subarray(HEAD_AUDIO).toString(), 'opus')
  screen.stopAll()
  assert.equal(f.log.stops, 1, 'the encoder stops with the last viewer')
})

test('a phone that cannot play video, or asks for no sound, gets what it can use', async () => {
  const f = fakeVideo()
  const { screen } = withVideo(f.video)
  const jpeg = phone('j')
  screen.handle(jpeg, { t: 'screen', op: 'start' })
  await until(() => jpeg.bin.length === 1)
  assert.equal(jpeg.bin[0][0], BIN_JPEG)
  assert.equal(f.log.starts.length, 0, 'the encoder is not started for a JPEG phone')
  const quiet = phone('q')
  screen.handle(quiet, { t: 'screen', op: 'start', video: true })
  await until(() => quiet.json.some((j) => j.op === 'info'))
  f.video$(chunk(true, 'K'))
  f.audio$({ ts: 1, data: Buffer.from('x') })
  assert.equal(quiet.bin.length, 1, 'video yes, sound no')
  assert.equal(jpeg.bin.length, 1, 'the JPEG phone gets no video chunks')
  screen.stopAll()
})

test('a phone that falls behind loses pictures until the next whole one', async () => {
  const f = fakeVideo()
  const { screen } = withVideo(f.video)
  let backlog = 0
  const p = { ...phone('slow'), backlog: () => backlog } as ReturnType<typeof phone>
  screen.handle(p, { t: 'screen', op: 'start', video: true })
  await until(() => p.json.some((j) => j.op === 'info'))
  f.video$(chunk(true, 'K1'))
  screen.handle(p, { t: 'screen', op: 'ack', seq: 1 })
  backlog = 2_000_000
  const keysBefore = f.log.keys
  f.video$(chunk(false, 'lost'))
  assert.equal(p.bin.length, 1, 'the late picture was dropped')
  assert.ok(f.log.keys > keysBefore, 'a whole picture was asked for')
  backlog = 0
  f.video$(chunk(false, 'still-skipped'))
  assert.equal(p.bin.length, 1, 'nothing torn: deltas wait for the whole picture')
  f.video$(chunk(true, 'K2'))
  f.video$(chunk(false, 'ok'))
  assert.equal(p.bin.length, 3)
  screen.stopAll()
})

test('a link that stops answering gets a smaller step, and the encoder is told', async () => {
  const f = fakeVideo()
  const played: Ev[][] = []
  const screen = new RemoteScreen(source, async () => ({ play: async (e) => void played.push(e) }), () => true, () => undefined, f.video, { tickMs: 50, cpus: calm })
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start', video: true })
  await until(() => p.json.some((j) => j.op === 'info'))
  const first = f.log.configs[0]
  f.video$(chunk(true, 'K'))
  // no ack ever comes: the chunk in the air grows old, which is latency
  await until(() => f.log.configs.length > 1)
  const later = f.log.configs.at(-1)!
  assert.ok(later.bps < first.bps, `bitrate down (${first.bps} -> ${later.bps})`)
  await until(() => p.json.some((j) => j.op === 'net'))
  const n = p.json.find((j) => j.op === 'net') as { lat: number; step: string; mode: string }
  assert.equal(n.mode, 'video')
  assert.ok(n.lat > 0 && typeof n.step === 'string', 'the phone is told how its link looks')
  screen.stopAll()
})

test('no encoder: the phone gets pictures and is told why', async () => {
  const f = fakeVideo({ fail: true })
  const { screen } = withVideo(f.video)
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start', video: true })
  await until(() => p.bin.length === 1)
  assert.equal(p.bin[0][0], BIN_JPEG)
  assert.ok(p.json.some((j) => j.op === 'warn' && /no encoder/.test(String(j.message))))
  assert.equal((p.json.find((j) => j.op === 'info') as { video?: unknown }).video, undefined)
  screen.stopAll()
})

test('video phones get the pointer beside the picture', async () => {
  const f = fakeVideo()
  const { screen } = withVideo(f.video)
  const p = phone('a')
  screen.handle(p, { t: 'screen', op: 'start', video: true })
  await until(() => p.json.some((j) => j.op === 'cursor'))
  const c = p.json.find((j) => j.op === 'cursor') as { x: number; y: number }
  assert.equal(c.x, 0.5)
  assert.equal(c.y, 0.5)
  screen.stopAll()
})

// ---------------------------------------------------------------- what each phone decodes

test('the encoder makes only what every watching phone decodes: profile, size and rate', async () => {
  const f = fakeVideo()
  const { screen } = withVideo(f.video, 0)
  // a low-end Android: Main and Baseline, up to 720p30
  const weak = phone('android')
  screen.handle(weak, { t: 'screen', op: 'start', video: true, caps: { profiles: ['main', 'baseline', 'nonsense'], maxEdge: 1280, maxFps: 30 } })
  await until(() => weak.json.some((j) => j.op === 'info'))
  const c = f.log.configs.at(-1)!
  assert.equal(c.profile, 'main')
  assert.ok(c.width <= 1280 && c.fps <= 30, `capped (${c.width}x${c.height}@${c.fps})`)
  assert.equal(c.level, '3.1')
  assert.equal(c.codec, 'avc1.4D401F')
  screen.stopAll()
})

test('two phones: the weaker decoder sets the profile; a phone that sends no caps is taken to play anything', async () => {
  const f = fakeVideo()
  const { screen } = withVideo(f.video, 0)
  const old = phone('old-page')
  screen.handle(old, { t: 'screen', op: 'start', video: true })
  await until(() => old.json.some((j) => j.op === 'info'))
  assert.equal(f.log.configs.at(-1)!.profile, 'high')
  assert.equal(f.log.configs.at(-1)!.codec, 'avc1.64002A', '1080p60 is level 4.2')
  const base = phone('baseline-only')
  screen.handle(base, { t: 'screen', op: 'start', video: true, caps: { profiles: ['baseline'], maxEdge: 1920, maxFps: 60 } })
  await until(() => base.json.some((j) => j.op === 'info'))
  await until(() => f.log.configs.at(-1)!.profile === 'baseline')
  screen.stopAll()
})

test('caps from a phone are checked at the door', () => {
  assert.equal(parseCaps(undefined), undefined)
  assert.equal(parseCaps({ profiles: ['x'] }), undefined, 'no known profile')
  assert.deepEqual(parseCaps({ profiles: ['baseline'], maxEdge: 99999, maxFps: -5 }), { profiles: ['baseline'], maxEdge: 3840, maxFps: 1 })
  assert.equal(avcLevel(1920, 1080, 60).name, '4.2')
  assert.equal(avcLevel(1920, 1080, 30).name, '4.0')
  assert.equal(avcLevel(1280, 720, 30).name, '3.1')
  assert.equal(avcLevel(640, 360, 10).name, '3.0')
  assert.equal(avcLevel(3840, 2160, 30).name, '5.1')
  assert.equal(avcLevel(3840, 2160, 60).name, '5.2')
  assert.equal(avcLevel(2560, 1440, 30).name, '5.0')
  assert.equal(capsFloor({ profiles: ['main'], maxEdge: 1280, maxFps: 30 }), 2, 'a 720p30 phone climbs no higher than the 2 Mbit/s step')
  assert.equal(capsFloor({ profiles: ['high'], maxEdge: 1920, maxFps: 60 }), 0, 'a 1080p60 phone still gets the top step, cut to 1080p')
  assert.equal(capsFloor({ profiles: ['high'], maxEdge: 3840, maxFps: 60 }), 0)
})

// ---------------------------------------------------------------- sharpness

const uhd: DisplayInfo[] = [{ index: 0, id: 7, x: 0, y: 0, w: 3840, h: 2160, primary: true, scaleFactor: 1.5 }]

test('a 4K screen goes at its own pixels to a phone that decodes 4K (text read zoomed in stays sharp)', async () => {
  const f = fakeVideo()
  const src: ScreenSource = { ...source, displays: () => uhd }
  const screen = new RemoteScreen(src, async () => ({ play: async () => undefined }), () => true, () => undefined, f.video, { startLevel: 0, cpus: calm })
  const iphone = phone('iphone')
  screen.handle(iphone, { t: 'screen', op: 'start', video: true, caps: { profiles: ['high', 'main', 'baseline'], maxEdge: 3840, maxFps: 60 } })
  await until(() => iphone.json.some((j) => j.op === 'info'))
  const c = f.log.configs.at(-1)!
  assert.deepEqual([c.width, c.height, c.fps, c.level, c.codec], [3840, 2160, 60, '5.2', 'avc1.640034'])
  screen.stopAll()
})

test('a phone that decodes only 1080p gets the same screen cut to 1080p, still at 60 fps', async () => {
  const f = fakeVideo()
  const src: ScreenSource = { ...source, displays: () => uhd }
  const screen = new RemoteScreen(src, async () => ({ play: async () => undefined }), () => true, () => undefined, f.video, { startLevel: 0, cpus: calm })
  const p = phone('older')
  screen.handle(p, { t: 'screen', op: 'start', video: true, caps: { profiles: ['high'], maxEdge: 1920, maxFps: 60 } })
  await until(() => p.json.some((j) => j.op === 'info'))
  const c = f.log.configs.at(-1)!
  assert.deepEqual([c.width, c.height, c.fps], [1920, 1080, 60])
  screen.stopAll()
})

test('steps give up pictures per second before pixels; JPEG pictures stay small', () => {
  for (let i = 1; i < LADDER.length; i++) {
    assert.ok(LADDER[i].edge <= LADDER[i - 1].edge, `${LADDER[i].name}: never sharper than the step above`)
    assert.ok(LADDER[i].bps < LADDER[i - 1].bps)
    assert.ok(LADDER[i].jpegEdge <= 1920)
  }
  assert.equal(LADDER[1].edge, LADDER[0].edge, 'a link short of 60 fps first loses frames, not sharpness')
  // at every step the picture is at least 1.4 times as wide as it was before (1920, 1920, 1280, 960, 854, 640, 640)
  const before = [1920, 1920, 1280, 960, 854, 640, 640]
  before.forEach((e, i) => assert.ok(LADDER[i].edge >= e * 1.4, `${LADDER[i].name}`))
})
