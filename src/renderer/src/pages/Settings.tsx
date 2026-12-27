import { Coffee, Cpu, Trash2, Keyboard, ExternalLink, UserRound, Eye, FolderOpen, Gauge, Globe, Info, Languages, RefreshCw, Save, ShieldCheck, Sparkles, SlidersHorizontal, Wand2, ZoomIn } from 'lucide-react'
import { Spin } from '../components/Spin'
import { useEffect, useRef, useState } from 'react'
import { COSTLY_CHOICES, costlyFrom } from '@shared/resume-cost'
import type { AppSettings } from '@shared/types'
import { isAcp } from '@shared/types'
import { AccountSettings } from './AccountSettings'
import { BrowserSettings } from './BrowserSettings'
import { BackgroundSettings } from './BackgroundSettings'
import { DiagnosticsCard } from './DiagnosticsCard'
import { DiskCareCard } from './DiskCareCard'
import { PhoneSettings } from './PhoneSettings'
import { ThemeSettings } from './ThemeSettings'
import { ComputerSettings } from './ComputerSettings'
import { ConnectorsSettings } from './ConnectorsSettings'
import { ImagePathsSettings } from './ImagePathsSettings'
import { InstructionsSettings } from './InstructionsSettings'
import { SavedFilesSettings } from './SavedFilesSettings'
import { ChildSessionsSettings } from './ChildSessionsSettings'
import { ModelAccessSettings } from './ModelAccessSettings'
import { LimitSettings } from './LimitSettings'
import { ProjectsSettings } from './ProjectsSettings'
import { DictationSettings } from './DictationSettings'
import { api, errMsg, timeAgo, useStore } from '../store'
import { setMascot, setMascotSize } from '../mascot/Mascot'
import { openWhatsNew } from '../components/WhatsNew'
import { openShortcuts } from '../components/Shortcuts'
import { PageTabs, useSavedTab } from '../components/PageTabs'
import { soundsOn } from '../mascot/sfx'
import { reduceMotion, setLowPowerMode } from '../lowpower'
import { getLang, LANGUAGES, tr } from '@shared/i18n'
import { GEMINI_BROWSER } from '@shared/gemini'
import { KOFI_URL } from '@shared/links'
import { useShallow } from 'zustand/shallow'
import { Select } from '../components/Select'
import { askUpdate, cancelUpdateWait, waitText } from '../components/UpdateDialog'
import { MachineSettings } from '../components/MachineSettings'

const TABS = ['general', 'account', 'models', 'tools', 'access', 'privacy', 'about'] as const
type Tab = (typeof TABS)[number]
/** the tabs with fields that wait for Save (paths, the vision profile, the browser profile) */
const NEEDS_SAVE: Tab[] = ['models', 'tools']
/** those fields: Save writes only them. Everything else is saved when it changes, some of it by cards that keep their own copy (the theme),
 *  so writing the whole page back would undo a choice made a moment ago. */
const WAITING = ['claudePath', 'codexPath', 'hermesPath', 'opencodePath', 'visionProfileId', 'browserProfileDir'] as const
/** A paired phone shows the PC's settings: what acts on the PC's own files (the log, deleting the data) stays at the PC. */
const onPhone = (): boolean => document.documentElement.classList.contains('remote')

export function SettingsPage() {
  const profiles = useStore((s) => s.profiles)
  const { toast } = useStore(useShallow(({ toast }) => ({ toast })))
  const [s, setS] = useState<AppSettings>()
  const [version, setVersion] = useState('')
  const [tab, setTab] = useSavedTab<Tab>('jolty.settingsTab', TABS)
  // the fields that wait for Save as they are saved, to tell a typed one from an old one
  const saved = useRef<AppSettings>(undefined)
  // read again when the user comes back from Windows' own settings
  const [notifyBlocked, setNotifyBlocked] = useState(false)
  useEffect(() => {
    const read = (): void => void api.app.notificationsBlocked().then(setNotifyBlocked).catch(() => undefined)
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [])
  useEffect(() => {
    // a model, the phone or another window changed something: the page follows, except in a field the user is typing in
    const read = (): void =>
      void api.app.settings().then((now) => {
        const before = saved.current
        saved.current = now
        setS((old) => (old && before ? { ...now, ...Object.fromEntries(WAITING.filter((k) => old[k] !== before[k]).map((k) => [k, old[k]])) } : now))
      })
    read()
    window.addEventListener('jolty:settings', read)
    void api.app.version().then(setVersion)
    return () => window.removeEventListener('jolty:settings', read)
  }, [])
  if (!s) return null
  const visionCandidates = profiles.filter((p) => !isAcp(p.engine) && (p.auth !== 'endpoint' || p.vision))
  return (
    <div className="page">
      <div className="page-inner narrow">
        <h1 className="page-title">{tr("Setări")}</h1>
        <p className="lead">Jolty {version}</p>
        <PageTabs
          label={tr("Setări")}
          tab={tab}
          onPick={setTab}
          tabs={[
            { id: 'general', label: tr("General"), icon: SlidersHorizontal },
            { id: 'account', label: tr("Cont"), icon: UserRound },
            { id: 'models', label: tr("Modele și sesiuni"), icon: Cpu },
            { id: 'tools', label: tr("Browser și computer"), icon: Globe },
            { id: 'access', label: tr("Acces pentru model"), icon: Wand2 },
            { id: 'privacy', label: tr("Confidențialitate"), icon: ShieldCheck },
            { id: 'about', label: tr("Actualizări și despre"), icon: Info }
          ]}
        />
        <div role="tabpanel" className="settings-pane" key={tab}>
          {tab === 'account' && <AccountSettings />}
          {tab === 'general' && (
            <>
              <div className="card" style={{ marginBottom: 14 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <Languages size={16} color="var(--volt)" />
                  <b>{tr("Limba aplicației")}</b>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                  {tr("Limba interfeței. Modelele îți răspund în limba în care le scrii, oricare ar fi aceasta.")}
                </p>
                <Select
                  className="select"
                  value={getLang()}
                  onChange={async (e) => {
                    await api.app.saveSettings({ language: e.target.value })
                    // every text is rebuilt in the new language
                    location.reload()
                  }}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </div>
              <ThemeSettings current={s.theme} clear={s.glassClear} />
              <BackgroundSettings />
              <PhoneSettings />
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={reduceMotion(s.reduceMotion)}
                  onChange={async (e) => {
                    const reduceMotion = e.target.checked
                    document.documentElement.classList.toggle('reduce-motion', reduceMotion)
                    setS(await api.app.saveSettings({ reduceMotion }))
                  }}
                />
                <span>
                  <b>{tr("Reduce mișcarea")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                   {tr("Fără animații: panourile, meniurile și paginile apar instant.")}
                  </span>
                </span>
              </label>
              <div className="card" style={{ marginBottom: 14 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <ZoomIn size={16} color="var(--volt)" />
                  <b>{tr("Mărimea interfeței")}</b>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                  {tr("Pe automat, interfața se micșorează puțin pe ecranele 1080p și pe laptopuri, ca să încapă mai mult. O poți schimba și cu Ctrl + rotița sau Ctrl +/-, iar Ctrl+0 o readuce pe automat.")}
                </p>
                <Select
                  className="select"
                  aria-label={tr("Mărimea interfeței")}
                  value={String(s.uiScale ?? 'auto')}
                  onChange={async (e) => {
                    const v = e.target.value
                    setS(await api.app.saveSettings({ uiScale: v === 'auto' ? 'auto' : Number(v) }))
                  }}
                >
                  <option value="auto">{tr("Automat (după ecran)")}</option>
                  {[80, 90, 100, 110, 125].map((n) => (
                    <option key={n} value={String(n)}>{n}%</option>
                  ))}
                </Select>
              </div>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={s.sessionSubtitles !== false}
                  onChange={async (e) => setS(await api.app.saveSettings({ sessionSubtitles: e.target.checked }))}
                />
                <span>
                  <b>{tr("Rânduri cu detalii în listă")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Sub fiecare conversație din bara laterală: ce face acum, ce așteaptă sau ultimul răspuns, plus timpul scurs cât lucrează.")}
                  </span>
                </span>
              </label>
              <ImagePathsSettings s={s} />
              <div className="card" style={{ marginBottom: 14 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <Gauge size={16} color="var(--volt)" />
                  <b>{tr("Mod economic")}</b>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                  {tr("Aspect plat, fără animații decorative și o mascotă mai ușoară, pentru PC-uri slabe. Automat îl pornește pe PC-uri cu cel mult 4 nuclee sau 4 GB de memorie.")}
                </p>
                <Select
                  className="select"
                  aria-label={tr("Mod economic")}
                  value={s.lowPower ?? 'auto'}
                  onChange={async (e) => {
                    const lowPower = e.target.value as 'auto' | 'on' | 'off'
                    setLowPowerMode(lowPower)
                    setS(await api.app.saveSettings({ lowPower }))
                  }}
                >
                  <option value="auto">{tr("Automat (după PC)")}</option>
                  <option value="on">{tr("Mereu pornit")}</option>
                  <option value="off">{tr("Mereu oprit")}</option>
                </Select>
              </div>
              <MachineSettings s={s} setS={setS} />
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={s.mascot !== false}
                  onChange={async (e) => {
                    await setMascot(e.target.checked)
                    setS(await api.app.settings())
                  }}
                />
                <span>
                  <b>{tr("Mascota Jolty")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                   {tr("Jolty umblă prin interfață: tastează cât lucrează modelul, arată spre cererile de aprobare, sare de bucurie la final. Îl poți prinde de glugă și arunca.")}
                  </span>
                </span>
              </label>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={s.mascotSounds !== false}
                  onChange={async (e) => {
                    soundsOn(e.target.checked)
                    setS(await api.app.saveSettings({ mascotSounds: e.target.checked }))
                  }}
                />
                <span>
                  <b>{tr("Sunetele lui Jolty")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Sunete scurte și încete când sare, aterizează, e aruncat sau se bucură. Tac cât lucrezi în altă fereastră.")}
                  </span>
                </span>
              </label>
              <label className="card row" style={{ marginBottom: 14 }}>
                <span>
                  <b>{tr("Mărimea lui Jolty")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Cât de mare e mascota. Se schimbă pe loc.")}
                  </span>
                </span>
                <Select
                  className="select"
                  style={{ marginLeft: 'auto', width: 'auto' }}
                  value={s.mascotSize ?? 'big'}
                  onChange={async (e) => {
                    await setMascotSize(e.target.value as 'small' | 'normal' | 'big')
                    setS(await api.app.settings())
                  }}
                >
                  <option value="small">{tr("Mică")}</option>
                  <option value="normal">{tr("Normală")}</option>
                  <option value="big">{tr("Mare")}</option>
                </Select>
              </label>
              {notifyBlocked && (
                <div className="card row" style={{ marginBottom: 14, gap: 14, flexWrap: 'wrap' }}>
                  <span className="muted small" style={{ flex: 1, minWidth: 240 }}>
                    {tr("Windows blochează notificările Jolty: sunt oprite în setările Windows, așa că nu apar în afara ferestrei.")}
                  </span>
                  <button className="btn small" onClick={() => void api.app.openNotificationSettings()}>
                    {tr("Deschide setările Windows")}
                  </button>
                </div>
              )}
              {(
                [
                  ['notifyDone', tr("Notificare la sfârșitul unei sarcini"), tr("Primești o notificare Windows când un model termină sau se oprește cu o eroare, cât timp Jolty nu e în față.")],
                  ['notifyAttention', tr("Notificare când ai de făcut ceva"), tr("Primești o notificare când un model așteaptă o permisiune sau aprobarea unui plan, cât timp Jolty nu e în față.")],
                  ['notifySound', tr("Sunet la notificări"), tr("Sunetul Windows care însoțește notificările de mai sus.")]
                ] as const
              ).map(([key, title, hint]) => (
                <label key={key} className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                  <input type="checkbox" checked={s[key] !== false} onChange={async (e) => setS(await api.app.saveSettings({ [key]: e.target.checked }))} />
                  <span>
                    <b>{title}</b>
                    <span className="muted small" style={{ display: 'block' }}>{hint}</span>
                  </span>
                </label>
              ))}
              <DictationSettings s={s} setS={setS} />
            </>
          )}
          {tab === 'models' && (
            <>
              <InstructionsSettings s={s} setS={setS} />
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={s.askEffort !== false} onChange={async (e) => setS(await api.app.saveSettings({ askEffort: e.target.checked }))} />
                <span>
                  <b>{tr("Întreabă nivelul de gândire")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("La primul mesaj către un model, alegi tu cât să gândească, iar Jolty ține minte alegerea pentru acel model. Debifat, folosește nivelul ales ultima dată sau pe cel implicit al modelului.")}
                  </span>
                </span>
              </label>
              <ProjectsSettings s={s} setS={setS} />
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={s.modelAdvice === true} onChange={async (e) => setS(await api.app.saveSettings({ modelAdvice: e.target.checked }))} />
                <span>
                  <b>{tr("Sugerează modelul potrivit")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Când scrii o sarcină, o bară deasupra casetei îți propune alt model sau alt efort dacă cel ales nu se potrivește. Debifat, nu mai apare niciodată.")}
                  </span>
                </span>
              </label>
              <div className="card" style={{ marginBottom: 14 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <Eye size={16} color="var(--volt)" />
                  <b>{tr("Imagini pentru modelele care nu văd")}</b>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                 {tr("Când trimiți o imagine unui model fără vision (de exemplu DeepSeek sau un model local mic), profilul de aici o descrie în detaliu (text exact, interfață, cod, erori), iar modelul tău primește descrierea.")}
                </p>
                <Select className="select" value={s.visionProfileId || ''} onChange={(e) => setS({ ...s, visionProfileId: e.target.value || undefined })}>
                  <option value="">{tr("Automat (primul profil Claude)")}</option>
                  {visionCandidates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value={GEMINI_BROWSER}>{tr("Gemini (prin browserul Jolty)")}</option>
                </Select>
                <p className="muted small" style={{ marginBottom: 0 }}>
                  {tr("Gemini folosește contul tău Google din browserul Jolty, e mai lent (cam un minut) și, dacă nu merge, imaginea e descrisă de profilul automat.")}
                </p>
              </div>
              <LimitSettings s={s} setS={setS} />
              <ChildSessionsSettings s={s} setS={setS} />
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={s.compactAhead !== false} onChange={async (e) => setS(await api.app.saveSettings({ compactAhead: e.target.checked }))} />
                <span>
                  <b>{tr("Compactează din timp conversațiile pline")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Claude Code rezumă o conversație plină după ce trimiți mesajul următor, iar tu aștepți. Bifat, același rezumat se face cât citești sau scrii în ea. Costă în plus doar dacă nu mai trimiți nimic acolo: un rezumat, o singură dată.")}{' '}
                    {tr("La fel se face și cât o conversație își așteaptă sesiunile pe care le-a pornit.")}
                  </span>
                </span>
              </label>
              <div className="card row" style={{ marginBottom: 14, gap: 14, flexWrap: 'wrap' }}>
                <label className="row" style={{ flex: '1 1 260px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={s.costlyChats !== false} onChange={async (e) => setS(await api.app.saveSettings({ costlyChats: e.target.checked }))} />
                  <span>
                    <b>{tr("Întreabă înainte de mesajele scumpe")}</b>
                    <span className="muted small" style={{ display: 'block' }}>
                      {tr("Când scrii într-o conversație mare după o pauză lungă, modelul o citește din nou pe toată, la preț întreg. Jolty îți propune atunci un chat nou care o are ca referință. Apare doar unde se știe cât ține cache-ul, acum la Claude.")}
                    </span>
                  </span>
                </label>
                <Select
                  className="select"
                  style={{ width: 'auto' }}
                  aria-label={tr("De la câți tokeni")}
                  title={tr("De la câți tokeni")}
                  disabled={s.costlyChats === false}
                  value={String(costlyFrom(s))}
                  onChange={async (e) => setS(await api.app.saveSettings({ costlyChatTokens: Number(e.target.value) }))}
                >
                  {[...new Set([...COSTLY_CHOICES, costlyFrom(s)])].sort((a, b) => a - b).map((n) => (
                    <option key={n} value={String(n)}>{tr("peste {n} tokeni", { n: `${n / 1000}k` })}</option>
                  ))}
                </Select>
              </div>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={s.learningLoop !== false} onChange={async (e) => setS(await api.app.saveSettings({ learningLoop: e.target.checked }))} />
                <span>
                  <b>{tr("Învață din conversații")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Ca la Hermes: la fiecare 10 mesaje modelul își notează în memorie ce a aflat despre tine și cum vrei să lucreze, iar la fiecare 15 actualizează sau creează un skill când a apărut ceva reutilizabil. Vezi în chat ce a salvat. Nu se aplică la conversațiile temporare.")}
                  </span>
                </span>
              </label>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={Boolean(s.localModels)} onChange={async (e) => { setS(await api.app.saveSettings({ localModels: e.target.checked })); window.dispatchEvent(new Event('jolty-local-models')) }} />
                <span>
                  <b>{tr("Arată Modele locale (Ollama)")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Pagina Modele locale și rândul Ollama din Verificare sistem apar singure dacă Ollama e instalat. Jolty nu îl instalează niciodată singur.")}
                  </span>
                </span>
              </label>
              <div className="card" style={{ marginBottom: 14 }}>
                <b>{tr("Motoare")}</b>
                <p className="muted small">{tr("Claude Code și Codex sunt incluse. Hermes folosește instalarea de pe PC. Completează doar dacă vrei alt executabil.")}</p>
                <div className="field">
                  <label>Claude Code (claude.exe)</label>
                  <input className="input mono" value={s.claudePath || ''} placeholder={tr("versiunea inclusă")} onChange={(e) => setS({ ...s, claudePath: e.target.value || undefined })} />
                </div>
                <div className="field">
                  <label>Codex (codex.exe)</label>
                  <input className="input mono" value={s.codexPath || ''} placeholder={tr("versiunea inclusă")} onChange={(e) => setS({ ...s, codexPath: e.target.value || undefined })} />
                </div>
                <div className="field">
                  <label>Hermes ACP (hermes-acp.exe)</label>
                  <input className="input mono" value={s.hermesPath || ''} placeholder={tr("instalarea existentă")} onChange={(e) => setS({ ...s, hermesPath: e.target.value || undefined })} />
                </div>
                <div className="field">
                  <label>OpenCode (opencode.exe)</label>
                  <input className="input mono" value={s.opencodePath || ''} placeholder={tr("instalarea existentă")} onChange={(e) => setS({ ...s, opencodePath: e.target.value || undefined })} />
                </div>
              </div>
            </>
          )}
          {tab === 'tools' && (
            <>
              <BrowserSettings s={s} setS={setS} />
              <SavedFilesSettings s={s} setS={setS} />
              <ComputerSettings s={s} setS={setS} />
              <ConnectorsSettings setS={setS} />
            </>
          )}
          {tab === 'access' && <ModelAccessSettings s={s} setS={setS} />}
          {tab === 'privacy' && (
            <>
              <div className="card" style={{ marginBottom: 14 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <ShieldCheck size={16} color="var(--volt)" />
                  <b>{tr("Confidențialitate")}</b>
                </div>
                <p className="muted small" style={{ marginTop: 0 }}>
                 {tr("Jolty nu trimite nicio statistică. Pornește Claude Code și Codex cu telemetria, rapoartele de erori, sondajele de feedback și traficul neesențial oprite. Conversațiile, cheile și consumul rămân doar pe PC-ul tău.")}
                </p>
                <p className="muted small">
                 {tr("Folosirea conversațiilor pentru antrenarea modelelor se setează în contul fiecărui furnizor, nu în aplicație. Oprește-o o singură dată pe fiecare cont:")}
                </p>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <button className="btn small" onClick={() => void api.app.openExternal('https://claude.ai/settings/data-privacy-controls')} title={tr("Oprește „Help improve Claude”")}>
                    <ExternalLink size={13} /> {tr("Claude: confidențialitate")}
                  </button>
                  <button className="btn small" onClick={() => void api.app.openExternal('https://chatgpt.com/#settings/DataControls')} title={tr("Oprește „Improve the model for everyone”")}>
                    <ExternalLink size={13} /> {tr("ChatGPT: controlul datelor")}
                  </button>
                </div>
                <p className="faint small" style={{ marginBottom: 0 }}>
                 {tr("Cheile API Anthropic și OpenAI nu sunt folosite pentru antrenare implicit. Furnizorii compatibili (DeepSeek, MiMo, OpenRouter) au propriile reguli, iar modelele locale prin Ollama nu trimit nimic în afara PC-ului.")}
                </p>
              </div>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={s.protectSecretFiles !== false}
                  onChange={async (e) => setS(await api.app.saveSettings({ protectSecretFiles: e.target.checked }))}
                />
                <span>
                  <b>{tr("Întreabă înainte să atingă fișiere cu secrete")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                   {tr("Claude cere acordul tău înainte să citească sau să modifice .env, chei private, secrets.json și ~/.ssh, chiar și în modurile fără întrebări. Poți răspunde „da” oricând, nu e interzis. Se aplică la sesiunile pornite după schimbare.")}
                  </span>
                </span>
              </label>
            </>
          )}
          {tab === 'about' && (
            <>
              <label className="card row" style={{ marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={s.autoUpdate !== false} onChange={async (e) => setS(await api.app.saveSettings({ autoUpdate: e.target.checked }))} />
                <span>
                  <b>{tr("Actualizări automate")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Jolty descarcă singur versiunile noi în fundal și le instalează când închizi aplicația, fără întrebări. Debifat, doar te anunță, iar tu apeși Actualizează (și confirmi) când vrei.")}
                  </span>
                </span>
              </label>
              <UpdatesCard auto={s.autoUpdate !== false} />
              <div className="card row" style={{ marginBottom: 14 }}>
                <Sparkles size={16} color="var(--volt)" />
                <span style={{ flex: 1 }}>
                  <b>{tr("Ce e nou în Jolty")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Ce s-a schimbat în fiecare versiune, de la cea mai nouă. Se deschide singur o dată după fiecare actualizare.")}
                  </span>
                </span>
                <button className="btn small" onClick={openWhatsNew}>
                  {tr("Vezi noutățile")}
                </button>
              </div>
              <div className="card row" style={{ marginBottom: 14 }}>
                <Keyboard size={16} color="var(--volt)" />
                <span style={{ flex: 1 }}>
                  <b>{tr("Scurtături de tastatură")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Toate combinațiile de taste din Jolty. Le deschizi oricând cu Ctrl+/.")}
                  </span>
                </span>
                <button className="btn small" onClick={openShortcuts}>
                  {tr("Vezi lista")}
                </button>
              </div>
              <div className="card row" style={{ marginBottom: 14 }}>
                <Coffee size={16} color="var(--volt)" />
                <span style={{ flex: 1 }}>
                  <b>{tr("Susține Jolty")}</b>
                  <span className="muted small" style={{ display: 'block' }}>
                    {tr("Jolty e gratuit și îl construiesc singur. Dacă îți e de folos, o cafea mă ajută să-l duc mai departe.")}
                  </span>
                </span>
                <button className="btn small" onClick={() => void api.app.openExternal(KOFI_URL)}>
                  {tr("Ko-fi")}
                </button>
              </div>
              <div className="card row" style={{ marginBottom: 14 }}>
                <FolderOpen size={16} color="var(--volt)" />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{tr("Datele Jolty")}</b>
                  <span className="muted small mono ellipsis" style={{ display: 'block' }} title={s.dataDir}>
                    {s.dataDir}
                  </span>
                </span>
                <button className="btn small" onClick={() => void api.app.openPath(s.dataDir)} title={s.dataDir}>
                  {tr("Deschide datele Jolty")}
                </button>
                {!onPhone() && (
                  <button className="btn small danger" onClick={() => void api.app.wipeData().catch((e) => toast(errMsg(e), true))} title={tr("Șterge conversațiile, conturile și setările Jolty de pe acest PC. Windows te întreabă înainte.")}>
                    <Trash2 size={13} /> {tr("Șterge toate datele…")}
                  </button>
                )}
              </div>
              {!onPhone() && <DiskCareCard s={s} setS={setS} />}
              {!onPhone() && <DiagnosticsCard />}
            </>
          )}
        </div>
        {NEEDS_SAVE.includes(tab) && (
          <div className="row">
            <div className="spacer" />
            <button
              className="btn primary"
              onClick={async () => {
                await api.app.saveSettings(Object.fromEntries(WAITING.map((k) => [k, s[k]])))
                toast(tr("Setări salvate"))
              }}
            >
              <Save size={14} /> {tr("Salvează")}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function UpdatesCard({ auto }: { auto: boolean }) {
  const update = useStore((s) => s.update)
  const { onEvent, toast } = useStore(useShallow(({ onEvent, toast }) => ({ onEvent, toast })))
  const [busy, setBusy] = useState(false)
  // looks for another version, also while one is waiting to be installed: says what it found, since nothing else changes on screen
  const search = async (): Promise<void> => {
    const before = update?.version
    setBusy(true)
    try {
      const next = await api.updates.check()
      onEvent({ type: 'update', status: next })
      if (next.error) toast(tr("Verificarea nu a mers: {error}", { error: next.error }), true)
      else if (next.version && next.version !== before) toast(tr("Am găsit Jolty {version}.", { version: next.version }))
      else toast(tr("Nu am găsit altă versiune decât {version}.", { version: before ?? '' }))
    } finally {
      setBusy(false)
    }
  }
  const text =
    update?.waiting
      ? `${tr("Jolty se actualizează când termină")}. ${waitText(update.waiting)}.`
      : update?.state === 'ready'
      ? tr("Jolty {version} e descărcat. Repornește ca să-l instalezi, sau se instalează când închizi aplicația.", { version: update.version })
      : update?.state === 'available'
        ? tr("Jolty {version} e disponibil. Apasă Actualizează ca să-l descarci și să-l instalezi.", { version: update.version })
      : update?.state === 'downloading'
        ? `Descarc Jolty ${update.version || ''}: ${update.percent ?? 0}%.`
        : update?.state === 'checking'
          ? tr("Caut o versiune nouă…")
          : update?.state === 'latest'
            ? tr("Ai ultima versiune.{v0}", { v0: update.checkedAt ? ` Verificat ${timeAgo(update.checkedAt)}.` : '' })
            : update?.state === 'error'
              ? tr("Verificarea nu a mers: {error}", { error: update.error })
              : update?.state === 'dev'
                ? tr("Versiune de dezvoltare: actualizările vin doar în aplicația instalată.")
                : auto
                  ? tr("Jolty caută singur versiuni noi la pornire, din oră în oră și când revii în aplicație, le descarcă în fundal și te anunță.")
                  : tr("Jolty caută singur versiuni noi, dar nu le descarcă: apeși Actualizează când vrei.")
  return (
    <div className="card row" style={{ marginBottom: 14, gap: 14, flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 240 }}>
        <b>{tr("Actualizări")}</b>
        <div className="muted small" style={{ marginTop: 4 }}>
          {text}
        </div>
        {update?.machineWide && (
          <div className="muted small" style={{ marginTop: 6 }}>
            {tr("Jolty e instalat pentru toți utilizatorii, de aceea Windows cere permisiunea la fiecare actualizare. Reinstalează-l alegând „Instalează doar pentru mine” și actualizările devin silențioase.")}
          </div>
        )}
      </div>
      {update?.waiting ? (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small" onClick={() => askUpdate()} title={tr("Arată ce așteaptă")}>{tr("Detalii")}</button>
          <button className="btn small" onClick={cancelUpdateWait} title={tr("Jolty nu se mai repornește singur")}>{tr("Nu mai aștepta")}</button>
        </div>
      ) : update?.state === 'ready' || update?.state === 'available' ? (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small icon" disabled={busy} title={tr("Caută altă versiune")} aria-label={tr("Caută altă versiune")} onClick={() => void search()}>
            {busy ? <Spin size={14} /> : <RefreshCw size={14} />}
          </button>
          <button className="btn primary small" onClick={() => askUpdate()} title={tr("Arată ce lucrează acum și alegi când se repornește")}>
            {update.state === 'ready' ? tr("Repornește și actualizează") : tr("Actualizează")}
          </button>
        </div>
      ) : (
        <button
          className="btn small"
          disabled={busy || update?.state === 'checking' || update?.state === 'downloading'}
          onClick={async () => {
            setBusy(true)
            try {
              onEvent({ type: 'update', status: await api.updates.check() })
            } finally {
              setBusy(false)
            }
          }}
        >
         {tr("Caută acum")}
        </button>
      )}
    </div>
  )
}
