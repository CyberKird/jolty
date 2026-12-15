import { Component, useEffect, useState, type ReactNode } from 'react'
import { Loader2, RotateCcw, TriangleAlert } from 'lucide-react'
import { tr } from '@shared/i18n'

// One part of the window (a page, the chat, the live panel) that throws while drawing shows this card in its own place; the
// rest of the window keeps working. Without it React unmounts everything and main.tsx can only reload the whole window.
// `resetKey`: when it changes (another page or chat is shown) a card shown here goes away. It is not a React key, so the
// children are not drawn again from scratch when it changes.
export class PageBoundary extends Component<{ children: ReactNode; compact?: boolean; resetKey?: string }, { error?: Error }> {
  state: { error?: Error } = {}

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown): void {
    console.error('[jolty] part of the window stopped', error)
  }

  componentDidUpdate(prev: { resetKey?: string }): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: undefined })
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className={`page-fault ${this.props.compact ? 'compact' : ''}`} role="alert">
        <TriangleAlert size={20} aria-hidden="true" />
        <b>{tr("Partea asta s-a oprit dintr-o eroare.")}</b>
        <span className="muted small page-fault-detail">{error.message}</span>
        <button className="btn" onClick={() => this.setState({ error: undefined })} title={tr("Desenează din nou doar partea asta, restul ferestrei rămâne cum e")}>
          <RotateCcw size={14} aria-hidden="true" />
          {tr("Încearcă din nou")}
        </button>
      </div>
    )
  }
}

/** While a page's code is still arriving (a slow disk, a phone over the network): nothing for the first 300 ms, so a fast load never flashes, then a quiet spinner. */
export function PageLoading() {
  const [late, setLate] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 300)
    return () => clearTimeout(t)
  }, [])
  if (!late) return null
  return (
    <div className="page-loading" role="status">
      <Loader2 size={18} className="spin" aria-hidden="true" />
      <span className="sr-only">{tr("Se încarcă…")}</span>
    </div>
  )
}
