import { useEffect, useState } from 'react'

/** Time since a turn started, ticking on its own so the list does not render every second. */
export function Elapsed({ since }: { since?: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  if (!since) return null
  const s = Math.max(0, Math.round((Date.now() - since) / 1000))
  const m = Math.floor(s / 60)
  return <>{m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`}</>
}
