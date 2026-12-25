import { useEffect, useRef, useState, type CSSProperties } from 'react'
import './liquid.css'
import { GlassOrb, PAD, type Look } from './glass-orb'

/**
 * A glass sphere with liquid in it: the level is the percentage. Used where a number says how full something is (the context of a
 * conversation). glass-orb.ts draws it, and only while it moves. `calm`: nothing is working, the surface comes to rest.
 */
export function Liquid({ pct, size = 26, high = false, calm = false, nudge = 0, look }: { pct: number; size?: number; high?: boolean; calm?: boolean; /** another number is a tap on the glass */ nudge?: number; look?: Look }) {
  const p = Math.max(0, Math.min(100, pct))
  const canvas = useRef<HTMLCanvasElement>(null)
  const orb = useRef<GlassOrb>(undefined)
  const [plain, setPlain] = useState(false)
  useEffect(() => {
    const o = new GlassOrb(canvas.current!, size, p)
    orb.current = o
    if (!o.ok) setPlain(true)
    return () => o.close()
    // the level goes in below: a new one moves this sphere, it does not make another
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size])
  useEffect(() => orb.current?.set(p, high, !calm), [p, high, calm, size])
  useEffect(() => {
    if (look) orb.current?.setLook(look)
  }, [look, size])
  useEffect(() => {
    if (nudge) orb.current?.nudge()
  }, [nudge])
  return (
    <span className={`liquid ${high ? 'high' : ''} ${plain ? 'plain' : ''}`} style={{ '--lvl': p, '--ls': `${size}px`, '--lp': PAD } as CSSProperties} aria-hidden>
      <canvas ref={canvas} />
    </span>
  )
}
