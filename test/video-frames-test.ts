// A video for a model that takes none: which frames, how they are drawn (with the real ffmpeg, when this PC has one) and what the model is told.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import test from 'node:test'
import { ffmpegs, framesFor, parseVideoInfo, planSheets, sheetArgs, stamp, videoFrames } from '../src/main/video-frames'

test('reads length, size, turning and sound from what ffmpeg says', () => {
  const said = '  Duration: 00:01:05.50, start: 0.000000, bitrate: 1 kb/s\r\n  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080 [SAR 1:1 DAR 16:9], 30 fps\r\n  Stream #0:1: Audio: aac'
  assert.deepEqual(parseVideoInfo(said), { seconds: 65.5, w: 1920, h: 1080, sound: true })
  assert.deepEqual(parseVideoInfo(`${said}\r\n      displaymatrix: rotation of -90.00 degrees`), { seconds: 65.5, w: 1080, h: 1920, sound: true }, 'a phone held upright')
  assert.equal(parseVideoInfo('  Duration: N/A, start: 0\n  Stream #0:0: Video: vp8, yuv420p, 640x480, 1k tbr').seconds, undefined)
  assert.equal(parseVideoInfo('Stream #0:0: Audio: mp3\nStream #0:1: Video: png, rgb24, 500x500 (attached pic)').w, undefined, 'the cover of a song is no video')
})

test('frames are spread over the whole video, and a long one gets no more than two sheets', () => {
  const long = planSheets({ seconds: 3600, w: 1920, h: 1080 })
  assert.deepEqual([long.cols, long.rows, long.sheets.length, long.sheets.flat().length], [3, 3, 2, 18])
  assert.deepEqual([long.tileW, long.tileH], [512, 288])
  assert.ok(long.sheets[0][0] < 200 && long.sheets.flat().at(-1)! > 3400)
  const short = planSheets({ seconds: 1.5, w: 1080, h: 1920 })
  assert.deepEqual([short.cols, short.tileW, short.tileH, short.sheets], [5, 288, 512, [[0.25, 0.75, 1.25]]])
  assert.equal(planSheets({ seconds: 0.1, w: 100, h: 100 }).sheets.flat().length, 1)
  assert.deepEqual([stamp(7.25), stamp(185), stamp(3725)], ['7.3s', '3m05s', '1h02m05s'])
  assert.ok(sheetArgs('a.mp4', long, long.sheets[0], true).filter((a) => a === 'file,crypto,data').length === 9, 'a playlist called .mp4 cannot reach the network')
})

test('a video that gives no frames is said to the model and does not stop the others', async () => {
  const r = await framesFor(
    [1, 2, 3, 4].map((i) => ({ name: `${i}.mp4`, path: `${i}.mp4` })),
    2,
    async (_f, name, first) => {
      if (name === '1.mp4') throw new Error('broken')
      return { images: [{ id: name, name, mime: 'image/jpeg', data: 'aa' }], text: `picture ${first}`, frames: 5 }
    }
  )
  assert.equal(r.images.length, 2)
  assert.match(r.text, /not seen anything of the video "1\.mp4".*broken[\s\S]*picture 3[\s\S]*picture 4[\s\S]*only the first 3 videos/)
  assert.deepEqual(r.failed.map((f) => f.name), ['1.mp4', '4.mp4'])
})

test('no ffmpeg is an error that says so', async () => {
  const was = process.env.JOLTY_FFMPEG
  process.env.JOLTY_FFMPEG = 'off'
  await assert.rejects(videoFrames('x.mp4', 'x.mp4', 1), /no ffmpeg on this PC/)
  if (was === undefined) delete process.env.JOLTY_FFMPEG
  else process.env.JOLTY_FFMPEG = was
})

test('real ffmpeg: sheets of a video with sound, of one without a length, and a file that is no video', async (t) => {
  const [exe] = await ffmpegs()
  if (!exe) return t.skip('no ffmpeg on this PC')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jolty-frames-it's "))
  try {
    const make = (...a: string[]): void => void execFileSync(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { windowsHide: true })
    const clip = path.join(dir, 'clip, [1].mp4')
    make('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=duration=12', '-c:v', 'mpeg4', '-c:a', 'aac', clip)
    const r = await videoFrames(clip, 'clip.mp4', 1)
    assert.equal(r.images.length, 2)
    assert.equal(r.frames, 18)
    assert.match(r.text, /18 still frames.*attached pictures 1 and 2.*The sound is not included/)
    for (const i of r.images) assert.ok(Buffer.from(i.data!, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])))
    if (process.env.SHOTS_DIR) fs.writeFileSync(path.join(process.env.SHOTS_DIR, 'sheet.jpg'), Buffer.from(r.images[0].data!, 'base64'))
    const endless = path.join(dir, 'recording.webm')
    make('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=3', '-c:v', 'libvpx', '-live', '1', '-f', 'webm', endless)
    const e = await videoFrames(endless, 'recording.webm', 3)
    assert.match(e.text, /\(3\.0s, 320x240\)|\(2\.9s, 320x240\)/)
    assert.match(e.text, /attached picture 3\..*The video has no sound/)
    const fake = path.join(dir, 'fake.mp4')
    fs.writeFileSync(fake, 'not a video')
    await assert.rejects(videoFrames(fake, 'fake.mp4', 1), /no picture in it/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
