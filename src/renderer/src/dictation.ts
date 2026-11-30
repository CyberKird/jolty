import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { tr } from '@shared/i18n'
import { api, errMsg, useStore } from './store'

const RATE = 16000

/** 16-bit mono PCM WAV, what whisper.cpp reads */
function wav(chunks: Float32Array[]): Uint8Array {
  const n = chunks.reduce((a, c) => a + c.length, 0)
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
  let o = 44
  for (const c of chunks)
    for (const x of c) {
      v.setInt16(o, Math.max(-1, Math.min(1, x)) * 0x7fff, true)
      o += 2
    }
  return new Uint8Array(buf)
}

/** Jolty listens while you talk (mascot/brain.ts) */
const tell = (what: 'listen' | 'done'): boolean => window.dispatchEvent(new CustomEvent('jolty:voice', { detail: what }))

export type DictationState = 'idle' | 'rec' | 'busy'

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
 * are transcribed on this PC by Whisper and handed to `onText`; nothing leaves it. Esc drops a recording.
 */
export function useDictation(onText: (text: string) => void): Dictation {
  const [state, setState] = useState<DictationState>('idle')
  const [secs, setSecs] = useState(0)
  const toast = useStore((s) => s.toast)
  const level = useRef<HTMLButtonElement | null>(null)
  const rec = useRef<{ stop: (keep: boolean) => void } | null>(null)
  /** the microphone is opening: a stop that comes now is applied the moment it is ready */
  const opening = useRef<{ stop?: boolean } | null>(null)
  const said = useRef(onText)
  said.current = onText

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
        const ctx = new AudioContext({ sampleRate: RATE })
        const src = ctx.createMediaStreamSource(stream)
        // ScriptProcessor is deprecated but needs no worklet file; move to an AudioWorklet if Chromium drops it
        const proc = ctx.createScriptProcessor(4096, 1, 1)
        const chunks: Float32Array[] = []
        proc.onaudioprocess = (e) => {
          const d = e.inputBuffer.getChannelData(0)
          chunks.push(new Float32Array(d))
          let sum = 0
          for (let i = 0; i < d.length; i += 16) sum += d[i] * d[i]
          level.current?.style.setProperty('--lvl', Math.min(1, Math.sqrt(sum / (d.length / 16)) * 6).toFixed(2))
        }
        src.connect(proc)
        proc.connect(ctx.destination)
        rec.current = {
          stop: (keep) => {
            rec.current = null
            proc.disconnect()
            src.disconnect()
            stream.getTracks().forEach((t) => t.stop())
            void ctx.close()
            tell('done')
            if (!keep || chunks.length < 3) return setState('idle')
            setState('busy')
            api.voice
              .transcribe(wav(chunks))
              .then((text) => text && said.current(text))
              .catch((e) => toast(errMsg(e), true))
              .finally(() => setState('idle'))
          }
        }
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
