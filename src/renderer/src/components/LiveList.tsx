import { Check, ChevronRight, CircleAlert, GitBranch, GitMerge, X } from 'lucide-react'
import { Fragment, useMemo } from 'react'
import { api, basename, liveRows, useStore } from '../store'
import { attentionCount, liveGroups, nextAttention, type LiveState } from '@shared/live'
import { KidsToggle, useOpenKids } from './KidsToggle'
import { LiveAgents } from './LiveAgents'
import { useSavedFold } from './saved-fold'
import type { SessionMeta } from '@shared/types'
import { keyLabels } from '@shared/shortcuts'
import { copyItem, showMenu } from './ContextMenu'
import { BranchButton, openMerge } from './MergePanel'
import { Elapsed } from './Elapsed'
import { awaitingText } from '@shared/lead-wake'
import { EngineMark } from './EngineMark'
import { whoHint } from '@shared/ai-logo'
import { useSteady } from '../steady'
import { stillLive } from '@shared/live'
import './live-list.css'
import { tr } from '@shared/i18n'
import { useShallow } from 'zustand/shallow'

const MAC = /Mac/i.test(navigator.platform)

/**
 * What is going on right now, above the conversation list: sessions waiting for the user, sessions working
 * (with their current step) and sessions that finished while the user was elsewhere. One click switches to one.
 */
export function LiveList() {
  const { sessions, status, permissions, unseen, plans, clocks, activeId, page, openSession, dismissUnseen, profiles } = useStore(useShallow(({ sessions, status, permissions, unseen, plans, clocks, activeId, page, openSession, dismissUnseen, profiles }) => ({ sessions, status, permissions, unseen, plans, clocks, activeId, page, openSession, dismissUnseen, profiles })))
  const now = useMemo(() => liveRows({ sessions, status, permissions, unseen }), [sessions, status, permissions, unseen])
  const rows = useSteady(now, stillLive)
  const hide = (id: string): void => {
    dismissUnseen(id)
    void api.sessions.seen(id).catch(() => undefined)
  }
  const setPage = useStore((s) => s.setPage)
  const opened = useOpenKids()
  const [folded, setFolded] = useSavedFold('jolty.liveFolded')
  const groups = useMemo(() => liveGroups(rows, sessions), [rows, sessions])
  if (!rows.length) return null
  const need = attentionCount(rows)
  const next = nextAttention(rows, page === 'chat' ? activeId : undefined)
  const chip = (keys: string[]): string[] => keyLabels(keys, MAC)
  let at = -1
  const row = (s: SessionMeta, state: LiveState | 'parent', depth: number, kids: number): React.ReactNode => {
        const i = ++at
        const profile = profiles.find((p) => p.id === s.profileId)
        const step = plans[s.id]?.find((x) => x.status === 'active')?.text
        const detail = state === 'waiting' ? permissions[s.id]?.[0]?.title : step || basename(s.cwd)
        return (
          <div
            key={s.id}
            className={`live-item ${state === 'parent' ? '' : state} ${page === 'chat' && activeId === s.id ? 'active' : ''}`}
            style={depth ? { paddingInlineStart: 26 } : undefined}
            role="button"
            tabIndex={0}
            title={`${s.title}\n${whoHint(s.engine, profile, s.model)}\n${s.cwd}${i < 9 ? `\nAlt+${i + 1}` : ''}${state === 'done' ? `\n${tr("Ascunde din Live")}: ${chip(['Mod', 'D']).join('+')}` : ''}`}
            onClick={() => void openSession(s.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                void openSession(s.id)
              } else if (state === 'done' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
                // the same key hides the open conversation from anywhere (App.tsx); here it is the focused row
                e.preventDefault()
                e.stopPropagation()
                hide(s.id)
              }
            }}
            onContextMenu={(e) =>
              showMenu(e, [
                ...(s.worktree ? [{ label: tr("Asistent de merge"), icon: GitMerge, run: () => openMerge(s.id) }, copyItem(tr("Copiază numele branch-ului"), s.worktree.branch, GitBranch), { label: tr("Arată worktree-ul în Explorer"), run: () => void api.app.revealPath(s.worktree!.path) }] : []),
                ...(state === 'done' ? [{ label: tr("Ascunde din Live"), run: () => hide(s.id) }] : [])
              ])
            }
          >
            {state === 'waiting' && <CircleAlert size={13} className="live-icon wait mark-old" />}
            {state === 'done' && <Check size={13} className="live-icon done mark-old" />}
            {state === 'leading' ? <span className="awaiting-mark" aria-hidden="true" /> : <EngineMark engine={s.engine} profile={profile} model={s.model} state={state === 'parent' ? '' : state} className={state === 'running' ? '' : 'mark-new'} />}
            <span className="live-text">
              <span className="live-title">
                <BranchButton s={s} />
                <span className="ellipsis">{s.title}</span>
              </span>
              {/* what its sessions do is on the line under it */}
              {!(kids > 0 && state !== 'waiting') && <span className="live-sub ellipsis" style={{ ['--c' as string]: profile?.color }}>
                {state === 'waiting' ? tr("Așteaptă aprobarea ta") : state === 'done' ? tr("Gata") : state === 'leading' ? awaitingText(1) : tr("Rulează")}
                {detail ? ` · ${detail}` : ''}
              </span>}
            </span>
            {state === 'running' && (
              <span className="live-time">
                <Elapsed since={clocks[s.id]?.turn} />
              </span>
            )}
            {state === 'done' && <kbd className="live-kbd hide-key">{chip(['Mod', 'D']).join('+')}</kbd>}
            {state === 'done' && (
              <button
                className="live-x"
                title={`${tr("Ascunde din Live")} (${chip(['Mod', 'D']).join('+')})`}
                onClick={(e) => {
                  e.stopPropagation()
                  hide(s.id)
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        )
  }
  return (
    <section className={`live-list ${folded ? 'folded' : ''}`} aria-label={tr("Live")}>
      <div className="live-head">
        <button type="button" className="section-fold live-head-count" aria-expanded={!folded} title={tr("Arată sau ascunde lista Live")} onClick={() => setFolded(!folded)}>
          <span className="label">{tr("Live")}</span>
          <span className="label">{rows.length}</span>
          <ChevronRight size={12} className="section-chev" aria-hidden />
        </button>
        {need > 0 && <button type="button" className="label live-need" onClick={() => setPage('inbox')} title={`${tr("Conversații care așteaptă un răspuns sau au terminat și nu le-ai văzut")}\n${tr("Deschide pagina „Te așteaptă”")}`}>{need === 1 ? tr("1 așteaptă după tine") : tr("{n} așteaptă după tine", { n: need })}</button>}
      </div>
      {!folded && groups.map((g) => {
        const open = opened.has(g.session.id)
        const n = (st: LiveState): number => g.kids.filter((k) => k.state === st).length
        return (
          <Fragment key={g.session.id}>
            {row(g.session, g.state, 0, g.kids.length)}
            {(g.state === 'running' || g.state === 'waiting') && <LiveAgents session={g.session} depth={0} />}
            {g.kids.length > 0 && <KidsToggle lead={g.session.id} counts={{ running: n('running') + n('leading'), waiting: n('waiting'), done: n('done') }} active={page === 'chat' && g.kids.some((k) => k.session.id === activeId)} />}
            {open && g.kids.map((k) => (
              <Fragment key={k.session.id}>
                {row(k.session, k.state, 1, 0)}
                {(k.state === 'running' || k.state === 'waiting') && <LiveAgents session={k.session} depth={1} />}
              </Fragment>
            ))}
          </Fragment>
        )
      })}
      {!folded && next && (
        <button type="button" className="live-next" onClick={() => void openSession(next.session.id)} title={`${tr("Deschide următoarea conversație care are nevoie de tine")} (${chip(['Mod', 'J']).join('+')})`}>
          <span className="live-next-text">
            {next.state === 'waiting' ? tr("Următoarea: {title} · așteaptă", { title: next.session.title }) : tr("Următoarea: {title} · gata", { title: next.session.title })}
          </span>
          <kbd className="live-kbd">{chip(['Mod', 'J']).join('+')}</kbd>
        </button>
      )}
    </section>
  )
}
