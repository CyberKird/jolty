import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tr, trn } from '@shared/i18n'
import { holdText, type UpdateHold, type UpdateWait } from '@shared/update-wait'
import { api, useStore } from '../store'
import { useExitClose } from '../usePresence'

export type UpdateAsk = 'restart' | 'quit'

const ASK = 'jolty:update-ask'
const isRemote = (): boolean => document.documentElement.classList.contains('remote')

/** Every update button opens the same question: what runs now, and when to restart. */
export function askUpdate(mode: UpdateAsk = 'restart'): void {
  window.dispatchEvent(new CustomEvent<UpdateAsk>(ASK, { detail: mode }))
}

const failed = (e: unknown): void => useStore.getState().toast(e instanceof Error ? e.message : String(e), true)
export const cancelUpdateWait = (): void => void api.updates.cancelWait().catch(failed)

/** What the update waits for, in one line: the only one by its name, several by their number. */
export function waitText(w: UpdateWait): string {
  const [first, ...more] = w.holds
  if (!first) return tr("Nu mai lucrează nimic")
  if (more.length) return trn("Mai lucrează {n}", w.holds.length, undefined, { one: "Mai lucrează unul", many: "Mai lucrează {n}" })
  return first.title ? `${first.title}: ${holdText(first)}` : holdText(first)
}

const SHOWN = 6

function Holds({ list }: { list: UpdateHold[] }) {
  return (
    <ul className="upd-holds">
      {list.slice(0, SHOWN).map((h, i) => (
        <li key={`${h.sessionId ?? h.title}:${h.kind}:${i}`}>
          <b title={h.title}>{h.title || 'Jolty'}</b>
          <span>{holdText(h)}</span>
        </li>
      ))}
      {list.length > SHOWN && <li className="muted">{trn("și încă {n}", list.length - SHOWN, undefined, { one: "și încă unul", many: "și încă {n}" })}</li>}
    </ul>
  )
}

function UpdateDialog({ mode, onClose }: { mode: UpdateAsk; onClose: () => void }) {
  const { state, close } = useExitClose(onClose)
  const update = useStore((s) => s.update)
  const [found, setFound] = useState<UpdateHold[]>()
  const [busy, setBusy] = useState(false)
  const main = useRef<HTMLButtonElement>(null)
  // as it was when it opened: the button must not change its words while the dialog goes away
  const [waiting] = useState(Boolean(update?.waiting))
  const quit = mode === 'quit'
  // the list lives while the dialog is open: a chat that ends disappears from it
  useEffect(() => {
    let on = true
    const read = (): void => void api.updates.holds().then((h) => on && setFound(h), () => on && setFound((x) => x ?? []))
    read()
    const t = window.setInterval(read, 2000)
    return () => {
      on = false
      window.clearInterval(t)
    }
  }, [])
  const later = (): void => {
    // Jolty stays open: the next time it is closed it asks again
    if (quit) cancelUpdateWait()
    close()
  }
  useEffect(() => {
    if (found) main.current?.focus()
  }, [Boolean(found)])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      later()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  if (!found) return null
  // the user is here, answering: that they typed a moment ago says nothing
  const holds = found.filter((h) => h.kind !== 'typing' && h.kind !== 'download')
  const act = (run: () => Promise<void>) => async (): Promise<void> => {
    setBusy(true)
    try {
      await run()
      close()
    } catch (e) {
      failed(e)
      setBusy(false)
    }
  }
  const now = act(() => (quit ? api.updates.quit('now') : api.updates.install()))
  const done = act(() => (quit ? api.updates.quit('done') : api.updates.wait()))
  const nowText = quit ? tr("Închide acum") : tr("Repornește acum")
  const free = !holds.length
  return createPortal(
    <div className="modal-back" data-state={state} onMouseDown={(e) => e.target === e.currentTarget && later()}>
      <div className="modal upd-modal" role="dialog" aria-modal="true" aria-labelledby="upd-title">
        <h2 className="modal-title" id="upd-title">{quit ? tr("Închizi Jolty?") : tr("Actualizezi Jolty la {version}?", { version: update?.version || '' })}</h2>
        {free ? (
          <p>{quit ? tr("Nu lucrează nimic acum. Actualizarea se instalează după ce se închide.") : isRemote() ? tr("Jolty se închide pe PC și se pornește din nou, iar telefonul se reconectează singur în câteva zeci de secunde. Conversațiile, ce ai început să scrii și sarcinile programate rămân.") : tr("Jolty se închide și se pornește din nou, în câteva secunde. Conversațiile, ce ai început să scrii și sarcinile programate rămân.")}</p>
        ) : (
          <>
            <p>{quit ? tr("O actualizare așteaptă să se instaleze la închidere, iar acum lucrează:") : tr("Acum lucrează:")}</p>
            <Holds list={holds} />
            {holds.some((h) => h.endless) && <p className="small upd-note">{tr("Un ceas care se repetă nu se termină niciodată singur: actualizarea așteaptă până îl oprești din conversația lui.")}</p>}
            <p className="muted small">{tr("Dacă nu aștepți, răspunsurile și comenzile de mai sus se opresc la jumătate, iar ceasurile puse de model se pierd. Conversațiile rămân și le poți continua.")}</p>
          </>
        )}
        {update?.machineWide && !quit && <p className="muted small">{tr("Windows îți cere aprobare, conversațiile rămân")}</p>}
        <div className="row upd-actions">
          <button className="btn" onClick={later} title={quit ? tr("Jolty rămâne deschis") : tr("Mai târziu (rămâne butonul din bara de sus)")}>{quit ? tr("Renunță") : tr("Mai târziu")}</button>
          {!free && <button className="btn" disabled={busy} onClick={() => void now()} title={tr("Nu așteaptă: ce lucrează se oprește la jumătate")}>{nowText}</button>}
          {!free && waiting && !quit ? (
            <button ref={main} className="btn primary" onClick={() => (cancelUpdateWait(), close())} title={tr("Jolty nu se mai repornește singur")}>{tr("Nu mai aștepta")}</button>
          ) : free ? (
            <button ref={main} className="btn primary" disabled={busy} onClick={() => void now()} title={quit ? tr("Închide Jolty și instalează actualizarea") : tr("Închide Jolty, instalează noua versiune și îl pornește din nou. Conversațiile rămân.")}>{quit ? tr("Închide") : tr("Actualizează")}</button>
          ) : (
            <button ref={main} className="btn primary" disabled={busy} onClick={() => void done()} title={tr("Jolty așteaptă până nu mai lucrează nimic, apoi numără câteva secunde în care poți renunța")}>{quit ? tr("Închide când termină") : tr("Actualizează când termină")}</button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

export function UpdateDialogHost() {
  // numbered: asked again while the last one still fades out, it opens anew
  const [ask, setAsk] = useState<{ mode: UpdateAsk; n: number }>()
  useEffect(() => {
    const on = (e: Event): void => setAsk((x) => ({ mode: (e as CustomEvent<UpdateAsk>).detail, n: (x?.n ?? 0) + 1 }))
    window.addEventListener(ASK, on)
    return () => window.removeEventListener(ASK, on)
  }, [])
  return ask ? <UpdateDialog key={ask.n} mode={ask.mode} onClose={() => setAsk((x) => (x?.n === ask.n ? undefined : x))} /> : null
}

/** The last seconds before Jolty restarts by itself, and "closing when it is done", on every page. */
export function UpdateBar() {
  const waiting = useStore((s) => s.update?.waiting)
  const power = useStore((s) => s.power.armed)
  const at = waiting?.at
  const [left, setLeft] = useState(0)
  useEffect(() => {
    if (!at) return
    const tick = (): void => setLeft(Math.max(0, Math.ceil((at - Date.now()) / 1000)))
    tick()
    const t = window.setInterval(tick, 500)
    return () => window.clearInterval(t)
  }, [at])
  if (!waiting || (!at && waiting.mode !== 'quit')) return null
  const quit = waiting.mode === 'quit'
  return (
    <div className={`power-bar upd-bar ${power ? 'second' : ''}`} role="status" aria-live="polite">
      <RefreshCw size={14} strokeWidth={2} />
      <span>{at ? (quit ? tr("Jolty se închide și se actualizează în {s} s", { s: left }) : tr("Jolty se repornește ca să se actualizeze în {s} s", { s: left })) : `${tr("Jolty se închide când termină")} · ${waitText(waiting)}`}</span>
      <button className="btn small" onClick={cancelUpdateWait} title={tr("Jolty rămâne deschis")}>
        {tr("Renunță")}
      </button>
    </div>
  )
}
