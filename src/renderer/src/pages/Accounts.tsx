import { GripVertical, KeyRound, ListChecks, LogIn, LogOut, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Spin } from '../components/Spin'
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { AccountStatus, AuthKind, EngineKind, Profile, ProfileInput, ProviderModel } from '@shared/types'
import { prettyModelName } from '@shared/model-names'
import { isAcp } from '@shared/types'
import { CONNECT_PROVIDERS } from '@shared/setup'
import { ProfileDot } from '../components/Chat'
import { UncensoredMark } from '../components/ModelPicker'
import { LimitResets } from '../components/LimitResets'
import { api, ENGINE_LABEL, errMsg, levelColor, resetAt, resetIn, timeAgo, useStore } from '../store'
import { tr, trn } from '@shared/i18n'
import { useExitClose } from '../usePresence'
import { useShallow } from 'zustand/shallow'

const AUTH_LABEL: Record<AuthKind, string> = {
  subscription: tr("Abonament"),
  apiKey: tr("Cheie API"),
  endpoint: tr("Endpoint compatibil"),
  existing: tr("Configurația existentă")
}

const PRESETS = [
  ...CONNECT_PROVIDERS.map((p) => ({ name: p.name, baseUrl: p.baseUrl, models: p.model, vision: false })),
  { name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.ai/anthropic', models: 'kimi-k2-turbo-preview', vision: false },
  { name: 'GLM (Z.ai)', baseUrl: 'https://api.z.ai/api/anthropic', models: 'glm-4.6', vision: false },
  { name: 'Xiaomi MiMo', baseUrl: 'https://api.xiaomimimo.com/anthropic', models: '', vision: false },
  { name: tr("LiteLLM local"), baseUrl: 'http://127.0.0.1:4000', models: 'deepseek', vision: false },
  { name: tr("Personalizat"), baseUrl: '', models: '', vision: false }
]

export function LimitMeters({ profileId, compact }: { profileId: string; compact?: boolean }) {
  const snap = useStore((s) => s.limits[profileId])
  if (!snap) return compact ? null : <div className="faint small">{tr("Limitele apar după prima conversație sau la „Actualizează”.")}</div>
  return (
    <div>
      {snap.windows.map((w) => (
        <div className="meter" key={w.label}>
          <div className="meter-head">
            <span>
              {w.extra ? w.label : tr(w.label)}
              {w.scope && w.allowance && <span className="faint small meter-share"> {tr("Până la {n}% din limita săptămânală", { n: Math.round(w.allowance) })}</span>}
            </span>
            <span className="muted meter-time" title={resetIn(w.resetsAt)}>
              <span className="pct" style={{ color: 'var(--white)' }}>{Math.round(w.usedPercent)}%</span>
              <span>{tr("Reset:")} {resetAt(w.resetsAt)}</span>
            </span>
          </div>
          <div className="meter-track" role="meter" aria-valuenow={Math.round(w.usedPercent)} aria-valuemin={0} aria-valuemax={100} aria-label={tr(w.label)}>
            <div className="meter-fill" style={{ width: `${Math.min(100, w.usedPercent)}%`, background: levelColor(w.usedPercent) }} />
          </div>
        </div>
      ))}
      {snap.note && <div className="faint small">{snap.note}</div>}
    </div>
  )
}

export const MOVE_HINT = tr("Trage ca să schimbi ordinea (sau Alt+săgeți)")

/** Drag, or Alt+Up/Down, to reorder profiles; `ids` = the profiles on screen, in order. `move` replaces the profile order for other lists (the sidebar's sections). */
export function useProfileDrag(ids: string[], move?: (from: string, to: string) => void) {
  const moveProfile = useStore((s) => s.moveProfile)
  const moveItem = move ?? ((from: string, to: string) => void moveProfile(from, to))
  const [drag, setDrag] = useState<string>()
  const [over, setOver] = useState<string>()
  return (id: string) => ({
    draggable: true,
    'data-dragging': drag === id || undefined,
    'data-drop': (drag && over === id && drag !== id) || undefined,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/x-jolty-profile', id)
      setDrag(id)
    },
    onDragOver: (e: DragEvent) => {
      if (!drag) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (over !== id) setOver(id)
    },
    onDrop: (e: DragEvent) => {
      if (!drag) return
      e.preventDefault()
      if (drag !== id) moveItem(drag, id)
      setOver(undefined)
    },
    onDragEnd: () => {
      setDrag(undefined)
      setOver(undefined)
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      const to = ids[ids.indexOf(id) + (e.key === 'ArrowUp' ? -1 : 1)]
      if (!to) return
      e.preventDefault()
      moveItem(id, to)
    }
  })
}

function ProfileCard({ profile, onEdit, dragProps }: { profile: Profile; onEdit: () => void; dragProps: ReturnType<ReturnType<typeof useProfileDrag>> }) {
  const [status, setStatus] = useState<AccountStatus>()
  const [busy, setBusy] = useState(false)
  const polling = useRef(true)
  const { toast, loadProfiles, onEvent } = useStore(useShallow(({ toast, loadProfiles, onEvent }) => ({ toast, loadProfiles, onEvent })))

  const refresh = async (): Promise<AccountStatus> => {
    const s = await api.profiles.status(profile.id)
    setStatus(s)
    return s
  }
  /** the button: this one may open the engine's page to look (Gemini), opening Accounts never does */
  const check = async (): Promise<void> => {
    setBusy(true)
    try {
      setStatus(await api.profiles.check(profile.id))
    } catch (err) {
      toast(errMsg(err), true)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    polling.current = true
    void refresh()
    return () => { polling.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id, profile.hasSecret])

  const login = async (): Promise<void> => {
    setBusy(true)
    try {
      const s = await api.profiles.login(profile.id)
      setStatus(s)
      if (profile.engine === 'claude' && profile.auth === 'subscription' && !s.loggedIn) {
        toast(tr("Termină autentificarea în fereastra care s-a deschis. Verific automat..."))
        for (let i = 0; i < 100 && polling.current; i++) {
          await new Promise((r) => setTimeout(r, 3000))
          if (!polling.current) break
          if ((await refresh()).loggedIn) {
            toast(`${profile.name} e conectat`)
            break
          }
        }
      } else if (s.loggedIn) {
        toast(`${profile.name} e conectat`)
      }
    } catch (err) {
      toast(errMsg(err), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card profile-card" {...dragProps}>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="drag-grip" title={MOVE_HINT} aria-hidden>
          <GripVertical size={14} />
        </span>
        <ProfileDot profile={profile} size={11} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }} className="ellipsis">
            {profile.name}
          </div>
          <div className="faint small">
            {ENGINE_LABEL[profile.engine]} · {AUTH_LABEL[profile.auth]}
            {profile.local ? tr(" · pe PC-ul tău") : ''}
          </div>
        </div>
        <div className="spacer" />
        {status === undefined ? (
          <span className="tag">{tr("se verifică...")}</span>
        ) : status.loggedIn ? (
          <span className="tag good">{tr("conectat")}</span>
        ) : status.checkedAt === 0 ? (
          <span className="tag">{tr("Neverificat")}</span>
        ) : (
          <span className="tag warn">{tr("neconectat")}</span>
        )}
      </div>
      {status?.loggedIn && (status.email || status.plan || status.detail) && (
        <div className="muted small" style={{ marginBottom: 10 }}>
          {[status.email, status.plan && `plan ${status.plan}`, status.detail].filter(Boolean).join(' · ')}
        </div>
      )}
      {status?.error && (
        <div className="small" style={{ color: 'var(--warning)', marginBottom: 10 }}>
          {status.error}
        </div>
      )}
      {Boolean(status?.checkedAt) && (
        <div className="faint small" style={{ marginBottom: 10 }}>
          {tr("Ultima verificare: {when}", { when: timeAgo(status!.checkedAt!) })}
        </div>
      )}
      {profile.auth === 'subscription' && <LimitMeters profileId={profile.id} />}
      {profile.auth === 'subscription' && profile.engine === 'claude' && <LimitResets profile={profile} />}
      <div className="row wrap" style={{ marginTop: 12 }}>
        {profile.auth === 'existing' && <button className="btn small" disabled={busy} onClick={() => void check()}><RefreshCw size={14} /> {tr("Verifică {agent}", { agent: ENGINE_LABEL[profile.engine] })}</button>}
        {!status?.loggedIn && ((profile.auth !== 'endpoint' && profile.auth !== 'existing') || profile.engine === 'gemini') && (
          <button className="btn primary small" disabled={busy} onClick={() => void login()}>
            <LogIn size={14} /> {profile.auth === 'subscription' || profile.engine === 'gemini' ? tr("Conectează contul") : tr("Conectează cheia")}
          </button>
        )}
        {status?.loggedIn && profile.auth === 'subscription' && (
          <button
            className="btn small"
            disabled={busy}
            onClick={async () => {
              try {
                const snap = await api.usage.refreshLimits(profile.id)
                if (snap) onEvent({ type: 'limits', snapshot: snap })
              } catch (err) {
                toast(errMsg(err), true)
              }
            }}
          >
            <RefreshCw size={14} /> {tr("Actualizează limitele")}
          </button>
        )}
        <div className="spacer" />
        <button className="btn ghost small icon" title={tr("Editează profilul")} onClick={onEdit}>
          <Pencil size={14} />
        </button>
        {status?.loggedIn && profile.auth === 'subscription' && (
          <button className="btn ghost small icon" title={tr("Deconectează")} onClick={async () => setStatus(await api.profiles.logout(profile.id))}>
            <LogOut size={14} />
          </button>
        )}
        <button
          className="btn ghost small icon danger"
          title={tr("Șterge profilul")}
          onClick={async () => {
            if (!confirm(tr("Ștergi profilul „{name}”? Conversațiile lui rămân în Jolty și le poți continua pe alt cont.", { name: profile.name }))) return
            polling.current = false
            try {
              await api.profiles.remove(profile.id)
              await loadProfiles()
            } catch (err) {
              toast(errMsg(err), true)
            }
          }}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  )
}

/**
 * Picks the models of an endpoint profile from the list the provider publishes (hundreds on a gateway such as
 * NanoGPT), so only the ones the person uses reach the chat's model picker. The first one picked is the default.
 */
function ModelCatalog({ baseUrl, secret, profileId, models, onChange }: { baseUrl: string; secret: string; profileId?: string; models: string; onChange: (models: string) => void }) {
  const [list, setList] = useState<ProviderModel[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [query, setQuery] = useState('')
  const picked = models.split(',').map((m) => m.trim()).filter(Boolean)
  const load = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setList(await api.setup.providerModels(baseUrl, secret, profileId))
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (id: string): void => onChange((picked.includes(id) ? picked.filter((m) => m !== id) : [...picked, id]).join(', '))
  const q = query.trim().toLowerCase()
  const nameOf = new Map((list ?? []).map((m) => [m.id, m.label]))
  const rest = (list ?? []).filter((m) => !picked.includes(m.id) && (!q || m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q))).map((m) => m.id)
  const shown = [...picked, ...rest.slice(0, 80)]
  if (!list) {
    return (
      <div className="catalog">
        <button className="btn small" disabled={busy || !baseUrl.startsWith('https://')} onClick={() => void load()}>
          {busy ? <Spin size={14} /> : <ListChecks size={14} />} {tr("Alege din catalog")}
        </button>
        {error && <div className="hint" role="alert" style={{ color: 'var(--warning)', marginTop: 6 }}>{error}</div>}
      </div>
    )
  }
  return (
    <div className="catalog">
      <div className="catalog-head">
        <Search size={14} />
        <input className="input" value={query} autoFocus placeholder={trn("Caută în {n} modele", list.length, undefined, { one: "Caută în {n} model", many: "Caută în {n} de modele" })} onChange={(e) => setQuery(e.target.value)} />
        <span className="faint small">{tr("Alese: {n}", { n: picked.length })}</span>
      </div>
      <div className="catalog-list">
        {shown.map((id) => (
          <label key={id} className="catalog-row">
            <input type="checkbox" checked={picked.includes(id)} onChange={() => toggle(id)} />
            <span title={id}>{nameOf.get(id) || prettyModelName(id)}</span>
            <span className="mono faint small ellipsis">{id}</span>
            <UncensoredMark id={id} />
          </label>
        ))}
      </div>
    </div>
  )
}

function ProfileModal({ profile, onClose: closeNow }: { profile?: Profile; onClose: () => void }) {
  const { state, close: onClose } = useExitClose(closeNow)
  const { loadProfiles, toast } = useStore(useShallow(({ loadProfiles, toast }) => ({ loadProfiles, toast })))
  const [engine, setEngine] = useState<EngineKind>(profile?.engine || 'claude')
  const [auth, setAuth] = useState<AuthKind>(profile?.auth || 'subscription')
  const [name, setName] = useState(profile?.name || '')
  const [secret, setSecret] = useState('')
  const [cookie, setCookie] = useState('')
  const [baseUrl, setBaseUrl] = useState(profile?.baseUrl || '')
  const [preset, setPreset] = useState<string>()
  const [models, setModels] = useState(profile?.models?.join(', ') || '')
  const [vision, setVision] = useState(Boolean(profile?.vision))
  const [price, setPrice] = useState({ input: String(profile?.price?.input ?? ''), output: String(profile?.price?.output ?? ''), cacheRead: String(profile?.price?.cacheRead ?? '') })
  const editing = Boolean(profile)
  const isMiMo = (() => {
    try {
      return new URL(baseUrl).hostname === 'api.xiaomimimo.com'
    } catch {
      return false
    }
  })()

  // $ per 1M tokens; both input and output are needed for a cost, cache is optional
  const parsedPrice = (): ProfileInput['price'] => {
    const n = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s.replace(',', '.')))
    const input = n(price.input)
    const output = n(price.output)
    const cacheRead = n(price.cacheRead)
    const ok = (v?: number): boolean => v !== undefined && Number.isFinite(v) && v >= 0 && v < 1000
    if (!ok(input) || !ok(output)) return null
    return { input: input!, output: output!, ...(ok(cacheRead) ? { cacheRead } : {}) }
  }

  const save = async (): Promise<void> => {
    const input: ProfileInput = {
      name: name || (auth === 'subscription' ? tr("{engine} (cont nou)", { engine: ENGINE_LABEL[engine] }) : `${ENGINE_LABEL[engine]} · ${AUTH_LABEL[auth]}`),
      engine,
      auth,
      baseUrl: auth === 'endpoint' ? baseUrl : undefined,
      models: auth === 'endpoint' ? models.split(',').map((m) => m.trim()).filter(Boolean) : undefined,
      secret: secret || undefined,
      cookie: isMiMo ? cookie || undefined : undefined,
      vision: auth === 'endpoint' ? vision : undefined,
      price: auth === 'endpoint' ? parsedPrice() : undefined
    }
    try {
      if (profile) await api.profiles.update(profile.id, { name: input.name, baseUrl: input.baseUrl, models: input.models, vision: input.vision, price: input.price, ...(secret ? { secret } : {}), ...(isMiMo && cookie ? { cookie } : {}) })
      else await api.profiles.create(input)
      await loadProfiles()
      toast(editing ? tr("Profil salvat") : tr("Profil adăugat"))
      onClose()
    } catch (err) {
      toast(errMsg(err), true)
    }
  }

  return (
    <div className="modal-back" data-state={state} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2 className="modal-title">{editing ? tr("Editează profilul") : tr("Profil nou")}</h2>
        {!editing && (
          <>
            <div className="field">
              <label>{tr("Motor")}</label>
              <div className="segmented">
                {(['claude', 'codex', 'hermes', 'opencode', 'gemini'] as EngineKind[]).map((e) => (
                  <button
                    key={e}
                    className={engine === e ? 'on' : ''}
                    onClick={() => {
                      setEngine(e)
                      if (isAcp(e)) setAuth('existing')
                      else if (auth === 'existing' || (e === 'codex' && auth === 'endpoint')) setAuth('subscription')
                    }}
                  >
                    {ENGINE_LABEL[e]}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>{tr("Autentificare")}</label>
              <div className="segmented">
                {(['subscription', 'apiKey', 'endpoint', 'existing'] as AuthKind[])
                  .filter((a) => isAcp(engine) ? a === 'existing' : a !== 'existing' && (engine === 'claude' || a !== 'endpoint'))
                  .map((a) => (
                    <button key={a} className={auth === a ? 'on' : ''} onClick={() => setAuth(a)}>
                      {AUTH_LABEL[a]}
                    </button>
                  ))}
              </div>
              <div className="hint">
                {auth === 'existing' && (engine === 'gemini' ? tr("Folosește abonamentul tău Gemini din browserul Jolty: te conectezi o dată la Google în fereastra lui. Fără cheie.") : tr("Folosește modelul, cheia, memoria și skill-urile deja configurate în {agent}. Nu trebuie să copiezi cheia aici.", { agent: ENGINE_LABEL[engine] }))}
                {auth === 'subscription' &&
                  (engine === 'claude'
                    ? tr("Te conectezi cu contul tău claude.ai în fereastra oficială Claude Code. Fiecare profil are login-ul lui, deci poți avea mai multe conturi.")
                    : tr("Te conectezi cu contul ChatGPT în browser, prin login-ul oficial Codex."))}
                {auth === 'apiKey' && (engine === 'claude' ? tr("Cheie din console.anthropic.com. Plătești la token.") : tr("Cheie din platform.openai.com. Plătești la token."))}
                {auth === 'endpoint' && tr("Orice API compatibil Anthropic (DeepSeek, OpenRouter, Kimi, GLM, LiteLLM). Claude Code rulează cu modelul lor.")}
              </div>
            </div>
          </>
        )}
        <div className="field">
          <label>{tr("Nume")}</label>
          <input className="input" value={name} placeholder={tr("ex. Claude personal, Claude firmă")} onChange={(e) => setName(e.target.value)} />
        </div>
        {auth === 'endpoint' && (
          <>
            {!editing && (
              <div className="field">
                <label>{tr("Furnizor")}</label>
                <div className="row wrap" style={{ gap: 6 }}>
                  {PRESETS.map((p) => (
                    <button
                      key={p.name}
                      className={`btn small ${preset === p.name ? 'on' : ''}`}
                      aria-pressed={preset === p.name}
                      onClick={() => {
                        setPreset(p.name)
                        setBaseUrl(p.baseUrl)
                        setModels(p.models)
                        setVision(p.vision)
                        if (!name && p.baseUrl) setName(p.name)
                      }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="field">
              <label>{tr("Adresa API (base URL)")}</label>
              <input className="input mono" value={baseUrl} placeholder="https://..." onChange={(e) => setBaseUrl(e.target.value)} />
            </div>
            <div className="field">
              <label>{tr("Modele (separate prin virgulă, primul e implicit)")}</label>
              <input className="input mono" value={models} onChange={(e) => setModels(e.target.value)} />
              {!profile?.local && <ModelCatalog baseUrl={baseUrl.trim()} secret={secret} profileId={profile?.id} models={models} onChange={setModels} />}
              <div className="hint">{tr("Verifică numele exacte în documentația furnizorului.")}</div>
            </div>
            <label className="row small" style={{ marginBottom: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={vision} onChange={(e) => setVision(e.target.checked)} /> {tr("Modelul vede imagini (altfel Jolty i le descrie)")}
            </label>
            {!profile?.local && (
              <div className="field">
                <label>{tr("Preț în $ pe 1 milion de tokeni (opțional)")}</label>
                <div className="row" style={{ gap: 8 }}>
                  {(
                    [
                      ['input', 'Intrare'],
                      ['output', tr("Ieșire")],
                      ['cacheRead', tr("Din cache")]
                    ] as const
                  ).map(([k, label]) => (
                    <input
                      key={k}
                      className="input mono"
                      inputMode="decimal"
                      aria-label={label}
                      placeholder={label}
                      value={price[k]}
                      onChange={(e) => setPrice({ ...price, [k]: e.target.value })}
                    />
                  ))}
                </div>
                <div className="hint">{tr("Copiază-le din pagina de prețuri a furnizorului. Fără ele, Jolty arată doar tokenii: estimarea Claude Code folosește prețurile Anthropic și ar fi greșită.")}</div>
              </div>
            )}
          </>
        )}
        {auth !== 'subscription' && auth !== 'existing' && (
          <div className="field">
            <label>
              <KeyRound size={12} /> {tr("Cheie API")} {editing && profile?.hasSecret ? tr("(lasă gol ca s-o păstrezi)") : ''}
            </label>
            <input className="input mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="sk-..." />
            <div className="hint">{tr("Se păstrează criptată cu protecția Windows a contului tău.")}</div>
          </div>
        )}
        {auth === 'endpoint' && isMiMo && (
          <div className="field">
            <label>
              <KeyRound size={12} /> {tr("Cookie platform.xiaomimimo.com")} {editing && profile?.hasCookie ? tr("(lasă gol ca să-l păstrezi)") : ''}
            </label>
            <input className="input mono" type="password" value={cookie} onChange={(e) => setCookie(e.target.value)} placeholder="api-platform_serviceToken=...; userId=..." />
            <div className="hint">{tr("Soldul MiMo se citește doar cu cookie-urile consolei, nu cu cheia API. Autentifică-te pe platform.xiaomimimo.com, apoi copiază header-ul Cookie dintr-un request. Expiră în ~24 h.")}</div>
          </div>
        )}
        <div className="row">
          <div className="spacer" />
          <button className="btn ghost" onClick={onClose}>
           {tr("Renunță")}
          </button>
          <button className="btn primary" onClick={() => void save()}>
            {editing ? tr("Salvează") : tr("Adaugă profilul")}
          </button>
        </div>
      </div>
    </div>
  )
}

export function AccountsPage() {
  const profiles = useStore((s) => s.profiles)
  const { toast, loadProfiles } = useStore(useShallow(({ toast, loadProfiles }) => ({ toast, loadProfiles })))
  const [addingGemini, setAddingGemini] = useState(false)
  /** Gemini with the subscription: the profile is made at once, the sign-in is Google's own page in the Jolty browser */
  const addGemini = async (): Promise<void> => {
    setAddingGemini(true)
    try {
      const { profile, loggedIn } = await api.setup.account('gemini')
      await loadProfiles()
      if (!loggedIn) {
        toast(tr("Conectează-te la Google în fereastra browserului Jolty (cu abonamentul Gemini). Aștept..."))
        const status = await api.profiles.login(profile.id)
        if (!status.loggedIn) throw new Error(status.error || tr("Nu m-am putut conecta la Gemini."))
      }
      await loadProfiles()
      toast(tr("Profil adăugat"))
    } catch (err) {
      toast(errMsg(err), true)
    } finally {
      setAddingGemini(false)
    }
  }
  const [modal, setModal] = useState<{ profile?: Profile } | null>(null)
  const dragProps = useProfileDrag(profiles.map((p) => p.id))
  return (
    <div className="page">
      <div className="page-inner">
        <div className="row">
          <h1 className="page-title">{tr("Conturi și chei")}</h1>
          <div className="spacer" />
          {!profiles.some((p) => p.engine === 'gemini') && (
            <button className="btn" disabled={addingGemini} onClick={() => void addGemini()} title={tr("Abonamentul tău Gemini din browserul Jolty")}>
              {addingGemini ? <Spin size={14} /> : <Plus size={16} />} {tr("Adaugă Gemini")}
            </button>
          )}
          <button className="btn primary" onClick={() => setModal({})}>
            <Plus size={16} /> {tr("Adaugă profil")}
          </button>
        </div>
        <p className="lead">
         {tr("Fiecare abonament are profilul lui, cu login-ul oficial Anthropic sau OpenAI. Comuți tu între ele din conversație; Jolty trece singur de la unul la altul doar dacă pornești asta în Setări. Pentru al doilea cont Claude: Adaugă profil → Claude Code → Abonament.")}
        </p>
        <div className="grid two">
          {profiles.map((p) => (
            <ProfileCard key={p.id} profile={p} onEdit={() => setModal({ profile: p })} dragProps={dragProps(p.id)} />
          ))}
        </div>
      </div>
      {modal && <ProfileModal profile={modal.profile} onClose={() => setModal(null)} />}
    </div>
  )
}
