import { GitFork } from 'lucide-react'
import type { AppSettings, PermissionMode } from '@shared/types'
import { isAcp } from '@shared/types'
import { MODES, useAllModels } from '../components/ModelPicker'
import { api, useStore } from '../store'
import { tr } from '@shared/i18n'
import { newestOpus } from '@shared/claude-models'
import { autoCompactSizes, type OwnWindow } from '@shared/autocompact'
import { Select } from '../components/Select'

/** How the sessions a chat starts for the parts of a job begin: their permissions, the browser and the PC. */
export function ChildSessionsSettings({ s, setS }: { s: AppSettings; setS: (s: AppSettings) => void }) {
  // "plan" and "ask" would leave a session waiting for someone to approve it
  const modes = MODES.filter((m) => m.id !== 'plan' && m.id !== 'ask')
  const profiles = useStore((x) => x.profiles).filter((p) => !isAcp(p.engine))
  const groups = useAllModels(profiles)
  const setModel = async (kind: 'simple' | 'hard', value: string): Promise<void> => {
    const [profileId, ...rest] = value.split('|')
    const next = { ...s.childModels, [kind]: value ? { profileId, model: rest.join('|') } : undefined }
    setS(await api.app.saveSettings({ childModels: next }))
  }
  const opus = newestOpus(groups.flatMap((g) => g.models.map((m) => ({ profileId: g.profile.id, model: m.id, label: m.label, efforts: m.efforts }))))
  const efforts = opus?.efforts?.length ? opus.efforts : ['low', 'medium', 'high', 'max']
  const modelSelect = (kind: 'simple' | 'hard', label: string) => (
    <div className="field" style={{ marginTop: 10 }}>
      <label>{label}</label>
      <Select className="select" value={s.childModels?.[kind] ? `${s.childModels[kind]!.profileId}|${s.childModels[kind]!.model}` : ''} onChange={(e) => void setModel(kind, e.target.value)}>
        <option value="">{tr("Același model ca chatul")}</option>
        {groups.map((g) => (
          <optgroup key={g.profile.id} label={g.profile.name}>
            {g.models.map((m) => (
              <option key={m.id} value={`${g.profile.id}|${m.id}`}>
                {m.label}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </div>
  )
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <GitFork size={16} color="var(--volt)" />
        <b>{tr("Sesiunile pornite de un chat")}</b>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {tr("Când un chat pornește alte sesiuni pentru părți dintr-o sarcină, ele lucrează fără să le aprobe cineva pas cu pas. Alege cu ce permisiuni pornesc.")}
      </p>
      <Select
        className="select"
        value={s.childMode ?? 'full'}
        onChange={async (e) => setS(await api.app.saveSettings({ childMode: e.target.value as PermissionMode }))}
      >
        {modes.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label} - {m.desc}
          </option>
        ))}
      </Select>
      <p className="muted small" style={{ marginBottom: 0 }}>
        {tr("Modelul sesiunilor pornite, după cât de grea e sarcina (chatul alege când pornește sesiunea). Lăsat pe „Același model”, sesiunea folosește modelul chatului.")}
      </p>
      {modelSelect('simple', tr("Sarcini simple"))}
      {modelSelect('hard', tr("Sarcini grele"))}
      <label className="row" style={{ marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.childOpus === true} onChange={async (e) => setS(await api.app.saveSettings({ childOpus: e.target.checked }))} />
        <span>
          {tr("Sarcinile grele merg la cel mai nou Opus")}
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Când chatul pornește o sesiune pentru o sarcină grea, ea rulează pe cel mai nou Opus disponibil, cu nivelul de gândire ales aici. Se folosește contul chatului, dacă are Opus. Are prioritate față de „Sarcini grele” de mai sus.")}
              {opus && ` ${tr("Acum: {model}.", { model: opus.label })}`}
          </span>
        </span>
      </label>
      {s.childOpus === true && (
        <div className="field" style={{ marginTop: 8 }}>
          <label>{tr("Gândire pentru Opus")}</label>
          <Select className="select" value={s.childOpusEffort || 'high'} onChange={async (e) => setS(await api.app.saveSettings({ childOpusEffort: e.target.value }))}>
            {efforts.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </div>
      )}
      <label className="row" style={{ marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.childAutoModel === true} onChange={async (e) => setS(await api.app.saveSettings({ childAutoModel: e.target.checked }))} />
        <span>
          {tr("Alege modelul automat, după ce are Jolty")}
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Acolo unde mai sus e „Același model ca chatul”, Jolty alege din conturile și furnizorii conectați, după scorul din selector: cel mai puternic pentru sarcini grele, cel mai rapid care e destul de bun pentru cele simple. Conturile aproape de limită sunt sărite.")}
          </span>
        </span>
      </label>
      <div className="field" style={{ marginTop: 10 }}>
        <label>{tr("Pragul de compactare al sesiunilor pornite")}</label>
        <Select
          className="select"
          value={String(s.childAutoCompactWindow ?? '')}
          onChange={async (e) => {
            const v = e.target.value
            setS(await api.app.saveSettings({ childAutoCompactWindow: (v === '' || v === 'auto' ? v || undefined : Number(v)) as OwnWindow | undefined }))
          }}
        >
          <option value="">{tr("Ca la celelalte conversații")}</option>
          <option value="auto">{tr("Prag recomandat")}</option>
          {autoCompactSizes(undefined, typeof s.childAutoCompactWindow === 'number' ? s.childAutoCompactWindow : undefined).map((n) => (
            <option key={n} value={n}>
              {tr("Prag de {n} tokeni", { n: n >= 1e6 ? '1M' : `${Math.round(n / 1000)}k` })}
            </option>
          ))}
        </Select>
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          {tr("Cât de plin e contextul când se rezumă singur (Claude Code și Codex). O sesiune care conduce altele poate avea pragul ei: clic dreapta pe sfera din antetul conversației.")}
        </p>
      </div>
      <label className="row" style={{ marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.childLowPriority !== false} onChange={async (e) => setS(await api.app.saveSettings({ childLowPriority: e.target.checked }))} />
        <span>
          {tr("Cu prioritate mică pe PC")}
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Când procesorul e plin, sesiunile pornite și programele lor (compilări, teste) lasă întâi loc jocului sau programului în care ești. Se aplică de la următoarea pornire a fiecărei sesiuni.")}
          </span>
        </span>
      </label>
      <label className="row" style={{ marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.childBrowser !== false} onChange={async (e) => setS(await api.app.saveSettings({ childBrowser: e.target.checked }))} />
        <span>{tr("Cu acces la browserul Jolty")}</span>
      </label>
      <label className="row" style={{ marginTop: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={s.childComputer === true} onChange={async (e) => setS(await api.app.saveSettings({ childComputer: e.target.checked }))} />
        <span>
          {tr("Cu controlul PC-ului")}
          <span className="muted small" style={{ display: 'block' }}>
            {tr("Sesiunile pornite pot folosi mouse-ul și tastatura chiar dacă butonul Computer al chatului e oprit, dar niciodată mai liber decât chatul. Pe rând: o singură sesiune mișcă mouse-ul la un moment dat. Ctrl+Alt+Esc oprește tot.")}
          </span>
        </span>
      </label>
    </div>
  )
}
