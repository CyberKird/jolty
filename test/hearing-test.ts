// Sound for a model that hears: what is measured, how a video is cut into parts, what the model is told, and in which order Codex gets it.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import test from 'node:test'
import { accepts, formatAskable, readAskFiles } from '../src/main/ask-model'
import { mediaInput } from '../src/main/engines/codex-items'
import { hear, hearAll, HEAR_SECONDS, loudMoments, planParts, RATE, wav } from '../src/main/hearing'
import { ffmpegs } from '../src/main/video-frames'

const thuds = (seconds: number, at: number[]): Int16Array => {
  const pcm = new Int16Array(seconds * RATE)
  for (const t of at) for (let k = 0; k < RATE / 12; k++) pcm[Math.round(t * RATE) + k] = 20000 * Math.exp(-k / 500) * Math.sin((2 * Math.PI * 300 * k) / RATE)
  return pcm
}

test('loud moments are found to a hundredth of a second, and silence has none', () => {
  assert.deepEqual(loudMoments(thuds(4, [0.5, 1.37, 3.02])), [0.5, 1.37, 3.02])
  assert.deepEqual(loudMoments(new Int16Array(RATE)), [])
  const cut = thuds(4, [1.98, 2.5])
  assert.deepEqual([loudMoments(cut, 0, 2 * RATE), loudMoments(cut, 2 * RATE, 4 * RATE)], [[1.98], [0.5]], 'a sound that rings on into the next part is counted once')
  const many = loudMoments(thuds(10, Array.from({ length: 30 }, (_, i) => 0.2 + i * 0.3)))
  assert.equal(many.length, 12)
  assert.deepEqual(many, [...many].sort((a, b) => a - b))
})

test('a short video gets parts of two seconds, a long one longer parts', () => {
  const short = planParts({ seconds: 8, w: 480, h: 270 })
  assert.deepEqual([short.sheets.length, short.part, short.cols, short.rows, short.sheets[1][0]], [4, 2, 4, 4, 2.06])
  const long = planParts({ seconds: 600, w: 1080, h: 1920 })
  assert.deepEqual([long.sheets.length, long.part, long.cols, long.rows, long.sheets.flat().length], [8, 75, 8, 2, 128])
})

test('only a model that lists sound gets it', () => {
  const codex = { engine: 'codex' as const, auth: 'subscription' as const }
  assert.equal(accepts(codex, { hears: true }, 'audio'), true)
  assert.equal(accepts(codex, {}, 'audio'), false)
  assert.equal(accepts(codex, { hears: true }, 'video'), false, 'a video goes as frames and sound')
  const list = (plays: boolean): string => formatAskable([{ id: 'c', name: 'C', engine: 'codex', files: ['image'], framesVideo: true, plays, models: [{ id: 'a', label: 'a', hears: true }, { id: 'b', label: 'b' }] }])
  assert.match(list(true), /with the sound for a model marked "hears"[\s\S]* a: hears: takes audio files[^\n]*\n {4}b$/)
  assert.doesNotMatch(list(false), /hears/, 'without ffmpeg nothing is promised')
})

test('Codex gets pictures and sounds by path, in the order of the message', () => {
  const input = mediaInput([{ id: '1', name: 'a', mime: 'image/jpeg', data: 'aa' }, { id: '2', name: 'b', mime: 'audio/wav', data: wav(new Int16Array(10)).toString('base64') }, { id: '3', name: 'c', mime: 'image/png', data: 'aa' }])
  try {
    assert.deepEqual(input.map((i) => [i.type, path.extname(i.path)]), [['localImage', '.jpg'], ['localAudio', '.wav'], ['localImage', '.png']])
    assert.equal(fs.readFileSync(input[1].path).length, 64)
  } finally {
    for (const i of input) fs.rmSync(i.path, { force: true })
  }
})

test('a message and a conversation take only so much sound, and what is left out is said', async () => {
  const lefts: number[] = []
  const r = await hearAll(
    [1, 2, 3, 4].map((i) => ({ name: `${i}.mp3`, path: `${i}.mp3` })), 2, 9999,
    async (_f, name, left, picture, recording) => {
      lefts.push(left)
      if (name === '2.mp3') throw new Error('broken')
      return { media: [{ id: name, name, mime: 'image/jpeg', data: 'aa' }, { id: name, name, mime: 'audio/wav', data: 'aa' }], text: `picture ${picture} recording ${recording}`, frames: 1, seconds: 100 }
    }
  )
  assert.deepEqual(lefts, [HEAR_SECONDS, HEAR_SECONDS - 100, HEAR_SECONDS - 100])
  assert.match(r.text, /picture 3 recording 1[\s\S]*neither seen nor heard anything of "2\.mp3"[\s\S]*picture 4 recording 2[\s\S]*only the first 3/)
  assert.equal(r.seconds, 200)
})

test('real ffmpeg: a clip with a late sound, one without sound, a song, a full conversation and a file that is neither', async (t) => {
  const [exe] = await ffmpegs()
  if (!exe) return t.skip('no ffmpeg on this PC')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jolty-hearing-it's "))
  try {
    const at = (n: string): string => path.join(dir, n)
    const make = (...a: string[]): void => void execFileSync(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { windowsHide: true })
    fs.writeFileSync(at('t.wav'), wav(thuds(5, [0.7, 3.4])))
    make('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=5', '-i', at('t.wav'), '-c:v', 'mpeg4', '-c:a', 'aac', at('clip, [1].mp4'))
    // the sound track itself starts later than the picture
    make('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=5', '-itsoffset', '0.5', '-i', at('t.wav'), '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', at('late.mp4'))
    make('-i', at('clip, [1].mp4'), '-an', '-c', 'copy', at('mute.mp4'))
    make('-i', at('t.wav'), at('song.flac'))
    fs.writeFileSync(at('bad.mp3'), 'no sound')
    const moments = (text: string): number[] => [...text.matchAll(/louder at ([\d., ]+) s of/g)].flatMap((m) => m[1].split(',').map(Number))
    const near = (got: number[], want: number[]): void => assert.ok(got.length === want.length && got.every((g, i) => Math.abs(g - want[i]) <= 0.03), `${got} is not ${want}`)

    const clip = await hear(at('clip, [1].mp4'), 'clip.mp4', 600, 1, 1)
    assert.deepEqual(clip.media.map((m) => m.mime), ['image/jpeg', 'audio/wav', 'image/jpeg', 'audio/wav', 'image/jpeg', 'audio/wav'])
    near(moments(clip.text), [0.7, 3.4])
    assert.ok(Math.abs(clip.seconds - 5) < 0.1)
    near(moments((await hear(at('late.mp4'), 'late.mp4', 600, 1, 1)).text), [1.2, 3.9])

    const mute = await hear(at('mute.mp4'), 'mute.mp4', 600, 1, 1)
    assert.ok(mute.media.every((m) => m.mime === 'image/jpeg') && /has no sound/.test(mute.text))
    const full = await hear(at('clip, [1].mp4'), 'clip.mp4', 0, 1, 1)
    assert.ok(full.seconds === 0 && /not included: this conversation already holds/.test(full.text))

    const song = await hear(at('song.flac'), 'song.flac', 2, 1, 4)
    assert.match(song.text, /recording 4 is .*only its first 2 s.*: 0\.7\./)
    await assert.rejects(hear(at('bad.mp3'), 'bad.mp3', 600, 1, 1), /neither sound nor picture/)
    assert.equal(readAskFiles([at('song.flac')], (k) => k === 'audio', 'x').attachments[0].path, fs.realpathSync(at('song.flac')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
