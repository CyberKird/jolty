import { Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SkydiveAct, SkydiveState } from '@shared/skydive'
import { isRtl, tr } from '@shared/i18n'
import { api } from '../store'
import { applySavedTheme } from '../theme'
import './skydive.css'

/** Room for the shadow around the bar, inside its transparent window. */
const PAD = 12

function Seconds({ until, total, calm }: { until: number; total: number; calm: boolean }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [until])
  const left = Math.max(0, until - now)
  return (
    <span className="sky-count" role="timer" aria-label={tr("{n} s", { n: Math.ceil(left / 1000) })}>
      <svg viewBox="0 0 32 32" aria-hidden>
        <circle cx="16" cy="16" r="14" />
        <circle className={calm ? 'left' : 'left run'} cx="16" cy="16" r="14" pathLength={100} strokeDasharray={100} strokeDashoffset={100 - (left / (total * 1000)) * 100} />
      </svg>
      <b>{Math.ceil(left / 1000)}</b>
    </span>
  )
}

/** The bar over the screen while a model works on the PC (main/computer/skydive-bar.ts): what it does, Stop, approvals, the countdown. */
export function SkydiveBar() {
  const [s, setS] = useState<SkydiveState>()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = document.documentElement
    root.classList.add('skydive')
    root.dir = isRtl() ? 'rtl' : 'ltr'
    const take = (next: SkydiveState | undefined): void => {
      if (!next) return
      applySavedTheme()
      root.classList.toggle('reduce-motion', next.calm)
      setS(next)
    }
    const off = api.background.onSkydive(take)
    void api.background.skydiveState().then(take)
    return off
  }, [])

  // the window is exactly as big as the bar: what is beside it stays clickable
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const tell = (): void => {
      const r = el.getBoundingClientRect()
      void api.background.skydiveSize(r.width + PAD * 2, r.height + PAD * 2)
    }
    const seen = new ResizeObserver(tell)
    seen.observe(el)
    tell()
    return () => seen.disconnect()
  }, [Boolean(s)])

  if (!s) return null
  const act = (a: SkydiveAct) => () => void api.background.skydiveAct(a)
  // on the other levels one key stops it, and the hint names it
  const stop = s.hint || tr("Oprește Skydive (Esc de două ori, sau scurtătura cu care l-ai pornit)")
  const asks = s.phase === 'ask' || s.phase === 'confirm'
  const count = s.phase === 'confirm' ? s.confirm : s.phase === 'warn' ? s.warn : undefined
  return (
    <div ref={box} className={`sky-bar ${s.phase}${s.confirm?.kind === 'delete' ? ' danger' : ''}`} style={{ maxWidth: Math.min(620, window.screen.availWidth - PAD * 2) }} role={asks ? 'alertdialog' : 'status'}>
      <div className="sky-row">
        {count ? (
          <Seconds key={count.until} until={count.until} total={count.seconds} calm={s.calm} />
        ) : (
          <span className="sky-mark" aria-hidden>
            <svg width={6} height={21} viewBox="0 0 205 740">
              <polygon points="52,0 170,0 118,300 205,284 56,740 84,408 0,426" />
            </svg>
          </span>
        )}
        <span className="sky-text" title={s.text}>
          <span key={s.text}>{s.text}</span>
          {s.phase === 'warn' && s.hint && <small>{s.hint}</small>}
        </span>
        {s.phase === 'run' && s.steps && (
          <span className="sky-steps" aria-hidden>
            {s.steps.at}/{s.steps.of}
          </span>
        )}
        <button className="sky-stop" onClick={act('stop')} title={stop} aria-label={stop}>
          <Square size={10} fill="currentColor" strokeWidth={0} /> Stop
        </button>
      </div>
      {asks && s.detail && (
        <p className="sky-detail" title={s.detail}>
          {s.detail}
        </p>
      )}
      {s.phase === 'ask' && (
        <div className="sky-acts">
          <button className="btn small ghost" onClick={act('deny')}>
            {tr("Refuză")}
          </button>
          {s.app && (
            <button className="btn small sky-app" onClick={act('allowSession')} title={tr("Mereu în {app}", { app: s.app })}>
              <span>{tr("Mereu în {app}", { app: s.app })}</span>
            </button>
          )}
          <button className="btn small primary" onClick={act('allow')}>
            {tr("Permite")}
          </button>
        </div>
      )}
      {s.phase === 'confirm' && s.confirm && (
        <div className="sky-acts">
          <button className="btn small ghost" onClick={act('go')} title={tr("Fără să mai aștepți numărătoarea")}>
            {s.confirm.kind === 'send' ? tr("Trimite acum") : tr("Șterge acum")}
          </button>
          <button className="btn small primary" onClick={act('cancel')}>
            {tr("Renunță")}
          </button>
        </div>
      )}
    </div>
  )
}
