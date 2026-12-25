// Dev gallery for the activity board: the real ActivityGraph and Liquid with fixed data, in the theme and width given in the URL
// (?theme=volt|glass|frost&w=372&lp=1&rm=1). Used by test/activity-shots.mjs for screenshots and frame timing; not part of the app.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/transitions.css'
import '../../src/renderer/src/themes.css'
import '../../src/renderer/src/theme-new.css'
import '../../src/renderer/src/theme-volt.css'
import '../../src/renderer/src/theme-glass.css'
import '../../src/renderer/src/lowpower.css'
import '../../src/renderer/src/components/activity-graph.css'
import type { ChatItem } from '@shared/types'
import { addLocales, setLang } from '@shared/i18n'
import { themeOf } from '@shared/themes'

const q = new URLSearchParams(location.search)
const def = themeOf(q.get('theme'))
Object.assign(document.documentElement.dataset, { theme: def.id, ui: def.look === 'legacy' ? 'legacy' : 'new', look: def.look, kind: def.kind, scheme: def.scheme })
if (q.get('lp')) document.documentElement.classList.add('low-power')
if (q.get('rm')) document.documentElement.classList.add('reduce-motion')
const w = Number(q.get('w') || 372)
// ?lang=fr: the board in another language (long names)
const lang = q.get('lang')
if (lang && lang !== 'ro') {
  const dicts = import.meta.glob<Record<string, string>>('../../src/shared/locales/*.json', { import: 'default' })
  const load = dicts[`../../src/shared/locales/${lang}.json`]
  if (load) addLocales({ [lang]: await load() })
  setLang(lang)
}

const { ActivityGraph } = await import('../../src/renderer/src/components/ActivityGraph')
const { Liquid } = await import('../../src/renderer/src/components/Liquid')
const { LOOKS } = await import('../../src/renderer/src/components/glass-orb')

let n = 0
const tool = (name: string, status: 'done' | 'error' | 'running' = 'done'): ChatItem => ({ kind: 'tool', id: `t${n++}`, name, title: name, status, input: {} }) as unknown as ChatItem
const base: ChatItem[] = [
  { kind: 'user', id: 'u1', text: 'hi' } as ChatItem,
  { kind: 'assistant', id: 'a1', text: 'ok' } as ChatItem,
  tool('Read'),
  tool('Read'),
  tool('Edit'),
  tool('Bash'),
  tool('Bash', 'error'),
  tool('WebFetch'),
  tool('Skill')
]
const busy: ChatItem[] = [...base, tool('Grep'), tool('mcp__jolty-browser__browser_navigate'), tool('Task'), tool('Bash', 'running')]
const phases = {
  idle: { key: 'idle', on: false, name: 'Gata' },
  run: { key: 'run', on: true, name: 'Rulează o comandă' },
  approval: { key: 'approval', on: true, name: 'Așteaptă aprobarea ta' }
}
const mode = q.get('state')
const scenes: { label: string; items: ChatItem[]; phase: (typeof phases)['idle'] }[] = mode === 'liquid' ? [] : mode
  ? [{ label: mode, items: mode === 'idle' ? base : busy, phase: phases[mode as keyof typeof phases] }]
  : [
      { label: 'idle', items: base, phase: phases.idle },
      { label: 'busy', items: busy, phase: phases.run },
      { label: 'empty', items: [], phase: phases.idle }
    ]

function Gallery() {
  if (mode === 'blank') return <aside className="live" style={{ width: w, maxWidth: 'none', minHeight: '100vh' }} />
  return (
    <div style={{ display: 'flex', gap: 0, minHeight: '100vh' }}>
      <aside className="live" style={{ width: w, maxWidth: 'none' }}>
        {scenes.map((s) => (
          <div key={s.label} className="live-section live-status" data-scene={s.label}>
            <ActivityGraph items={s.items} phase={s.phase as never} engine="claude" model="opus" context={s.label === 'empty' ? undefined : 41} iq={58} effort="high" />
            <div className="state-name">{s.phase.name}</div>
          </div>
        ))}
        {(!mode || mode === 'liquid') && (<div className="live-section" data-scene="liquid" style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          {[0, 12, 41, 78, 92].map((p) => (
            <Liquid key={p} pct={p} size={21} high={p >= 80} calm={q.has('calm')} />
          ))}
          {[41, 92].map((p) => (
            <Liquid key={`b${p}`} pct={p} size={64} high={p >= 80} calm={q.has('calm')} />
          ))}
        </div>)}
      </aside>
    </div>
  )
}
/** state=orbs: the glass sphere at its real size and close up; look=thin|crystal|heavy; one=PCT&size=N is a single one */
function Orbs() {
  const look = LOOKS[(q.get('look') || 'crystal') as keyof typeof LOOKS]
  const at = [4, 23, 55, 77, 92]
  const row = (size: number) => at.map((p) => <Liquid key={`${size}-${p}`} pct={p} size={size} high={p >= 80} calm={!q.has('work')} look={look} />)
  const [one, setOne] = useState(Number(q.get('one')))
  useEffect(() => {
    // for the film: the level jumps while the page is recorded
    ;(window as unknown as { level: (p: number) => void }).level = setOne
  }, [])
  if (q.has('one'))
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center', background: def.preview.page }}>
        <Liquid pct={one} size={Number(q.get('size') || 160)} high={one >= 80} calm={!q.has('work')} look={look} />
      </div>
    )
  return (
    <div style={{ minHeight: '100vh', padding: 12, boxSizing: 'border-box', background: def.preview.page }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', height: 40 }}>{row(26)}</div>
      <div style={{ display: 'flex', gap: 26, alignItems: 'center', height: 130, paddingInline: 10 }}>{row(92)}</div>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(mode === 'orbs' ? <Orbs /> : <Gallery />)
