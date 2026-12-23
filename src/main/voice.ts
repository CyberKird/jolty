// Voice input: what you say into the composer's microphone, transcribed on this PC by whisper.cpp.
// whisper-cli is built with Vulkan (.github/workflows/whisper.yml), so it runs on any GPU and falls back to the
// CPU. whisper-live (voice-live.ts), built from the same source, keeps the model loaded while you dictate: the words show up while
// you speak, and the final pass does not wait for a new load. Without it whisper-cli does the final pass alone.
// The model, Whisper large-v3 turbo (as good as large-v3 for dictation, several times faster), is
// downloaded once into the data folder.
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { app } from 'electron'
import { dataDir } from './store'
import { LiveWhisper, type Heard } from './voice-live'

const MODEL = 'ggml-large-v3-turbo-q5_0.bin'
const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL}`

export function exe(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'whisper', 'whisper-cli.exe') : path.resolve('build/whisper/whisper-cli.exe')
}
const liveExe = (): string => path.join(path.dirname(exe()), 'whisper-live.exe')
const model = (): string => path.join(dataDir(), 'models', MODEL)

const resident = new LiveWhisper(liveExe, model)
const canLive = (): boolean => fs.existsSync(liveExe()) && fs.existsSync(model())

export function status(): { engine: boolean; model: boolean; sizeMB: number; live: boolean } {
  return { engine: fs.existsSync(exe()), model: fs.existsSync(model()), sizeMB: 574, live: canLive() }
}

/** loads the model ahead of the first words; false when this build or this PC cannot keep it loaded */
export async function warm(): Promise<boolean> {
  if (!canLive()) return false
  return resident.warm().then(
    () => true,
    () => false
  )
}

/** one quick pass over the last seconds of a running dictation; undefined when it was dropped for a newer one or failed */
export async function live(pcm: Uint8Array, lang: string, prompt: string): Promise<Heard | undefined> {
  if (!canLive()) return undefined
  return resident.hear(pcm, { live: true, lang, prompt }).catch(() => undefined)
}

export const stop = (): void => resident.stop()

/** the samples of the renderer's own WAV: 16 kHz mono 16 bit after a 44 byte header */
function samples(wav: Uint8Array): Uint8Array | undefined {
  const b = Buffer.from(wav.buffer, wav.byteOffset, wav.length)
  return b.toString('latin1', 36, 40) === 'data' && b.readUInt32LE(24) === 16000 && b.readUInt16LE(22) === 1 && b.readUInt16LE(34) === 16 ? wav.subarray(44) : undefined
}

let pulling: Promise<void> | undefined
/** fetches the model once (a second call waits for the first); a cut download never counts as done */
export function download(progress: (done: number, total: number) => void): Promise<void> {
  pulling ??= (async () => {
    const target = model()
    const part = target + '.part'
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const res = await fetch(MODEL_URL, { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`download failed: ${res.status}`)
    const total = Number(res.headers.get('content-length')) || 0
    const out = fs.createWriteStream(part)
    // a disk that fills up ends the download with an error the page shows, not a crash or a wait without end
    let broken: Error | undefined
    out.on('error', (e) => (broken = e))
    let done = 0
    let told = 0
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      done += chunk.length
      if (!broken && !out.write(chunk)) await new Promise((r) => out.once('drain', r).once('close', r))
      if (broken) break
      if (done - told > 4e6) progress((told = done), total)
    }
    if (!broken) await new Promise<void>((ok) => out.once('close', ok).end())
    if (broken) {
      fs.rmSync(part, { force: true })
      throw broken
    }
    // a ggml model starts with the magic "lmgg" and is hundreds of MB
    const head = Buffer.alloc(4)
    const fd = fs.openSync(part, 'r')
    fs.readSync(fd, head, 0, 4, 0)
    fs.closeSync(fd)
    if (head.toString('latin1') !== 'lmgg' || (total && done !== total)) throw new Error('the download is not a whole whisper model')
    fs.renameSync(part, target)
    progress(done, total || done)
  })().finally(() => (pulling = undefined))
  return pulling
}

/** a 16 kHz mono WAV from the renderer in, the text out */
export async function transcribe(wav: Uint8Array, lang = 'auto'): Promise<string> {
  if (!fs.existsSync(exe()) || !fs.existsSync(model())) throw new Error('voice input is not set up')
  // only when the live words already loaded the model: without them dictation costs and works exactly as whisper-cli alone
  const pcm = resident.running ? samples(wav) : undefined
  if (pcm) {
    try {
      return (await resident.hear(pcm, { live: false, lang })).text
    } catch {
      // the resident engine failed (out of video memory, a driver reset): whisper-cli starts from nothing
      resident.stop()
    }
  }
  const file = path.join(os.tmpdir(), `jolty-voice-${process.pid}-${Date.now()}.wav`)
  fs.writeFileSync(file, wav)
  try {
    const out = await new Promise<Buffer>((ok, fail) => {
      const p = spawn(exe(), ['-m', model(), '-f', file, '-l', lang, '-nt', '-np', '-t', String(Math.min(8, os.cpus().length))], { windowsHide: true })
      const chunks: Buffer[] = []
      p.stdout.on('data', (d: Buffer) => chunks.push(d))
      p.on('error', fail)
      p.on('close', (code) => (code === 0 ? ok(Buffer.concat(chunks)) : fail(new Error(`whisper exited with ${code}`))))
    })
    // utf8 decoded once, whole: a chunk can end in the middle of a character
    return out.toString('utf8').replace(/\s+/g, ' ').trim()
  } finally {
    fs.rmSync(file, { force: true })
  }
}
