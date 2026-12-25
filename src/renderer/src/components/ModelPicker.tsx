// One picker for every model Jolty knows about (all profiles), with the effort level underneath,
// the way the Claude app does it. Also the compact permission-mode menu next to it.
import { makerLogo } from '@shared/ai-logo'
import { AiLogo, MakerLogo } from './EngineMark'
import { PATCH } from './mark-film'
import { useLegacy } from './theme-watch'
import { Check, ChevronDown, ShieldOff } from 'lucide-react'
import { isUncensored } from '@shared/uncensored'
import { isNanoGptProfile, type PrivacySummary } from '@shared/nanogpt'
import { privacyMap } from '../nanogpt-privacy'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { modelRow } from '@shared/claude-models'
import { capability } from '@shared/complexity'
import { iqAt, modelScore } from '@shared/scores'
import type { BrowserMode, EngineKind, ModelOption, PermissionMode, Profile, SiteTrust } from '@shared/types'
import { isAcp } from '@shared/types'
import { bucketFor } from '@shared/limits'
import { api, ENGINE_LABEL, errMsg, resetAt, useStore } from '../store'
import { usePresence } from '../usePresence'
import { tr } from '@shared/i18n'
import { EffortSlider } from './EffortSlider'

export interface ModelGroup {
  profile: Profile
  models: ModelOption[]
  loading: boolean
  error?: string
  /** what each NanoGPT route keeps, keyed by model id; other profiles have none */
  privacy?: Record<string, PrivacySummary>
}

/** An eye patch on models that answer without refusals, so they are not mistaken for the usual ones (Legacy: a shield with a slash).
 *  `worn`: the model's logo beside the name has it on already. */
export function UncensoredMark({ id, size = 12, worn }: { id?: string; size?: number; worn?: boolean }) {
  const legacy = useLegacy()
  if (!isUncensored(id) || (worn && !legacy)) return null
  const text = tr("Fără filtre de refuz: model abliterated sau uncensored.")
  if (!legacy) return <svg className="uncensored-mark patch" viewBox="-3 1 29 19" role="img" aria-label={text}><title>{text}</title><path d={PATCH} /></svg>
  return <ShieldOff className="uncensored-mark" size={size} aria-label={text}><title>{text}</title></ShieldOff>
}

/** Whether the route keeps the prompt, in one word: it decides where someone else's personal data may go. */
export function PrivacyMark({ privacy }: { privacy?: PrivacySummary }) {
  if (!privacy) return null
  const kind = privacy.unknown ? 'unknown' : privacy.allZdr ? 'zdr' : privacy.zdr ? 'partial' : 'keeps'
  const label = privacy.unknown ? tr('ZDR ?') : privacy.allZdr ? (privacy.allEu ? tr('ZDR · UE') : 'ZDR') : privacy.zdr ? tr('ZDR parțial') : tr('fără ZDR')
  return (
    <span className={`picker-badge privacy ${kind}`} title={privacyTitle(privacy)}>
      {label}
    </span>
  )
}

/**
 * What the chip is entitled to say. Which route serves a request is NanoGPT's choice, so "ZDR" is only claimed when every
 * route is zero retention; a mix says so and names the key settings that make the safe routes the only ones.
 */
export function privacyTitle(p: PrivacySummary): string {
  if (p.unknown) return tr('NanoGPT nu descrie rutele acestui model, deci nu știu ce păstrează. Nu îl folosi pentru datele clienților.')
  if (p.allZdr) return p.allEu ? tr('Toate rutele sunt ZDR și în UE: prompturile nu sunt păstrate și rămân în UE.') : tr('Toate rutele sunt ZDR: prompturile nu sunt păstrate, dar o rută poate fi în afara UE.')
  if (p.zdr) {
    return p.eu
      ? tr('Doar unele rute sunt ZDR, dintre care una în UE. Ca toate cererile să meargă pe rute ZDR (și în UE), setează cheia pe „ZDR only” și „EU only” în NanoGPT.')
      : tr('Doar unele rute sunt ZDR. Ca toate cererile să meargă pe rute ZDR, setează cheia pe „ZDR only” în NanoGPT.')
  }
  return tr('Nu e ZDR: providerul poate păstra prompturile o vreme{where}.', { where: p.region ? ` (${p.region})` : '' })
}

// cached for half an hour (badges and scores come with the list); the key changes when an endpoint profile's model list does
const CACHE_MS = 30 * 60e3
const cache = new Map<string, { at: number; pr: Promise<ModelOption[]> }>()
const key = (p: Profile): string => `${p.id}:${(p.models || []).join(',')}`

function load(p: Profile): Promise<ModelOption[]> {
  const hit = cache.get(key(p))
  let pr = hit && Date.now() - hit.at < CACHE_MS ? hit.pr : undefined
  if (!pr) {
    // a subscription that is not logged in lists its models but cannot run them
    pr = (p.auth === 'subscription'
      ? api.profiles.status(p.id).then((s) => {
          if (!s.loggedIn) throw new Error('neconectat')
        })
      : Promise.resolve()
    ).then(() => api.profiles.models(p.id))
    cache.set(key(p), { at: Date.now(), pr })
    pr.catch(() => cache.delete(key(p)))
  }
  return pr
}

/** Models of every profile, loaded in parallel. A profile that is not logged in shows its error. */
export function useAllModels(profiles: Profile[]): ModelGroup[] {
  const [state, setState] = useState<Record<string, { models: ModelOption[]; loading: boolean; error?: string; privacy?: Record<string, PrivacySummary> }>>({})
  const sig = profiles.map(key).join('|')
  useEffect(() => {
    let alive = true
    for (const p of profiles) {
      setState((s) => (s[p.id] && !s[p.id].error ? s : { ...s, [p.id]: { models: [], loading: true } }))
      load(p)
        .then((models) => {
          if (!alive) return
          setState((s) => ({ ...s, [p.id]: { models, loading: false, privacy: s[p.id]?.privacy } }))
          // who serves each model and what the route keeps, for the privacy mark in the picker
          if (isNanoGptProfile(p)) {
            void privacyMap(p).then((privacy) => alive && setState((s) => (s[p.id] ? { ...s, [p.id]: { ...s[p.id], privacy } } : s)))
          }
        })
        .catch((err) => alive && setState((s) => ({ ...s, [p.id]: { models: [], loading: false, error: errMsg(err) } })))
    }
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return profiles.map((profile) => ({ profile, ...(state[profile.id] || { models: [], loading: true }) }))
}

export const EFFORT_TITLES: Record<string, string> = {
  low: tr("Răspunsuri rapide, gândire minimă"),
  medium: tr("Gândire moderată"),
  high: tr("Gândire în profunzime"),
  xhigh: tr("Mai adânc decât high: cel mai bun pentru cod și sarcini lungi"),
  max: tr("Efort maxim: cel mai lent și cel mai scump"),
  off: tr("Fără gândire: răspunde direct, cel mai rapid și ieftin"),
  on: tr("Cu gândire: raționează înainte să răspundă")
}

/** Closes a popover on outside click or Escape, and moves focus with the arrow keys. */
export function usePopover(): { open: boolean; setOpen: (v: boolean) => void; ref: React.RefObject<HTMLDivElement | null>; shown: boolean; state: 'open' | 'closed' } {
  const [open, setOpen] = useState(false)
  const { shown, state } = usePresence(open)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const el = ref.current
    const items = (): HTMLElement[] => [...(el?.querySelectorAll<HTMLElement>('[data-opt]:not(:disabled)') || [])]
    ;(el?.querySelector<HTMLElement>('[data-opt][aria-checked="true"]') || items()[0])?.focus()
    const onDown = (e: MouseEvent): void => {
      if (el && !el.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false)
        el?.querySelector<HTMLElement>('.picker-btn, .sel-btn')?.focus()
      } else if (e.key === 'Home' || e.key === 'End') {
        if (!el?.contains(document.activeElement) || document.activeElement instanceof HTMLInputElement) return
        const list = items()
        list[e.key === 'Home' ? 0 : list.length - 1]?.focus()
        e.preventDefault()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = items()
        const i = list.indexOf(document.activeElement as HTMLElement)
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
        e.preventDefault()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return { open, setOpen, ref, shown, state }
}

/** An account in the picker: its AI's logo in its colour (Legacy: the coloured square). */
function AccountMark({ profile, model, size }: { profile?: Profile; model?: string; size: number }) {
  const legacy = useLegacy()
  if (profile && !legacy) return <AiLogo engine={profile.engine} profile={profile} model={model} size={13} tint />
  return <span className="dot" style={{ width: size, height: size, background: profile?.color || 'var(--grey-2)' }} />
}

/** Models from more than one maker under one account (NanoGPT, OpenRouter, OpenCode, Ollama): each then shows whose it is. */
const mixed = (models: ModelOption[]): boolean => new Set(models.map((m) => makerLogo(m.id))).size > 1

export function ModelPicker(p: {
  groups: ModelGroup[]
  profileId?: string
  model?: string
  effort?: string
  onPick: (profileId: string, model: string) => void
  onEffort: (effort: string) => void
  /** shown on models from other profiles when picking them does more than switch the model */
  otherProfileHint?: string
}) {
  const { open, setOpen, ref, shown, state } = usePopover()
  const limits = useStore((s) => s.limits)
  // what a row says about its model, in a note of the app's own look (the system's tooltip does not follow the theme)
  const [tip, setTip] = useState<{ head: string; lines: string[]; x: number; y: number } | null>(null)
  const showTip = (el: HTMLElement, head: string, lines: string[]): void => {
    if (!lines.length) return setTip(null)
    const r = el.getBoundingClientRect()
    const w = 270
    const h = 34 + lines.length * 40
    const right = r.right + 10 + w <= window.innerWidth - 8
    const left = r.left - 10 - w >= 8
    if (right || left) {
      setTip({ head, lines, x: right ? r.right + 10 : r.left - 10 - w, y: Math.min(Math.max(8, r.top), window.innerHeight - 8 - h) })
    } else {
      // narrow screens have no room beside the row: the note goes below it, or above when the screen ends there
      setTip({ head, lines, x: Math.max(8, Math.min(r.left, window.innerWidth - 8 - w)), y: r.bottom + 8 + h > window.innerHeight ? Math.max(8, r.top - 8 - h) : r.bottom + 8 })
    }
  }
  const group = p.groups.find((g) => g.profile.id === p.profileId)
  const current = modelRow(group?.models, p.model)
  const efforts = current?.efforts || []
  const effort = p.effort || current?.defaultEffort
  const currentScore = group && current ? modelScore(group.profile, current) : undefined
  const label = current?.label || p.model || (group?.loading ? tr("Se încarcă…") : tr("Alege modelul"))

  return (
    <div className="picker picker-model" ref={ref}>
      <button className="picker-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={group ? `${group.profile.name} · ${label}` : label}>
        <AccountMark profile={group?.profile} model={current?.id || p.model} size={7} />
        {/* a community model is named "owner/model": in the narrow button the model is what tells it apart, the whole name is in the menu and the tooltip */}
        <span className="ellipsis">{label.replace(/^[\w.-]+\//, '') || label}</span>
        <UncensoredMark id={current?.id || p.model} worn={Boolean(group)} />
        {effort && <span className="picker-effort">{effort}</span>}
        <ChevronDown size={13} />
      </button>
      {shown && (
        <div className="picker-pop" data-state={state} role="menu" aria-label={tr("Model și efort")}>
          <div className="picker-legend">{tr("Numărul e inteligența (Artificial Analysis, mai mare e mai bine), cuvântul e viteza.")}</div>
          <div className="picker-list">
            {p.groups.map((g) => (
              <div className="picker-group" key={g.profile.id}>
                <div className="picker-group-head">
                  <AccountMark profile={g.profile} size={6} />
                  <span className="ellipsis">{g.profile.name}</span>
                  <span className="picker-engine">{g.profile.local ? 'Local' : ENGINE_LABEL[g.profile.engine]}</span>
                </div>
                {g.loading && <div className="picker-empty">{tr("Se încarcă…")}</div>}
                {g.error && <div className="picker-empty">{tr("Neconectat. Intră în Conturi și chei.")}</div>}
                {!g.loading && !g.error && !g.models.length && <div className="picker-empty">{tr("Niciun model")}</div>}
                {g.models.map((m) => {
                  const on = g.profile.id === p.profileId && m.id === current?.id
                  const other = g.profile.id !== p.profileId
                  const cap = capability(g.profile, m)
                  const sc = modelScore(g.profile, m)
                  // the chosen model's number follows its thinking level as it is changed below
                  const iq = sc ? (on ? iqAt(sc, effort) : iqAt(sc, m.defaultEffort)) : 0
                  // a model with its own weekly bucket (the plan includes it for a share of the weekly limit)
                  const bucket = g.profile.engine === 'claude' ? bucketFor(limits[g.profile.id]?.windows, m.label) : undefined
                  const bucketVars = bucket && { name: bucket.scope || m.label, n: Math.round(bucket.allowance || 0), used: Math.round(bucket.usedPercent), when: resetAt(bucket.resetsAt) }
                  const bucketTip = bucketVars
                    ? bucket.allowance
                      ? tr("{name} e inclus în plan, până la {n}% din limita săptămânală. Se numără separat: {used}% folosit, resetare {when}.", bucketVars)
                      : tr("{name} e inclus în plan. Se numără separat: {used}% folosit, resetare {when}.", bucketVars)
                    : ''
                  const scoreTip = sc ? (sc.measured ? tr("{label} nu are încă măsurătoare. Estimare după versiunea {v}: inteligență {iq}{v1}", { label: m.label, v: sc.measured, iq: sc.iq, v1: sc.tps ? `, ~${Math.round(sc.tps)} tokeni/s` : '' }) : tr("Inteligență {iq}{v1} (Artificial Analysis): {note}", { iq: sc.iq, v1: sc.tps ? `, ~${Math.round(sc.tps)} tokeni/s` : '', note: sc.note })) : cap.compare
                  const pr = g.privacy?.[m.id]
                  const rowTip = [m.tip, m.description, other && p.otherProfileHint ? p.otherProfileHint : '', pr ? privacyTitle(pr) : '', m.efforts?.length ? tr("Gândire: {join}", { join: m.efforts.join(', ') }) : tr("Fără niveluri de gândire"), m.vision === false ? tr("Nu vede imagini: le descrie alt profil") : '', scoreTip, bucketTip].filter(Boolean) as string[]
                  return (
                    <button
                      key={m.id}
                      data-opt
                      role="menuitemradio"
                      aria-checked={on}
                      className={`picker-opt ${on ? 'on' : ''}`}
                      onPointerEnter={(e) => e.pointerType === 'mouse' && showTip(e.currentTarget, m.label, rowTip)}
                      onPointerLeave={() => setTip(null)}
                      onFocus={(e) => e.currentTarget.matches(':focus-visible') && showTip(e.currentTarget, m.label, rowTip)}
                      onBlur={() => setTip(null)}
                      onClick={() => {
                        setOpen(false)
                        if (!on) p.onPick(g.profile.id, m.id)
                      }}
                    >
                      <span className="picker-opt-text">
                        <span className="picker-opt-name">
                          {(mixed(g.models) || isUncensored(m.id)) && <MakerLogo model={m.id} />}
                          {m.label}
                          <UncensoredMark id={m.id} worn={Boolean(makerLogo(m.id))} />
                          <PrivacyMark privacy={pr} />
                          {sc && (
                            <span key={iq} className={`picker-score ${on ? 'tick' : ''} ${sc.measured ? 'est' : iq >= 45 ? 'hi' : iq < 25 ? 'lo' : ''}`}>
                              {sc.measured ? `~${iq}` : iq}
                            </span>
                          )}
                          {sc?.speed && <span className="picker-speed">{sc.speed === 'rapid' ? tr("rapid") : sc.speed === 'mediu' ? tr("mediu") : tr("lent")}</span>}
                          {bucket && <span className="picker-badge included">{tr("INCLUS")}</span>}
                          {m.badge && <span className={`picker-badge ${m.badge}`}>{m.badge === 'new' ? tr("NOU") : tr("ACTUALIZAT")}</span>}
                        </span>
                        {m.description && <span className="picker-opt-desc">{m.description}</span>}
                      </span>
                      {on && <Check size={14} />}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          {efforts.length > 0 && (
            <div className="picker-foot">
              {/* a model without a declared default (Claude) runs its own default when nothing is picked: the slider starts at "auto" */}
              <EffortSlider
                efforts={efforts}
                defaultEffort={current?.defaultEffort}
                value={p.effort}
                onChange={p.onEffort}
                titleOf={(e) => EFFORT_TITLES[e] || e}
                iqOf={currentScore?.levels ? (e) => iqAt(currentScore, e) : undefined}
              />
            </div>
          )}
        </div>
      )}
      {tip &&
        shown &&
        createPortal(
          <div className="picker-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
            <b>{tip.head}</b>
            {tip.lines.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
          </div>,
          document.body
        )}
    </div>
  )
}

export const DEFAULT_MODE: PermissionMode = 'autoEdit'

export const MODES: { id: PermissionMode; label: string; desc: string; title: string; only?: EngineKind }[] = [
  {
    id: 'auto',
    label: tr("Auto"),
    desc: tr("Modelul decide singur ce aprobări îți cere"),
    title: tr("Claude folosește un clasificator care aprobă acțiunile sigure și te întreabă doar la cele riscante. Codex cere voie doar când consideră necesar.")
  },
  {
    id: 'ask',
    label: tr("Manual"),
    desc: tr("Întreabă mereu înainte de modificări"),
    title: tr("Fiecare fișier modificat și fiecare comandă așteaptă acordul tău. Cel mai sigur, cel mai lent.")
  },
  {
    id: 'autoEdit',
    label: tr("Acceptă editările"),
    desc: tr("Acceptă automat modificările de fișiere"),
    title: tr("Editează fișierele din proiect fără să întrebe, dar cere voie pentru comenzi în terminal.")
  },
  {
    id: 'plan',
    label: tr("Plan"),
    desc: tr("Face un plan înainte de modificări"),
    title: tr("Doar citește și cercetează, apoi îți arată planul. Nu modifică nimic până nu aprobi.")
  },
  {
    id: 'project',
    label: tr("Liber în proiect"),
    desc: tr("Fără întrebări, doar în folderul proiectului"),
    title: tr("Codex lucrează fără să întrebe, dar sandbox-ul lui nu îl lasă să scrie în afara folderului proiectului. Rețeaua e pornită, ca să poată instala pachete."),
    only: 'codex'
  },
  {
    id: 'full',
    label: tr("Fără permisiuni"),
    desc: tr("Acceptă toate permisiunile, pe tot discul"),
    title: tr("Rulează orice comandă și modifică orice fără să întrebe, oriunde pe disc. Doar în proiecte în care ai încredere totală.")
  }
]

const HERMES_MODES = [
  { id: 'ask' as const, label: tr("Aprobă editările"), desc: tr("Cere acordul pentru fișiere și comenzi periculoase"), title: tr("Hermes cere acordul înainte de editări și comenzi periculoase. Alte comenzi pot rula automat.") },
  { id: 'autoEdit' as const, label: tr("Acceptă editările"), desc: tr("Editează automat în proiect și în folderul temporar"), title: tr("Hermes aprobă editările în proiect și în folderul temporar. Cere acordul pentru căi sensibile și comenzi periculoase.") },
  { id: 'full' as const, label: tr("Editări extinse"), desc: tr("Aprobă editările din afara proiectului"), title: tr("Hermes aprobă editările în această sesiune, cu excepția căilor sensibile. Comenzile periculoase cer în continuare acordul.") }
]

// OpenCode asks through its own permission config, and it has a read-only plan agent
const OPENCODE_MODES = [
  { id: 'ask' as const, label: tr("Aprobă editările"), desc: tr("Cere acordul pentru fișiere și comenzi"), title: tr("OpenCode cere acordul înainte de orice editare și orice comandă.") },
  { id: 'autoEdit' as const, label: tr("Acceptă editările"), desc: tr("Editează singur, cere acordul pentru comenzi"), title: tr("OpenCode editează fișierele fără să întrebe și cere acordul pentru comenzi.") },
  { id: 'plan' as const, label: tr("Plan"), desc: tr("Doar citește și propune, fără să modifice nimic"), title: tr("OpenCode trece pe agentul de plan: citește proiectul și propune, fără editări.") },
  { id: 'full' as const, label: tr("Fără întrebări"), desc: tr("Editează și rulează comenzi fără acord"), title: tr("OpenCode editează și rulează comenzi fără să întrebe.") }
]

// Gemini has no files or commands of its own: the only thing to approve is a tool of the browser, the PC or Jolty
const GEMINI_MODES = [
  { id: 'ask' as const, label: tr("Aprobă uneltele"), desc: tr("Cere acordul înainte de fiecare unealtă"), title: tr("Cere acordul înainte de fiecare unealtă") },
  { id: 'full' as const, label: tr("Fără întrebări"), desc: tr("Folosește uneltele fără să întrebe"), title: tr("Folosește uneltele fără să întrebe") }
]

/** The modes this engine offers. */
export function modesFor(engine?: EngineKind): { id: PermissionMode; label: string; desc: string; title: string }[] {
  if (engine === 'opencode') return OPENCODE_MODES
  if (engine === 'gemini') return GEMINI_MODES
  return isAcp(engine) ? HERMES_MODES : MODES.filter((m) => !m.only || m.only === engine)
}

/** Whole-disk access is never one slip away: it needs a yes, and Shift+Tab does not pass through it. */
export const OPEN_MODES: PermissionMode[] = ['project', 'full']

export function ModePicker({ mode, onMode, engine }: { mode: PermissionMode; onMode: (m: PermissionMode) => void; engine?: EngineKind }) {
  const { open, setOpen, ref, shown, state } = usePopover()
  const choices = modesFor(engine)
  // a native confirm() leaves Electron without keyboard focus (the chatbox stops taking input), so the yes is asked inline
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!open) setArmed(false)
  }, [open])
  const pick = (m: PermissionMode): void => {
    if (m === 'full' && mode !== 'full' && !isAcp(engine) && !armed) {
      setArmed(true)
      setOpen(true)
      return
    }
    setOpen(false)
    onMode(m)
  }
  const current = choices.find((m) => m.id === mode) || choices[0]
  // 1-5 pick a mode while the menu is open, like the Claude app
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      const m = choices[Number(e.key) - 1]
      if (!m || e.ctrlKey || e.altKey || e.metaKey) return
      e.preventDefault()
      pick(m.id)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onMode, setOpen, choices, armed])
  return (
    <div className="picker picker-mode" ref={ref}>
      <button className={`picker-btn mode-${mode}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={current.title}>
        <span className="ellipsis">{current.label}</span>
        <ChevronDown size={13} />
      </button>
      {shown && (
        <div className="picker-pop small" data-state={state} role="menu" aria-label={tr("Permisiuni")}>
          <div className="picker-list">
            <div className="picker-group-head">{tr("Mod")}</div>
            {choices.map((m, i) => (
              <button
                key={m.id}
                data-opt
                role="menuitemradio"
                aria-checked={m.id === mode}
                className={`picker-opt ${m.id === mode ? 'on' : ''}`}
                title={m.title}
                onClick={() => pick(m.id)}
              >
                <span className="picker-opt-text">
                  <span className="picker-opt-name">
                    {armed && m.id === 'full' ? tr("Confirmă: fără permisiuni") : m.label}
                    {m.id === DEFAULT_MODE && <span className="picker-tag">{tr("implicit")}</span>}
                  </span>
                  <span className="picker-opt-desc">
                    {armed && m.id === 'full' ? tr("Rulează orice comandă și modifică orice fișier de pe disc. Doar câteva comenzi ireversibile rămân blocate. Apasă din nou ca să continui.") : m.desc}
                  </span>
                </span>
                {m.id === mode && <Check size={14} />}
                <kbd className="picker-key">{i + 1}</kbd>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const TRUST: { id: SiteTrust; label: string; desc: string }[] = [
  { id: 'ask', label: tr("Întreabă la fiecare acțiune"), desc: tr("Clicul, tastarea și formularele cer acordul de fiecare dată") },
  { id: 'site', label: tr("O dată pe site"), desc: tr("Recomandat: întreabă prima dată pe un site, apoi lucrează liber pe el în conversația asta") },
  { id: 'free', label: tr("Liber"), desc: tr("Fără întrebări pentru clic și tastare. Cod în pagină, încărcarea de fișiere și închiderea tabului tot cer acordul") }
]

const CONNECT: { id: BrowserMode; label: string; desc: string }[] = [
  { id: 'jolty', label: tr("Extensia Jolty"), desc: tr("Recomandat: browserul tău, cu login-urile tale, într-o fereastră separată ca să nu-ți atingă tab-urile. Necesită extensia Jolty (Setări, la Browser)") },
  { id: 'auto', label: tr("Tab propriu, automat"), desc: tr("Browserul tău: se conectează singur și lucrează într-un tab deschis de el") },
  { id: 'pick', label: tr("Aleg eu tabul"), desc: tr("Browserul tău: extensia îți arată tab-urile deschise și modelul lucrează în cel pe care îl alegi") },
  { id: 'own', label: tr("Fereastră Jolty, profil separat"), desc: tr("Un browser aparte, cu profilul lui: vede toate tab-urile din fereastra aceea și nu atinge conturile tale. Te loghezi o dată pe site-urile de care are nevoie") }
]

/** What a model may do in the browser without asking, and how it attaches to a tab. */
export function BrowserMenu() {
  const { open, setOpen, ref, shown, state } = usePopover()
  const [trust, setTrust] = useState<SiteTrust>('site')
  const [mode, setMode] = useState<BrowserMode>('auto')
  useEffect(() => {
    if (open)
      void Promise.all([api.app.settings(), api.browser.info()]).then(([s, info]) => {
        setTrust(s.siteTrust || 'site')
        setMode(info.mode)
      })
  }, [open])
  return (
    <div className="picker" ref={ref}>
      <button className="chrome-toggle chevron" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={tr("Permisiunile și conectarea browserului")} aria-label={tr("Permisiunile browserului")}>
        <ChevronDown size={13} />
      </button>
      {shown && (
        <div className="picker-pop" data-state={state} role="menu" aria-label={tr("Permisiunile browserului")}>
          <div className="picker-list">
            <div className="picker-group-head">{tr("Cât de liber lucrează modelul")}</div>
            {TRUST.map((t) => (
              <button
                key={t.id}
                data-opt
                role="menuitemradio"
                aria-checked={trust === t.id}
                className={`picker-opt ${trust === t.id ? 'on' : ''}`}
                onClick={() => {
                  setTrust(t.id)
                  void api.app.saveSettings({ siteTrust: t.id })
                }}
              >
                <span className="picker-opt-text">
                  <span className="picker-opt-name">{t.label}</span>
                  <span className="picker-opt-desc">{t.desc}</span>
                </span>
                {trust === t.id && <Check size={14} />}
              </button>
            ))}
            <div className="picker-group-head" style={{ marginTop: 8 }}>{tr("Conectare")}</div>
            {CONNECT.map((c) => (
              <button
                key={c.id}
                data-opt
                role="menuitemradio"
                aria-checked={mode === c.id}
                className={`picker-opt ${mode === c.id ? 'on' : ''}`}
                onClick={() => {
                  setMode(c.id)
                  void api.app.saveSettings({ browserMode: c.id })
                }}
              >
                <span className="picker-opt-text">
                  <span className="picker-opt-name">{c.label}</span>
                  <span className="picker-opt-desc">{c.desc}</span>
                </span>
                {mode === c.id && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
