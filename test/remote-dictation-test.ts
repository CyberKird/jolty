import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Parts } from '../src/main/remote-events'
import { Uploads } from '../src/renderer/src/remote/upload'
import { unpack } from '../src/main/remote-policy'
import { Resampler } from '../src/shared/resample'
import { pack } from '../src/shared/wire'

test('bytes from the phone arrive as the same bytes, everything else as it was', () => {
  const wav = Uint8Array.from({ length: 200_001 }, (_, i) => (i * 31) & 255)
  const args = [wav, 'auto', { a: 1 }, null, new Uint8Array(0)]
  // how it was: an object of numbers, which the PC refuses
  assert.equal(unpack(JSON.parse(JSON.stringify([wav])))[0] instanceof Uint8Array, false)
  const text = JSON.stringify(pack(args))
  assert.ok(text.length < wav.length * 1.4)
  const got = unpack(JSON.parse(text))
  assert.ok(got[0] instanceof Uint8Array)
  assert.deepEqual(Buffer.from(got[0] as Uint8Array), Buffer.from(wav))
  assert.deepEqual(got.slice(1, 4), args.slice(1, 4))
  assert.equal((got[4] as Uint8Array).length, 0)
  assert.deepEqual(unpack([{ $bytes: 'aa', x: 1 }, { $bytes: 5 }]), [{ $bytes: 'aa', x: 1 }, { $bytes: 5 }])
})

test('a big message goes in confirmed pieces, and after a cut only the missing ones go again', () => {
  const pc = new Parts(30e6)
  let sent: Array<{ k: string; i: number; n: number; d: string }> = []
  const up = new Uploads((m) => sent.push(m as (typeof sent)[0]))
  const text = JSON.stringify({ d: Array.from({ length: 100_000 }, (_, i) => i).join() })
  up.start('action-key-1', 7, text)
  assert.equal(sent.length, 3, 'three on their way, the rest wait for the PC')
  for (let i = 0; i < 5; i++) {
    const p = sent.shift()!
    assert.equal(pc.add(p.k, p.i, p.n, p.d), undefined)
    up.got(p.k, p.i)
  }
  // the line breaks with three pieces in the air; the call has another number on the new one
  sent = []
  up.start('action-key-1', 10, text)
  let whole: string | undefined | false
  let again = 0
  while (sent.length) {
    const p = sent.shift()!
    again++
    whole = pc.add(p.k, p.i, p.n, p.d)
    up.got(p.k, p.i)
  }
  assert.equal(whole, text)
  assert.equal(again, Math.ceil(text.length / 49152) - 5, 'only what the PC did not have')
  // the last word of the PC was lost: it says it has nothing, and the message goes once more from the start
  up.start('action-key-5', 11, text)
  let p5 = sent.shift()!
  up.got('action-key-5', p5.i)
  sent = []
  up.start('action-key-5', 12, text)
  p5 = sent[0]
  assert.equal((p5 as unknown as { more: boolean }).more, true)
  assert.equal(pc.has('action-key-5'), false)
  sent = []
  up.again('action-key-5')
  assert.equal(sent[0].i, 0)
  // limits: nothing odd, nothing endless
  for (const bad of [['short', 0, 1, 'x'], ['action-key-2', 2, 2, 'x'], ['action-key-2', 0, 9999, 'x'], ['action-key-2', 0, 1, 5]]) assert.equal(pc.add(bad[0], bad[1], bad[2], bad[3]), false)
  const small = new Parts(100)
  assert.equal(small.add('action-key-3', 0, 3, 'x'.repeat(60)), undefined)
  assert.equal(small.add('action-key-4', 0, 3, 'x'.repeat(60)), false)
})

const tone = (hz: number, rate: number, seconds: number): Float32Array => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate))
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)

test("an iPhone's 48000 and 44100 become 16000: same sound, same length, nothing folded back", () => {
  for (const rate of [48000, 44100, 24000, 16000, 8000]) {
    const run = (hz: number): Float32Array => {
      const r = new Resampler(rate, 16000)
      const x = tone(hz, rate, 2)
      const out: number[] = []
      for (let i = 0; i < x.length; i += 4096) out.push(...r.push(x.subarray(i, i + 4096)))
      return Float32Array.from(out)
    }
    const y = run(1000)
    assert.ok(Math.abs(y.length - 32000) < 60, `${rate}: ${y.length}`)
    const want = tone(1000, 16000, 2)
    let worst = 0
    for (let i = 200; i < y.length - 200; i++) worst = Math.max(worst, Math.abs(y[i] - want[i]))
    assert.ok(worst < 0.01, `${rate}: off by ${worst}`)
    // speech goes up to about 7 kHz here, and what is above 8 kHz must not come back as another tone
    if (rate > 24000) {
      assert.ok(rms(run(6500).subarray(200, 31000)) > 0.33, `${rate}: 6.5 kHz kept`)
      assert.ok(rms(run(10000).subarray(200, 31000)) < 0.003, `${rate}: 10 kHz gone`)
    }
  }
})
