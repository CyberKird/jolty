import { ArrowUp } from 'lucide-react'
import { Spin } from './Spin'
import { useCallback, useEffect, useRef, useState } from 'react'
import { hasJoltyComputer, opensAuto, type Profile } from '@shared/types'
import { tr } from '@shared/i18n'
import { api, basename, errMsg, useStore } from '../store'
import { LiveWords, useLiveText } from '../live-text'
import { usePttSetting } from '../dictation'
import { VoiceButton } from './VoiceButton'
import './quick.css'
import './skydive.css'

/**
 * The quick entry box (main/quick.ts): type or dictate, Enter starts a new chat, Esc puts it away. Opened by the Skydive shortcut, the
 * chat it starts works on the PC at once, in the background.
 */
export function QuickEntry() {
  const [text, setText] = useState('')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [projects, setProjects] = useState<string[]>([])
  const [profileId, setProfileId] = useState('')
  // '': the model picks the project in the general Jolty folder, offered while that setting is on
  const [cwd, setCwd] = useState('')
  const [auto, setAuto] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sky, setSky] = useState(false)
  const ptt = usePttSetting()
  const toast = useStore((s) => s.toasts.at(-1))
  const ta = useRef<HTMLTextAreaElement>(null)

  // every time it opens: the accounts and projects as they are now, last used ones picked
  const load = useCallback(async () => {
    const [list, sessions, s] = await Promise.all([api.profiles.list(), api.sessions.list(), api.app.settings()])
    const dirs = [...new Set([s.lastCwd, ...[...sessions].sort((a, b) => b.updatedAt - a.updatedAt).map((x) => x.cwd)].filter((d): d is string => Boolean(d)))].slice(0, 12)
    setProfiles(list)
    setProjects(dirs)
    setProfileId((cur) => (list.some((p) => p.id === cur) ? cur : list.find((p) => p.id === s.lastProfileId)?.id || list[0]?.id || ''))
    const autoOn = s.autoProject !== false
    setAuto(autoOn)
    // the folder chosen for new chats; none chosen: the automatic project
    setCwd((cur) => (dirs.includes(cur) ? cur : opensAuto(s) || (autoOn && !s.lastCwd) ? '' : dirs[0] || ''))
  }, [])

  useEffect(() => {
    document.documentElement.classList.add('quick')
    void load()
    const off = api.background.onQuickShown((mode) => {
      setError('')
      setSky(mode === 'skydive')
      void load()
      requestAnimationFrame(() => ta.current?.focus())
    })
    ta.current?.focus()
    return off
  }, [load])

  // an engine without computer control is not offered for Skydive; the choice for ordinary chats stays as it was
  const able = sky ? profiles.filter((p) => hasJoltyComputer(p.engine)) : profiles
  const account = able.some((p) => p.id === profileId) ? profileId : (able[0]?.id ?? '')

  const submit = async (): Promise<void> => {
    // Enter while dictating ends it and sends once the final words are in
    if (sending || live.hold() || !text.trim()) return
    if (sky && !account) return setError(tr("Niciunul dintre conturile tale nu poate controla PC-ul. Adaugă unul Claude Code sau Codex."))
    if (!profileId) return setError(tr("Adaugă întâi un cont în Jolty."))
    if (!cwd && !auto) return setError(tr("Deschide Jolty și alege întâi folderul proiectului."))
    setSending(true)
    setError('')
    try {
      await api.background.quickSubmit({ text, profileId: sky ? account : profileId, cwd, skydive: sky })
      setText('')
      // the folder was for this chat; the next opening picks again
      setCwd('')
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSending(false)
    }
  }

  const live = useLiveText(text, setText, ta, submit)

  return (
    <div
      className={`quick-box${sky ? ' skydive' : ''}`}
      onKeyDown={(e) => {
        // Esc while dictating only drops the recording (VoiceButton)
        if (e.key === 'Escape' && !document.querySelector('.voice.rec')) void api.background.quickClose()
      }}
    >
      <div className="quick-top">
        <span className="quick-mark" aria-hidden>
          <svg width={7} height={24} viewBox="0 0 205 740">
            <polygon points="52,0 170,0 118,300 205,284 56,740 84,408 0,426" />
          </svg>
        </span>
        <div className="live-field">
          <textarea
            ref={ta}
            value={text}
            className={live.view ? 'dictating' : undefined}
            rows={2}
            placeholder={sky ? tr("Ce să fac pe PC-ul tău?") : tr("Ce construim azi?")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit()
              }
            }}
          />
          {live.view && <LiveWords text={text} view={live.view} field={ta} />}
        </div>
      </div>
      <div className="quick-bar">
        {sky && <span className="quick-tag">Skydive</span>}
        <select className="quick-pick" value={account} onChange={(e) => setProfileId(e.target.value)} aria-label={tr("Profil")}>
          {able.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {!sky && <select className="quick-pick" value={cwd} onChange={(e) => setCwd(e.target.value)} aria-label={tr("Proiect")} title={cwd || (auto ? tr("Modelul alege sau creează proiectul în folderul Jolty") : tr("Proiect"))}>
          {auto && <option value="">{tr("Proiect automat")}</option>}
          {projects.map((d) => (
            <option key={d} value={d}>
              {basename(d)}
            </option>
          ))}
        </select>}
        <VoiceButton target={live.target} field={ta} ptt={sky && ptt} />
        <span className={`quick-note ${error || toast?.error ? 'error' : ''}`} role="status" title={error || toast?.text}>
          {error || toast?.text}
        </span>
        <span className="quick-keys">{sky ? tr("Enter pornește · Esc închide") : tr("Enter trimite · Esc închide")}</span>
        <button className="btn primary send-btn" onClick={() => void submit()} disabled={!text.trim() || sending} title={sky ? tr("Pornește Skydive (Enter)") : tr("Conversație nouă (Enter)")} aria-label={sky ? tr("Pornește Skydive (Enter)") : tr("Conversație nouă")}>
          {sending ? <Spin size={15} /> : <ArrowUp size={17} />}
        </button>
      </div>
    </div>
  )
}
