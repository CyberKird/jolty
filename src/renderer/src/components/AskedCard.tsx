// A question that was answered, one quiet line in the conversation: what was chosen, with its picture, and the way to change it. A changed
// choice is a message like any other: the model reads it where the work stands now.
import { useContext, useState } from 'react'
import { isWish, plainLabel, readAnswer } from '@shared/ask'
import { tr } from '@shared/i18n'
import type { AskQuestion } from '@shared/types'
import { api, errMsg, useStore } from '../store'
import { openViewer } from './ImageViewer'
import { PicScope } from './PathPics'
import { QuestionCard } from './QuestionCard'
import { useChatImage } from './Rich'
import './question.css'

const bare = (q: string): string => q.replace(/!\[[^\]\n]*\]\((?:<[^>\n]*>|[^)\n]*)\)/g, '').replace(/\s+/g, ' ').trim()

function Asked({ id, q, answer }: { id: string; q: AskQuestion; answer: string }) {
  const sessionId = useContext(PicScope)
  const [again, setAgain] = useState(false)
  const { picked, own, note } = readAnswer(q, answer)
  const first = picked.find((o) => o.image)
  const pic = useChatImage(first?.image)
  const said = [...picked.map((o) => plainLabel(o.label)), ...(own ? [own] : [])].join(', ')
  const change = (answers: Record<string, string> | undefined): void => {
    setAgain(false)
    const now = answers?.[q.question]
    if (!now || now === answer || !sessionId) return
    const r = readAnswer(q, now)
    // what the user sees in the chat is in their language; the note stands behind the choice
    const text = [...r.picked.map((o) => plainLabel(o.label)), ...(r.own ? [r.own] : [])].join(', ') + (r.note ? ` (${r.note})` : '')
    void api.sessions.send(sessionId, tr("M-am răzgândit. La întrebarea „{question}” aleg acum: {answer}", { question: bare(q.question), answer: text })).catch((err) => useStore.getState().toast(errMsg(err), true))
  }
  if (again) return <QuestionCard req={{ id: `${id}-again`, toolName: 'AskUserQuestion', title: q.question, canAllowForSession: false, questions: [q] }} ownKeys again onAnswer={change} />
  return (
    <div className="asked">
      {pic.url && first && (
        <button type="button" className="asked-pic" title={tr("Vezi în mare")} aria-label={tr("Vezi în mare")} onClick={() => openViewer(pic.url!, plainLabel(first.label))}>
          <img src={pic.url} alt="" draggable={false} />
        </button>
      )}
      <span className="asked-text">
        <span className="asked-q ellipsis" title={bare(q.question)}>{bare(q.question)}</span>
        <span className="asked-a"><span className="sr-only">{tr("Ai ales")}: </span>{said}{note && ' '}{note && <span className="asked-note">{note}</span>}</span>
      </span>
      {sessionId && (
        <button type="button" className="btn small ghost" title={tr("Alege altceva; noua alegere se trimite ca mesaj")} onClick={() => setAgain(true)}>
          {tr("M-am răzgândit")}
        </button>
      )}
    </div>
  )
}

export function AskedCard({ id, asked }: { id: string; asked: { questions: AskQuestion[]; answers: Record<string, string> } }) {
  return <div data-item={id}>{asked.questions.filter((q) => asked.answers[q.question] && !isWish(asked.answers[q.question])).map((q) => <Asked key={q.question} id={id} q={q} answer={asked.answers[q.question]} />)}</div>
}
