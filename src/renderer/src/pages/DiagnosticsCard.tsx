import { ClipboardCopy, FileText, Stethoscope } from 'lucide-react'
import { getLang, tr } from '@shared/i18n'
import { api, errMsg, useStore } from '../store'
import { lowPower } from '../lowpower'

/** Diagnostics for support: copies versions, this PC's basics and the end of the local log; the log itself stays on the PC. */
export function DiagnosticsCard() {
  const toast = useStore((st) => st.toast)
  const copy = async (): Promise<void> => {
    try {
      const text = await api.app.diagnostics({ Language: getLang(), 'Low-power': lowPower() ? 'on' : 'off', Screen: `${screen.width}x${screen.height} @${devicePixelRatio}` })
      await navigator.clipboard.writeText(text)
      toast(tr("Diagnosticul e copiat. Îl poți lipi într-un raport sau un email."))
    } catch (e) {
      toast(errMsg(e), true)
    }
  }
  return (
    <div className="card row wrap" style={{ marginBottom: 14 }}>
      <Stethoscope size={16} color="var(--volt)" />
      <span style={{ flex: 1, minWidth: 220 }}>
        <b>{tr("Diagnostic")}</b>
        <span className="muted small" style={{ display: 'block' }}>
          {tr("Un jurnal local cu erorile din Jolty, fără conversații și fără chei. Rămâne pe PC-ul tău; îl trimiți doar tu, dacă vrei.")}
        </span>
      </span>
      <button className="btn small" onClick={() => void copy()} title={tr("Copiază versiunile, datele de bază ale PC-ului și finalul jurnalului, fără conversații sau chei")}>
        <ClipboardCopy size={13} /> {tr("Copiază diagnosticul")}
      </button>
      <button className="btn small" onClick={() => void api.app.openLogs()} title={tr("Deschide folderul cu jurnalul local")}>
        <FileText size={13} /> {tr("Deschide jurnalul")}
      </button>
    </div>
  )
}
