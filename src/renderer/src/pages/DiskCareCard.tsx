import { HardDrive, ListChecks, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { CareItem, CareKind, CareLog, DiskReport, SpaceId } from '@shared/disk-care'
import { formatSize } from '@shared/file-size'
import { dateLocale, tr } from '@shared/i18n'
import type { AppSettings } from '@shared/types'
import { Spin } from '../components/Spin'
import { api, errMsg, useStore } from '../store'
import './disk-care.css'

const NAMES: Record<SpaceId, () => string> = {
  chats: () => tr("Conversații"),
  undo: () => tr("Puncte de revenire"),
  models: () => tr("Modele pentru dictare"),
  profiles: () => tr("Conturile adăugate în Jolty"),
  skillBackups: () => tr("Copiile skillurilor actualizate"),
  worktrees: () => tr("Foldere de lucru ale sesiunilor"),
  updates: () => tr("Fișiere de actualizare"),
  temp: () => tr("Fișiere temporare"),
  rest: () => tr("Restul datelor"),
  claude: () => 'Claude Code',
  codex: () => 'Codex',
  opencode: () => 'OpenCode'
}
const KINDS: Record<CareKind, () => string> = {
  temp: () => tr("temporar rămas"),
  installer: () => tr("versiune deja instalată"),
  unfinished: () => tr("salvare întreruptă, înlocuită")
}

/** What takes space, what Jolty cleaned by itself, and what it would clean now (main/housekeeping.ts). At the PC only. */
export function DiskCareCard({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const toast = useStore((st) => st.toast)
  const [report, setReport] = useState<DiskReport>()
  const [log, setLog] = useState<CareLog>()
  const [plan, setPlan] = useState<CareItem[]>()
  const [busy, setBusy] = useState(false)
  const load = useCallback((): void => {
    void api.disk.log().then(setLog).catch(() => undefined)
    void api.disk.report().then(setReport).catch(() => undefined)
  }, [])
  useEffect(load, [load])

  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast(errMsg(e), true)
    } finally {
      setBusy(false)
    }
  }
  const clean = (): Promise<void> =>
    act(async () => {
      const run = await api.disk.clean((plan ?? []).map((i) => i.path))
      setPlan(undefined)
      load()
      toast(run.items.length ? tr("Eliberat: {size}", { size: formatSize(run.freed) }) : tr("Nimic de șters: ce era în listă e folosit acum."))
    })

  const top = report?.own[0]?.bytes || 1
  const list = (items: CareItem[]) => (
    <ul className="care-list">
      {items.map((i) => (
        <li key={i.path} title={i.path}>
          <span className="mono ellipsis">{i.path}</span>
          <span className="faint">{KINDS[i.kind]()}</span>
          <b>{formatSize(i.bytes)}</b>
        </li>
      ))}
    </ul>
  )
  return (
    <div className="card care" style={{ marginBottom: 14 }}>
      <div className="row">
        <HardDrive size={16} color="var(--volt)" />
        <b style={{ flex: 1 }}>{tr("Spațiu pe disc")}</b>
        {report ? <span className="muted small">{tr("{size} liberi", { size: formatSize(report.free) })}</span> : <Spin size={14} />}
      </div>
      {report && (
        <div className="care-rows">
          {report.own.map((r) => (
            <div key={r.id} className="care-row" title={r.path}>
              <span className="ellipsis">{NAMES[r.id]()}</span>
              <span className="care-bar" aria-hidden>
                <i style={{ transform: `scaleX(${Math.max(0.004, r.bytes / top)})` }} />
              </span>
              <b>{formatSize(r.bytes)}</b>
            </div>
          ))}
          {report.others.length > 0 && (
            <p className="faint small" title={tr("Conversațiile și setările lor. Jolty le arată doar mărimea, nu șterge nimic acolo.")}>
              {tr("Ale altor programe, neatinse de Jolty: {list}", { list: report.others.map((r) => `${NAMES[r.id]()} ${formatSize(r.bytes)}`).join(', ') })}
            </p>
          )}
        </div>
      )}
      <label className="row care-auto" title={tr("O dată pe zi, cât timp Jolty e pornit")}>
        <input type="checkbox" checked={s.diskCare !== false} onChange={async (e) => setS(await api.app.saveSettings({ diskCare: e.target.checked }))} />
        <span>
          <b>{tr("Curățenie automată")}</b>
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Șterge doar ce a făcut Jolty și nu mai folosește nimeni: temporare rămase, instalarea versiunii pe care o ai deja, salvări întrerupte. Conversațiile vechi sunt comprimate de Windows, fără pierderi. Conversațiile, memoria, skillurile, setările, conturile și backup-urile nu se șterg niciodată.")}
          </span>
        </span>
      </label>
      {log && log.freedTotal > 0 && (
        <details className="care-log">
          <summary title={tr("Vezi ce s-a șters și când")}>{tr("Eliberat până acum: {size}", { size: formatSize(log.freedTotal) })}</summary>
          {log.runs.map((r) => (
            <div key={r.at}>
              <span className="muted small">
                {new Date(r.at).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })}
                {r.squeezed && ` · ${tr("{n} conversații comprimate, {size} câștigați", { n: r.squeezed.files, size: formatSize(r.squeezed.saved) })}`}
              </span>
              {r.items.length > 0 && list(r.items)}
            </div>
          ))}
        </details>
      )}
      {plan && (plan.length ? list(plan) : <p className="muted small">{tr("Nimic de șters acum.")}</p>)}
      <div className="row wrap">
        <button className="btn small" disabled={busy} onClick={() => void act(async () => setPlan(await api.disk.plan()))} title={tr("Arată exact fișierele, fără să șteargă nimic")}>
          {busy ? <Spin size={13} /> : <ListChecks size={13} />} {tr("Arată ce s-ar șterge")}
        </button>
        {plan && plan.length > 0 && (
          <button className="btn small" disabled={busy} onClick={() => void clean()} title={tr("Șterge doar ce e în lista de mai sus")}>
            <Trash2 size={13} /> {tr("Șterge {size}", { size: formatSize(plan.reduce((n, i) => n + i.bytes, 0)) })}
          </button>
        )}
      </div>
    </div>
  )
}
