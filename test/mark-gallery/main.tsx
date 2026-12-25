// The marks of the conversations in every state, large and at their real size, for test/mark-video.mjs (no app data needed).
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useState } from 'react'
import type { Profile } from '@shared/types'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/row-sub.css'
import '../../src/renderer/src/transitions.css'
import '../../src/renderer/src/fonts.css'
import '../../src/renderer/src/theme-new.css'
import '../../src/renderer/src/theme-volt.css'
import '../../src/renderer/src/theme-glass.css'
import { applyTheme } from '../../src/renderer/src/theme'
import { EngineMark, type MarkState } from '../../src/renderer/src/components/EngineMark'

applyTheme((new URLSearchParams(location.search).get('theme') || 'volt') as 'volt')
const p = (name: string, engine: Profile['engine'], baseUrl?: string): Profile => ({ id: name, name, engine, auth: baseUrl ? 'endpoint' : 'subscription', isDefaultDir: false, baseUrl, color: '#888' })
const WHO: [string, Profile, string?][] = [['Speed up the invoice export', p('Claude', 'claude')], ['Login page keeps the old session', p('Codex', 'codex'), 'gpt-6.2'], ['Sources for the harbor article', p('Gemini', 'gemini')], ['Import last year from CSV', p('DeepSeek', 'claude', 'https://api.deepseek.com'), 'deepseek-flash'], ['Rewrite the interview outline', p('NanoGPT', 'claude', 'https://api.nano-gpt.com'), 'kimi-k3'], ['Translate the old letters', p('NanoGPT', 'claude', 'https://api.nano-gpt.com'), 'z-ai/glm-5.3-uncensored'], ['Outline for chapter two', p('NanoGPT', 'claude', 'https://api.nano-gpt.com'), 'deepseek-v4.1-flash-uncensored']]
let set: (s: [MarkState, string]) => void
function Stage() {
  const [[state, text], put] = useState<[MarkState, string]>(['', 'At rest: the logo of the AI'])
  set = (s) => flushSync(() => put(s))
  return (
    <div style={{ width: 760, height: 460, boxSizing: 'border-box', padding: '26px 30px', background: 'var(--s1)' }}>
      <div style={{ fontSize: 19, fontWeight: 600, color: 'var(--white)', height: 40 }}>{text}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '26px 24px 40px' }}>
        {WHO.map(([t, who, model]) => <EngineMark key={t} engine={who.engine} profile={who} model={model} state={state} size={76} />)}
      </div>
      <div style={{ width: 300 }}>
        {WHO.map(([t, who, model], i) => (
          <div key={t} className={`session-item ${i === 0 ? 'active' : ''}`}>
            <EngineMark engine={who.engine} profile={who} model={model} state={state} />
            <span className="title">{t}</span>
            <span className="when">{state === 'running' ? '0:42' : `${i * 7 + 2} min`}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Stage />)
;(window as unknown as { put: (s: MarkState, t: string) => void }).put = (s, t) => set([s, t])
