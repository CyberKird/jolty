import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { tr } from '@shared/i18n'
import { LiveDictation } from '@shared/live-dictation'
import { Resampler } from '@shared/resample'
import { api, errMsg, useStore } from './store'

const RATE = 16000
/** one recording from the phone goes in one message: ended by itself, words kept, before it is too big for the line */
const PHONE_MAX_S = 600
const onPhone = (): boolean => document.documentElement.classList.contains('remote')

/** 16-bit mono PCM WAV, what whisper.cpp reads */
function wav(pcm: Int16Array): Uint8Array {
  const n = pcm.length
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string): void => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true)
  v.setUint32(28, RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 2, true)
  new Int16Array(buf, 44).set(pcm)
  return new Uint8Array(buf)
}

/** Jolty listens while you talk (mascot/brain.ts) */
const tell = (what: 'listen' | 'done'): boolean => window.dispatchEvent(new CustomEvent('jolty:voice', { detail: what }))

export type DictationState = 'idle' | 'rec' | 'busy'

/** The message box a dictation writes in (live-text.tsx). */
export interface DictationTarget {
  /** the recording runs: the words go where the cursor is now. `taken`: call it when the user edits the words on the screen; `finish`: ends the recording, words kept. */
  begin(taken: () => void, finish: () => void): void
  /** solid words stay, soft ones may still change */
  show(solid: string, soft: string): void
  /** the final text; '' keeps what is on the screen, undefined takes the words out again. Not `ok`: a message waiting for it is not sent. */
  end(text: string | undefined, ok?: boolean): void
}

export interface Dictation {
  state: DictationState
  secs: number
  /** the mic level (0..1) is written to this element as --lvl while recording */
  level: RefObject<HTMLButtonElement | null>
  /** quiet: no question about the first download of the model (push-to-talk cannot answer it with a key held) */
  start(quiet?: boolean): Promise<void>
  /** keep: transcribe and hand over the words; otherwise drop them. Safe to call while the microphone is still opening. */
  stop(keep: boolean): void
}

/**
 * The recording behind dictation, shared by the mic button (click, talk, click) and push-to-talk (hold a key): the words
 * are transcribed on this PC by Whisper and written into `target`, live while you talk where the PC keeps up; nothing leaves it.
 * Esc drops a recording. A plain function in place of a box (the pill over a selection) gets the final text only, with no live passes.
 */
export function useDictation(target: DictationTarget | ((text: string) => void)): Dictation {
  const [state, setState] = useState<DictationState>('idle')
  const [secs, setSecs] = useState(0)
  const toast = useStore((s) => s.toast)
  const level = useRef<HTMLButtonElement | null>(null)
  const rec = useRef<{ stop: (keep: boolean) => void } | null>(null)
  /** the microphone is opening: a stop that comes now is applied the moment it is ready */
  const opening = useRef<{ stop?: boolean } | null>(null)
  const box = useRef(target)
  box.current = target

  useEffect(
    () => () => {
      if (opening.current) opening.current.stop = false
      rec.current?.stop(false)
    },
    []
  )
  useEffect(() => {
    if (state !== 'rec') return
    const t0 = Date.now()
    const timer = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 250)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // Esc drops the recording and nothing else (it would also stop a running answer)
      e.stopPropagation()
      rec.current?.stop(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearInterval(timer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [state])

  const start = useCallback(
    async (quiet = false): Promise<void> => {
      if (rec.current || opening.current) return
      const pending: { stop?: boolean } = {}
      opening.current = pending
      try {
        const st = await api.voice.status()
        if (!st.engine) return toast(tr("Dictarea nu e inclusă în această versiune Jolty."), true)
        if (!st.model) {
          // the model is fetched at the PC only
          if (onPhone()) return toast(tr("Prima dictare descarcă modelul pe PC: apasă o dată microfonul în Jolty de pe PC."), true)
          if (quiet) return toast(tr("Prima dictare descarcă modelul: apasă o dată butonul cu microfonul."), true)
          if (!window.confirm(tr("Dictarea transcrie pe PC-ul tău cu Whisper large-v3 turbo. Modelul are {v0} MB și se descarcă o singură dată. Îl descarc acum?", { v0: st.sizeMB }))) return
          try {
            await api.voice.download()
          } catch (e) {
            return toast(errMsg(e), true)
          }
        }
        let stream: MediaStream
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
        } catch {
          return toast(tr("Nu am acces la microfon."), true)
        }
        const to = box.current
        const field: DictationTarget = typeof to === 'function' ? { begin: () => undefined, show: () => undefined, end: (text) => text && to(text) } : to
        // every recording goes through it: it keeps the sound. The passes start only where the words can show while you talk.
        const heard = new LiveDictation({
          transcribe: (pcm, lang, prompt) => api.voice.live(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), lang, prompt),
          show: (solid, soft) => field.show(solid, soft)
        })
        // a phone records at its own rate (Safari on an iPhone ignores or mangles another one): it is brought to 16000 here
        const phone = onPhone()
        const ctx = phone ? new AudioContext() : new AudioContext({ sampleRate: RATE })
        // iOS makes it suspended when the tap is a few steps back: without this nothing is recorded
        if (phone && ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
        let recorded = 0
        const to16k = phone ? new Resampler(ctx.sampleRate, RATE) : undefined
        const src = ctx.createMediaStreamSource(stream)
        // ScriptProcessor is deprecated but needs no worklet file; move to an AudioWorklet if Chromium drops it
        const proc = ctx.createScriptProcessor(4096, 1, 1)
        proc.onaudioprocess = (e) => {
          const d = e.inputBuffer.getChannelData(0)
          heard.push(to16k ? to16k.push(d) : d)
          recorded += d.length / ctx.sampleRate
          if (phone && recorded > PHONE_MAX_S) return rec.current?.stop(true)
          let sum = 0
          for (let i = 0; i < d.length; i += 16) sum += d[i] * d[i]
          level.current?.style.setProperty('--lvl', Math.min(1, Math.sqrt(sum / (d.length / 16)) * 6).toFixed(2))
        }
        src.connect(proc)
        proc.connect(ctx.destination)
        // a phone call, or iOS taking the microphone: what was said so far is written
        if (phone) stream.getTracks().forEach((t) => (t.onended = () => rec.current?.stop(true)))
        let edited = false
        rec.current = {
          stop: (keep) => {
            rec.current = null
            proc.disconnect()
            src.disconnect()
            stream.getTracks().forEach((t) => t.stop())
            void ctx.close()
            heard.stop()
            tell('done')
            const pcm = heard.pcm
            // too short for a word (a second click right away), or nothing said after the words the user took over
            if (!keep || pcm.length < RATE / 2 || (heard.taken && !heard.spoken)) {
              field.end(keep ? '' : undefined)
              return setState('idle')
            }
            setState('busy')
            // one full pass over everything, whatever the live ones made of it
            const finish = async (sound: Int16Array): Promise<void> => {
              const text = await api.voice.transcribe(wav(sound))
              if (!edited) return field.end(text)
              // the words were edited while this pass ran: they stay as the user wants them, only what was not on the screen yet is added
              edited = false
              if (heard.spoken && heard.pcm.length >= RATE / 2) return finish(heard.pcm)
              field.end('')
            }
            finish(pcm)
              .catch((e) => {
                field.end('', false)
                toast(errMsg(e), true)
              })
              .finally(() => setState('idle'))
          }
        }
        field.begin(
          () => {
            heard.take()
            edited = !rec.current
          },
          () => rec.current?.stop(true)
        )
        // loading the model takes a moment: what is said meanwhile is kept and shows up with the first pass
        if (st.live && typeof to !== 'function' && !document.documentElement.classList.contains('remote'))
          void api.app
            .settings()
            .then((s) => s.liveDictation !== 'off' && api.voice.warm())
            .then((ok) => ok && heard.begin())
            .catch(() => undefined)
        setSecs(0)
        setState('rec')
        tell('listen')
        // the key was let go (or Esc pressed) while the microphone opened
        if (pending.stop !== undefined) rec.current.stop(pending.stop)
      } finally {
        opening.current = null
      }
    },
    [toast]
  )

  const stop = useCallback((keep: boolean): void => {
    if (rec.current) rec.current.stop(keep)
    else if (opening.current) opening.current.stop = keep
  }, [])

  return { state, secs, level, start, stop }
}

/** Push-to-talk is on unless the setting says off; read again when the Settings row changes it or the window comes back. */
export function usePttSetting(): boolean {
  const [on, setOn] = useState(true)
  useEffect(() => {
    const read = (): void => void api.app.settings().then((s) => setOn(s.pushToTalk !== 'off'))
    read()
    window.addEventListener('jolty:ptt', read)
    window.addEventListener('focus', read)
    return () => {
      window.removeEventListener('jolty:ptt', read)
      window.removeEventListener('focus', read)
    }
  }, [])
  return on
}
