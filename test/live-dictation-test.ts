// Live dictation: which words are decided, where they sit in a box the user edits, and the engine process (a script in its place).
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { LiveWhisper } from '../src/main/voice-live'
import { agree, covered, LiveDictation, nonsense, RATE, type Pass, type Words } from '../src/shared/live-dictation'
import { findEdit, followEdit, writeRegion } from '../src/shared/live-field'

const none: Words = { solid: [], soft: [] }

test('a word is solid once two passes agree on it, and the last one of a pass always waits', () => {
  const a = agree(none, 'Salut! Aș vrea')
  assert.deepEqual(a, { solid: [], soft: ['Salut!', 'Aș', 'vrea'] })
  const b = agree(a, 'Salut, aș vrea să')
  assert.deepEqual(b, { solid: ['Salut,', 'aș', 'vrea'], soft: ['să'] })
  assert.deepEqual(agree(b, 'Salut, aș vrea să').soft, ['să'])
  const c = agree(b, 'Salut, aș vrea sunt buton')
  assert.deepEqual(c, { solid: ['Salut,', 'aș', 'vrea'], soft: ['sunt', 'buton'] })
})

test('solid words never change, whatever a later pass says; a pause decides all of them', () => {
  const w: Words = { solid: ['care', 'pornește'], soft: ['dictamenii'] }
  assert.deepEqual(agree(w, 'Care porneste dictarea când'), { solid: ['care', 'pornește'], soft: ['dictarea', 'când'] })
  // a pass that splits a word
  assert.deepEqual(agree({ solid: ['într-un', 'buton'], soft: [] }, 'într un buton nou'), { solid: ['într-un', 'buton'], soft: ['nou'] })
  assert.deepEqual(agree(w, 'care pornește dictarea.', true), { solid: ['care', 'pornește', 'dictarea.'], soft: [] })
  assert.equal(covered(['a', 'b'], []), 0)
})

test('looping passes are recognised, normal speech is not', () => {
  assert.ok(nonsense('it, it, it, it, it, it, it', 5))
  assert.ok(nonsense('p-e d-a p-e d-a p-e d-a p-e d-a p-e d-a p-e d-a', 8))
  assert.ok(nonsense(Array.from({ length: 30 }, (_, i) => `w${i}`).join(' '), 1))
  assert.ok(!nonsense('foarte, foarte, foarte bine și nu, nu, nu vreau', 4))
})

test('words go in at the cursor with the spaces they need, and carets keep their place', () => {
  const a = writeRegion('Buna lume', { from: 4, to: 4 }, 'draga')
  assert.equal(a.text, 'Buna draga lume')
  assert.deepEqual(a.region, { from: 4, to: 10 })
  assert.equal(a.move(4), 10)
  assert.equal(a.move(2), 2)
  assert.equal(a.move(9), 15)
  const b = writeRegion(a.text, a.region, 'draga mea')
  assert.equal(b.text, 'Buna draga mea lume')
  // the user moved the caret before the words, inside them, after them
  assert.equal(b.move(4), 4)
  assert.equal(b.move(7), 7)
  assert.equal(b.move(12), 16)
  assert.equal(writeRegion(b.text, b.region, '').text, 'Buna lume')
  assert.equal(writeRegion('ab', { from: 1, to: 1 }, 'x').text, 'a x b')
})

test('typing around the words moves them, typing inside them takes them over', () => {
  const r = { from: 5, to: 10 }
  assert.deepEqual(followEdit('Buna abcde', 'O, Buna abcde', r, 3), { region: { from: 8, to: 13 }, taken: false })
  assert.deepEqual(followEdit('Buna abcde', 'Buna abcde!', r, 11), { region: r, taken: false })
  assert.deepEqual(followEdit('Buna abcde', 'Buna abXcde', r, 8), { region: { from: 11, to: 11 }, taken: true })
  assert.deepEqual(followEdit('Buna abcde', '', r, 0), { region: { from: 0, to: 0 }, taken: true })
  // nothing heard yet: the words come after what is typed at their place
  assert.deepEqual(followEdit('Buna', 'Buna x', { from: 4, to: 4 }, 6), { region: { from: 6, to: 6 }, taken: false })
  // the caret tells which of two equal letters is the new one
  assert.deepEqual(findEdit('aaaa', 'aaaaa', 2), { at: 1, oldEnd: 1, newEnd: 2 })
  assert.deepEqual(findEdit('aaaa', 'aaaaa', -1), { at: 4, oldEnd: 4, newEnd: 5 })
})

/** Speech with numbered words, half a second each; -1 is silence. The transcriber reads the numbers back, the last one wrong when it is cut. */
function room(script: number[], o: { ms?: number; first?: string } = {}) {
  let clock = 0
  const shown: { solid: string; soft: string }[] = []
  const asked: { seconds: number; lang: string; prompt: string }[] = []
  const half = RATE / 2
  const sound = script.flatMap((w) => Array.from({ length: half }, (_, i) => (w < 0 || i > half * 0.8 ? 0 : 0.2 + w / 10000)))
  const live = new LiveDictation({
    now: () => clock,
    show: (solid, soft) => shown.push({ solid, soft }),
    transcribe: async (pcm, lang, prompt): Promise<Pass | undefined> => {
      asked.push({ seconds: pcm.length / RATE, lang, prompt })
      const words: string[] = []
      let run = 0
      let cur = -1
      const flush = (): void => {
        if (cur >= 0 && run > half * 0.3) words.push(run > half * 0.75 ? `w${cur}` : `cut${cur}`)
      }
      for (const x of pcm) {
        const v = x / 0x7fff
        const w = v < 0.1 ? -1 : Math.round((v - 0.2) * 10000)
        if (w !== cur) {
          flush()
          run = 0
          cur = w
        }
        run++
      }
      flush()
      return { text: words.join(' '), lang: 'ro', ms: o.ms ?? 300 }
    }
  })
  const play = async (from = 0, to = sound.length): Promise<void> => {
    for (let i = from; i < to; i += 4096) {
      clock += 256
      live.push(Float32Array.from(sound.slice(i, Math.min(to, i + 4096))))
      for (let k = 0; k < 6; k++) await Promise.resolve()
    }
  }
  return { live, play, shown, asked, sound }
}
const range = (a: number, b: number): number[] => Array.from({ length: b - a }, (_, i) => a + i)
const said = (a: number, b: number): string => range(a, b).map((i) => `w${i}`).join(' ')

test('words show up while speaking, solid ones only grow, and a pause makes all of them solid', async () => {
  const r = room([...range(1, 9), -1, -1, -1, ...range(9, 15), -1, -1, -1])
  r.live.begin()
  await r.play()
  assert.ok(r.shown.length >= 8)
  for (let i = 1; i < r.shown.length; i++) assert.ok(r.shown[i].solid.startsWith(r.shown[i - 1].solid), `${r.shown[i - 1].solid} -> ${r.shown[i].solid}`)
  assert.ok(r.shown.every((s) => !s.solid.includes('cut')))
  assert.deepEqual(r.shown.at(-1), { solid: said(1, 15), soft: '' })
})

test('minutes without a pause: every pass stays short and no word is lost or doubled', async () => {
  const r = room([...range(1, 121), -1, -1, -1])
  r.live.begin()
  await r.play()
  assert.ok(Math.max(...r.asked.map((a) => a.seconds)) < 20)
  const words = r.shown.at(-1)!.solid.split(' ')
  assert.equal(new Set(words).size, words.length)
  assert.ok(words.filter((w) => w.startsWith('w')).length >= 113, r.shown.at(-1)!.solid)
  assert.equal(r.live.pcm.length, r.sound.length)
})

test('silence is never sent, before the first word or after the last', async () => {
  const r = room([...Array(20).fill(-1), 1, 2, 3, 4, ...Array(20).fill(-1)])
  r.live.begin()
  await r.play()
  assert.ok(r.asked.length < 9, String(r.asked.length))
  assert.ok(r.asked.every((a) => a.seconds < 4))
  const quiet = room(Array(20).fill(-1))
  quiet.live.begin()
  await quiet.play()
  assert.equal(quiet.asked.length, 0)
  assert.equal(quiet.live.spoken, false)
})

test('a very quiet microphone and a noisy room both work, steady noise alone is not speech', async () => {
  const count = async (gain: number, noise: number, speech: boolean): Promise<number> => {
    let asked = 0
    let clock = 0
    const live = new LiveDictation({ now: () => clock, show: () => undefined, transcribe: async () => (asked++, { text: 'da', lang: 'ro', ms: 100 }) })
    live.begin()
    let seed = 1
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    for (let i = 0; i < 40; i++) {
      clock += 256
      // syllables: a third of a second loud, a sixth quiet
      live.push(Float32Array.from({ length: 4096 }, (_, k) => rand() * noise + (speech && (i * 4096 + k) % 8000 < 5300 ? Math.sin(k / 9) * gain : 0)))
      for (let k = 0; k < 6; k++) await Promise.resolve()
    }
    return asked
  }
  assert.ok((await count(0.002, 0.0002, true)) > 5)
  assert.ok((await count(0.4, 0.15, true)) > 5)
  assert.equal(await count(0, 0.1, false), 0)
  assert.equal(await count(0, 0.0003, false), 0)
})

test('words edited by the user are theirs: the next ones start fresh and the final pass reads only the rest', async () => {
  const r = room([...range(1, 9), -1, -1, -1, ...range(20, 26), -1, -1, -1])
  r.live.begin()
  const at = 11 * (RATE / 2)
  await r.play(0, at)
  assert.equal(r.shown.at(-1)!.solid, said(1, 9))
  assert.equal(r.live.taken, false)
  r.live.take()
  assert.equal(r.live.taken, true)
  assert.equal(r.live.spoken, false)
  await r.play(at)
  assert.equal(r.shown.at(-1)!.solid, said(20, 26))
  assert.ok(r.live.pcm.length < r.sound.length - 8 * (RATE / 2))
})

test('nothing runs before begin, a late begin catches up, and a PC too slow for it stops trying', async () => {
  const r = room(range(1, 60))
  await r.play(0, RATE * 25)
  assert.equal(r.asked.length, 0)
  r.live.begin()
  await r.play(RATE * 25)
  assert.ok(r.asked.every((a) => a.seconds <= 24), JSON.stringify(r.asked.map((a) => a.seconds)))
  const words = r.shown.at(-1)!
  assert.ok(`${words.solid} ${words.soft}`.includes('w55'))
  const slow = room(range(1, 80), { ms: 9000 })
  slow.live.begin()
  await slow.play()
  assert.equal(slow.asked.length, 3)
  assert.equal(slow.live.pcm.length, slow.sound.length)
})

const ENGINE = `
let buf = Buffer.alloc(0)
setTimeout(() => console.log(JSON.stringify({ ready: true })), 30)
process.stdin.on('end', () => process.exit(0))
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  for (;;) {
    const nl = buf.indexOf(10)
    if (nl < 0) return
    const [id, mode, lang, samples, prompt] = buf.toString('utf8', 0, nl).split(' ')
    const size = nl + 1 + Number(prompt) + Number(samples) * 2
    if (buf.length < size) return
    const p = buf.toString('utf8', nl + 1, nl + 1 + Number(prompt))
    buf = buf.subarray(size)
    if (p === 'die') process.exit(3)
    console.log(JSON.stringify(p === 'fail' ? { id: Number(id), error: 'dropped' } : { id: Number(id), text: ' ' + [mode, lang, samples, p].join('|'), lang: 'ro', ms: 5 }))
  }
})`

test('the engine process: answers find their question, a crash fails them and the next one starts it again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-live-'))
  const file = path.join(dir, 'engine.cjs')
  fs.writeFileSync(file, ENGINE)
  const w = new LiveWhisper(() => process.execPath, () => 'model', [file])
  try {
    assert.equal(w.running, false)
    const pcm = new Uint8Array(6400)
    const [a, b] = await Promise.all([w.hear(pcm, { live: true, lang: 'ro', prompt: 'ță' }), w.hear(pcm, { live: false, lang: 'auto' })])
    assert.equal(a.text, 'live|ro|3200|ță')
    assert.equal(b.text, 'final|auto|3200|')
    await assert.rejects(w.hear(pcm, { live: true, lang: 'ro', prompt: 'fail' }), /dropped/)
    assert.equal(w.running, true)
    await assert.rejects(w.hear(pcm, { live: true, lang: 'ro', prompt: 'die' }))
    assert.equal(w.running, false)
    assert.equal((await w.hear(pcm, { live: true, lang: 'en' })).text, 'live|en|3200|')
    w.stop()
    assert.equal(w.running, false)
    assert.equal((await w.hear(pcm, { live: true, lang: 'en' })).text, 'live|en|3200|')
  } finally {
    w.stop()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const missing = new LiveWhisper(() => path.join(dir, 'no.exe'), () => 'model')
  await assert.rejects(missing.warm())
  assert.equal(missing.running, false)
})
