import { Hourglass } from 'lucide-react'
import { canAllow } from '@shared/limit-stop'
import type { AppSettings } from '@shared/types'
import { tr } from '@shared/i18n'
import { api, useStore } from '../store'
import { Collapse } from '../components/Collapse'
import { ProfileDot } from '../components/Chat'

/** What Jolty does on its own when an account runs out of usage in the middle of the work. */
export function LimitSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  const profiles = useStore((x) => x.profiles).filter(canAllow)
  const allowed = s.limitAutoProfiles ?? []
  const save = async (patch: Partial<AppSettings>): Promise<void> => setS(await api.app.saveSettings(patch))
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <Hourglass size={16} color="var(--volt)" />
        <b>{tr("Când un cont ajunge la limită")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {tr("Conversația îți oferă mereu, cu un clic, să continue pe alt cont sau la resetare. Cu modul automat o face singură și scrie asta în conversație, util noaptea și la sarcinile programate.")}
      </p>
      <label className="row" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={s.limitAuto === true} onChange={(e) => void save({ limitAuto: e.target.checked })} />
        <span>
          {tr("Continuă singur")}
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Merge pe un alt cont al tău de la același furnizor. Dacă niciunul nu e liber, continuă pe același cont la resetare, cât Jolty e deschis. Nu folosește niciodată chei API plătite la consum.")}
          </span>
        </span>
      </label>
      <p className="muted small" style={{ margin: '8px 0 0' }}>
        {tr("Unii furnizori nu permit mai multe conturi folosite ca să ocolești limitele. Verifică termenii lor înainte să pornești modul automat.")}
      </p>
      <Collapse open={s.limitAuto === true && profiles.length > 0}>
        <div style={{ paddingTop: 12 }}>
          <div>{tr("Poate trece și la alt furnizor, pe conturile bifate")}</div>
          <p className="muted small" style={{ margin: '2px 0 8px' }}>
            {tr("Furnizorul acelui cont primește un rezumat al conversației, mesajele tale fără răspuns și ce s-a făcut. Nebifat, un cont e folosit singur doar pentru conversații de la același furnizor.")}
          </p>
          {profiles.map((p) => (
            <label key={p.id} className="row" style={{ cursor: 'pointer', padding: '4px 0' }}>
              <input
                type="checkbox"
                checked={allowed.includes(p.id)}
                onChange={(e) => void save({ limitAutoProfiles: e.target.checked ? [...allowed, p.id] : allowed.filter((x) => x !== p.id) })}
              />
              <ProfileDot profile={p} /> <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{p.name}</span>
            </label>
          ))}
        </div>
      </Collapse>
    </div>
  )
}
