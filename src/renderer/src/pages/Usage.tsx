import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { UsageSummary } from '@shared/types'
import { ProfileDot } from '../components/Chat'
import { api, ENGINE_LABEL, errMsg, fmtTokens, fmtUsd, useStore } from '../store'
import { LimitMeters } from './Accounts'
import { WorkPanel } from './WorkPanel'
import { LimitResets } from '../components/LimitResets'
import { tr, trn } from '@shared/i18n'
import { useShallow } from 'zustand/shallow'

export function UsagePage() {
  const profiles = useStore((s) => s.profiles)
  const { onEvent, toast } = useStore(useShallow(({ onEvent, toast }) => ({ onEvent, toast })))
  const [data, setData] = useState<UsageSummary[]>()
  const load = useCallback(async () => {
    const list = await api.usage.summary()
    setData(list)
    for (const u of list) if (u.limits) onEvent({ type: 'limits', snapshot: u.limits })
  }, [onEvent])
  useEffect(() => {
    void load()
  }, [load])

  const refreshAll = async (): Promise<void> => {
    for (const p of profiles.filter((x) => x.auth === 'subscription')) {
      try {
        const snap = await api.usage.refreshLimits(p.id)
        if (snap) onEvent({ type: 'limits', snapshot: snap })
      } catch (err) {
        toast(`${p.name}: ${errMsg(err)}`, true)
      }
    }
    await load()
  }

  return (
    <div className="page">
      <div className="page-inner">
        <div className="row work-title">
          <h1 className="page-title">{tr("Consum")}</h1>
          <div className="spacer" />
          <button className="btn small" onClick={() => void refreshAll()}>
            <RefreshCw size={14} /> {tr("Actualizează limitele")}
          </button>
        </div>
        <p className="lead">{tr("Ce au lucrat agenții tăi prin Jolty, apoi limitele fiecărui cont.")}</p>
        <WorkPanel />
        <h2 className="work-accounts">{tr("Limite și consum pe conturi")}</h2>
        <p className="faint">{tr("Limitele abonamentelor vin direct de la Claude Code și Codex. Tokenii și costul sunt ce a trecut prin Jolty; la abonamente costul e doar o estimare la prețuri API, nu o plată în plus.")}</p>
        <div className="grid">
          {data?.map((u) => {
            const p = profiles.find((x) => x.id === u.profileId)
            if (!p) return null
            const idle = u.last30d.turns === 0 && !u.limits?.windows.length
            return (
              <div className={`card${idle ? ' usage-idle' : ''}`} key={u.profileId}>
                <div className="row" style={{ marginBottom: 6 }}>
                  <ProfileDot profile={p} size={11} />
                  <b>{p.name}</b>
                  <span className="faint small">{ENGINE_LABEL[p.engine]}</span>
                </div>
                {p.auth === 'subscription' && <LimitMeters profileId={p.id} compact />}
                {p.auth === 'subscription' && p.engine === 'claude' && <LimitResets profile={p} compact />}
                <div className="stat-strip">
                  {(
                    [
                      [tr("Ultimele 24 de ore"), u.last24h],
                      [tr("Ultimele 7 zile"), u.last7d],
                      [tr("Ultimele 30 de zile"), u.last30d]
                    ] as const
                  ).map(([k, w]) => (
                    <div className="stat" key={k}>
                      <div className="k">{k}</div>
                      <div className="v">{fmtTokens(w.tokens)}</div>
                      <div className="sub">
                        {w.turns} {trn("răspunsuri", w.turns, undefined, { one: 'răspuns', many: 'de răspunsuri' })}{w.costUsd > 0 ? ` · ≈ ${fmtUsd(w.costUsd)}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
                {u.last30d.turns === 0 && <div className="faint small">{tr("Nicio activitate prin Jolty în ultimele 30 de zile.")}</div>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
