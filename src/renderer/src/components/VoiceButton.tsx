import { Mic, Square } from 'lucide-react'
import { Spin } from './Spin'
import { useEffect, useRef, type RefObject } from 'react'
import { tr } from '@shared/i18n'
import { PTT_HOLD_MS, pttStep, type PttEvent, type PttState } from '@shared/ptt'
import { useDictation, type DictationTarget } from '../dictation'
import { useStore } from '../store'
import './composer-status.css'

const MAC = /Mac/i.test(navigator.platform)
/** the key push-to-talk listens to, as the chip on the button shows it */
export const PTT_KEY_LABEL = MAC ? '⌥' : 'Alt'

/**
 * Dictation: click, talk, click again (Esc drops it); or, with `field` and `ptt`, hold Alt while that field has the focus and let go
 * to stop. The words land at the cursor while you talk, transcribed on this PC by Whisper; nothing leaves it. The first use asks to fetch the model once.
 */
export function VoiceButton({ target, field, ptt }: { target: DictationTarget; field?: RefObject<HTMLTextAreaElement | null>; ptt?: boolean }) {
  const dict = useDictation(target)
  const { state, secs } = dict
  const pull = useStore((s) => s.pulls.whisper)
  const latest = useRef(dict)
  latest.current = dict
  const key = ptt && field && !document.documentElement.classList.contains('remote')

  useEffect(() => {
    if (!key) return
    let st: PttState = 'idle'
    let timer: ReturnType<typeof setTimeout> | undefined
    const feed = (e: PttEvent, ev?: KeyboardEvent): void => {
      const r = pttStep(st, e)
      st = r.state
      if (r.swallow) ev?.preventDefault()
      if (r.effect === 'arm') timer = setTimeout(() => feed({ type: 'timer' }), PTT_HOLD_MS)
      else if (r.effect) clearTimeout(timer)
      if (r.effect === 'start') void latest.current.start(true)
      else if (r.effect === 'stop') latest.current.stop(true)
      else if (r.effect === 'abort') latest.current.stop(false)
    }
    const onDown = (e: KeyboardEvent): void =>
      feed({ type: 'down', key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, repeat: e.repeat, ready: document.activeElement === field?.current && latest.current.state === 'idle' }, e)
    const onUp = (e: KeyboardEvent): void => feed({ type: 'up', key: e.key }, e)
    const onBlur = (): void => feed({ type: 'blur' })
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', onBlur)
    const ta = field?.current
    ta?.addEventListener('blur', onBlur)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', onBlur)
      ta?.removeEventListener('blur', onBlur)
      if (st === 'rec') latest.current.stop(false)
    }
  }, [key, field])

  const downloading = pull && !pull.done
  const pct = downloading && pull.total ? Math.round(((pull.completed || 0) / pull.total) * 100) : undefined
  return (
    <button
      ref={dict.level}
      className={`btn ghost small icon voice ${state}${key ? ' has-kbd' : ''}`}
      disabled={state === 'busy' || Boolean(downloading)}
      onClick={() => (state === 'rec' ? dict.stop(true) : void dict.start())}
      title={state === 'rec' ? tr("Oprește și scrie textul (Esc renunță)") : key ? tr("Dictează: ține apăsat {key} cât vorbești, sau apasă aici, vorbește și apasă din nou", { key: PTT_KEY_LABEL }) : tr("Dictează: vorbește, apoi apasă din nou")}
      aria-label={tr("Dictează")}
      aria-keyshortcuts={key ? 'Alt' : undefined}
    >
      {state === 'busy' || downloading ? <Spin size={15} /> : state === 'rec' ? <Square size={13} /> : <Mic size={15} />}
      {state === 'rec' && <span className="voice-time">{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`}</span>}
      {pct !== undefined && <span className="voice-time">{pct}%</span>}
      {key && state === 'idle' && !downloading && <kbd className="mic-kbd" aria-hidden="true">{PTT_KEY_LABEL}</kbd>}
    </button>
  )
}
