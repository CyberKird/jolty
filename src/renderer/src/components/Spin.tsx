import { Loader2 } from 'lucide-react'
import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { lockPhase } from './phase'

/**
 * The turning loader. The turn is on an HTML box around the icon, never on the <svg> itself: Chromium moves a box on the compositor,
 * but an animated <svg> repaints the page from the main thread on every frame of the screen (measured at 4K 144 Hz with a long
 * conversation list: one such icon alone cost 69% of a core, 144 times a second).
 */
export function Spin({ size = 14, className, period, label }: { size?: number; className?: string; period?: string; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => lockPhase(ref.current, 'spin'), [])
  const style: CSSProperties = { width: size, height: size, animationDuration: period }
  return (
    <span ref={ref} className={`spin${className ? ` ${className}` : ''}`} style={style} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <Loader2 size={size} aria-hidden />
    </span>
  )
}
