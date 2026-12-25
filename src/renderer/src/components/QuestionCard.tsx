// A question with choices from the agent (AskUserQuestion, ask_user). What the user has to see to choose is in the card: an option with a
// picture is a tile with it, one with something to read shows it beside or under the list. One click chooses; the magnifier (or V) opens an
// option large without choosing it, where the others are a step away. The card never covers the conversation: it scrolls inside, and folds
// to one line.
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ImageOff, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import type { AskOption, AskQuestion, PermissionRequest } from '@shared/types'
import { exitMs } from '../usePresence'
import { ImageViewer } from './ImageViewer'
import { Markdown, useChatImage } from './Rich'
import './question.css'

const hasImage = (text: string): boolean => /!\[[^\]\n]*\]\(/.test(text)
/** Something to look at larger. */
const seen = (o: AskOption): boolean => Boolean(o.image || o.preview)

/** A sketch or a piece of code keeps its columns; Markdown that says so (a fence, a picture, a heading, a list, a table) is drawn. */
function Preview({ text }: { text: string }) {
  return /```|!\[|^#{1,4} |^\s*[-*] |^\|.*\|[ \t]*\n\|[ :|-]+\|[ \t]*$/m.test(text) ? <Markdown text={text} /> : <pre>{text}</pre>
}

function Thumb({ option }: { option: AskOption }) {
  const pic = useChatImage(option.image)
  return (
    <span className="question-thumb" data-wait={!pic.url && !pic.failed && !pic.ask ? '' : undefined}>
      {pic.url ? <img src={pic.url} alt="" draggable={false} /> : pic.failed ? <ImageOff size={20} strokeWidth={1.5} aria-label={tr("Imaginea nu mai poate fi citită.")} /> : null}
    </span>
  )
}

/** Over the picture, beside the option's own button: a button cannot hold another one. */
function ThumbAsk({ src }: { src: string }) {
  const pic = useChatImage(src)
  return pic.ask ? (
    <button type="button" className="btn small question-ask" onClick={pic.allow}>
      {tr("Arată imaginea de pe {host}", { host: pic.ask })}
    </button>
  ) : null
}

/** One option large, the others a step to the left and right. */
function Large({ q, at, picked, onAt, onChoose, onClose }: { q: AskQuestion; at: number | undefined; picked: string[]; onAt: (k: number) => void; onChoose: (label: string) => void; onClose: () => void }) {
  // what was shown stays while it fades out
  const last = useRef(0)
  if (at !== undefined) last.current = at
  const k = last.current
  const o = q.options[k]
  const pic = useChatImage(o.image)
  const list = q.options.map((x, i) => (seen(x) ? i : -1)).filter((i) => i >= 0)
  const step = (by: number): void => onAt(list[(list.indexOf(k) + by + list.length) % list.length])
  const choose = (): void => {
    if (!picked.includes(o.label)) onChoose(o.label)
    onClose()
  }
  useEffect(() => {
    if (at === undefined) return
    const onKey = (e: KeyboardEvent): void => {
      const act = e.key === 'ArrowLeft' ? () => step(-1) : e.key === 'ArrowRight' ? () => step(1) : e.key === 'Enter' ? choose : e.key.toLowerCase() === 'v' && !e.ctrlKey && !e.metaKey ? onClose : undefined
      if (!act) return
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  return (
    <ImageViewer
      open={at !== undefined}
      src={pic.url || ''}
      name={o.label}
      onClose={onClose}
      body={o.image && !pic.failed ? undefined : (
        <div className="question-read" onClick={(e) => e.stopPropagation()}>
          <Preview text={o.preview || o.description || o.label} />
        </div>
      )}
      foot={
        <>
          {list.length > 1 && (
            <button className="lightbox-btn" onClick={() => step(-1)} title={tr("Varianta anterioară")} aria-label={tr("Varianta anterioară")}>
              <ChevronLeft size={18} />
            </button>
          )}
          <button className="lightbox-btn question-choose" title={o.label} onClick={choose}>
            {tr("Alege varianta asta")}
          </button>
          {list.length > 1 && (
            <button className="lightbox-btn" onClick={() => step(1)} title={tr("Varianta următoare")} aria-label={tr("Varianta următoare")}>
              <ChevronRight size={18} />
            </button>
          )}
        </>
      }
    />
  )
}

export function QuestionCard({ req, onAnswer, ownKeys }: { req: PermissionRequest; /** the number keys and Enter work only with the focus in this card (several cards on one page) */ ownKeys?: boolean; onAnswer: (answers: Record<string, string> | undefined) => void }) {
  const questions = req.questions || []
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []))
  const [typed, setTyped] = useState<string[]>(() => questions.map(() => ''))
  const [leaving, setLeaving] = useState(false)
  const [folded, setFolded] = useState(false)
  /** the option that is open large */
  const [large, setLarge] = useState<{ q: number; k: number }>()
  const rootRef = useRef<HTMLDivElement>(null)
  const answerOf = (i: number): string => {
    const text = typed[i].trim()
    return [...picked[i], ...(text ? [text] : [])].join(', ')
  }
  const complete = questions.every((_, i) => answerOf(i))
  const finish = (answers: Record<string, string> | undefined): void => {
    if (leaving) return
    setLeaving(true)
    window.setTimeout(() => onAnswer(answers), exitMs() + 20)
  }
  const send = (): void => {
    if (complete) finish(Object.fromEntries(questions.map((q, i) => [q.question, answerOf(i)])))
  }
  const choose = (i: number, label: string): void => {
    const q = questions[i]
    setPicked((all) => all.map((p, k) => (k !== i ? p : q.multiSelect ? (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]) : p[0] === label ? [] : [label])))
    // one choice or a typed answer: picking an option replaces what was typed
    if (!q.multiSelect) setTyped((all) => all.map((t, k) => (k === i ? '' : t)))
  }
  const type = (i: number, text: string): void => {
    setTyped((all) => all.map((t, k) => (k === i ? text : t)))
    if (!questions[i].multiSelect && text) setPicked((all) => all.map((p, k) => (k === i ? [] : p)))
  }
  // one question with one answer: a double click is the choice and the send
  const only = questions.length === 1 && !questions[0].multiSelect
  // number keys pick an option of the first question still open, V shows one large, Enter sends; never while typing elsewhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (leaving || folded || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.lightbox')) return
      const el = document.activeElement as HTMLElement | null
      const inCard = Boolean(el && rootRef.current?.contains(el))
      if (ownKeys && !inCard) return
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !(inCard && e.key === 'Enter')) return
      if (el?.isContentEditable) return
      if (e.key === 'Enter' && (inCard || !el || el === document.body)) {
        // the magnifier and the other small buttons keep their own Enter
        if (!complete || (inCard && el?.matches('button:not(.question-option)'))) return
        e.preventDefault()
        send()
        return
      }
      const i = Math.max(0, questions.findIndex((_, k) => !answerOf(k)))
      if (e.key.toLowerCase() === 'v') {
        const tile = el?.closest<HTMLElement>('[data-option]') ?? rootRef.current?.querySelector<HTMLElement>('[data-option]:hover')
        const [q, k] = tile ? tile.dataset.option!.split(':').map(Number) : [i, Math.max(0, questions[i].options.findIndex((o) => picked[i].includes(o.label)))]
        const first = seen(questions[q].options[k]) ? k : questions[q].options.findIndex(seen)
        if (first < 0) return
        e.preventDefault()
        return setLarge({ q, k: first })
      }
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1) return
      const opt = questions[i]?.options[n - 1]
      if (opt) {
        e.preventDefault()
        choose(i, opt.label)
      } else if (n === (questions[i]?.options.length || 0) + 1) {
        e.preventDefault()
        rootRef.current?.querySelectorAll<HTMLInputElement>('.question-own input')[i]?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const fold = folded ? tr("Deschide întrebarea") : tr("Pliază întrebarea, ca să vezi conversația")
  return (
    <div ref={rootRef} className="permission question" data-state={leaving ? 'closed' : 'open'} data-folded={folded || undefined} role="dialog" aria-label={tr("Întrebare")}>
      <button type="button" className="question-head" aria-expanded={!folded} title={fold} onClick={() => setFolded(!folded)}>
        <span className="question-kicker">{tr("Întrebare")}</span>
        {folded && <span className="question-short">{questions[0]?.question.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '').trim()}</span>}
        {folded ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
      </button>
      {!folded && (
        <>
          <div className="question-scroll">
            {questions.map((q, i) => (
              <QuestionBlock key={q.question} q={q} at={i} picked={picked[i]} typed={typed[i]} onPick={(label) => choose(i, label)} onSend={only ? (label) => finish({ [q.question]: label }) : undefined} onLarge={(k) => setLarge({ q: i, k })} onType={(t) => type(i, t)} />
            ))}
          </div>
          <div className="row question-actions">
            <button className="btn ghost" title={tr("Modelul alege singur și merge mai departe")} onClick={() => finish(undefined)}>
              {tr("Decide tu")}
            </button>
            <div className="spacer" />
            <button className="btn primary" disabled={!complete} title={tr("Trimite răspunsul (Enter)")} onClick={send}>
              {tr("Trimite")}
            </button>
          </div>
        </>
      )}
      {questions.map((q, i) => q.options.some(seen) && <Large key={q.question} q={q} at={large?.q === i ? large.k : undefined} picked={picked[i]} onAt={(k) => setLarge({ q: i, k })} onChoose={(label) => choose(i, label)} onClose={() => setLarge(undefined)} />)}
    </div>
  )
}

interface BlockProps {
  q: AskQuestion
  at: number
  picked: string[]
  typed: string
  onPick: (label: string) => void
  /** a double click: chosen and sent */
  onSend?: (label: string) => void
  onLarge: (k: number) => void
  onType: (text: string) => void
}

function QuestionBlock({ q, at, picked, typed, onPick, onSend, onLarge, onType }: BlockProps) {
  // what is read beside the list: the option under the pointer or with the focus, else the chosen one, else the first
  const [over, setOver] = useState<number>()
  const pics = q.options.some((o) => o.image)
  const texts = q.options.some((o) => o.preview)
  const chosen = q.options.findIndex((o) => picked.includes(o.label))
  const near = over !== undefined && q.options[over].preview ? over : chosen >= 0 && q.options[chosen].preview ? chosen : q.options.findIndex((o) => o.preview)
  return (
    <div className="question-block" role="group" aria-label={q.question}>
      <div className="question-text">
        {q.header && <span className="tag volt">{q.header}</span>}
        {hasImage(q.question) ? <Markdown text={q.question} /> : <span>{q.question}</span>}
      </div>
      <div className="question-hint">{q.multiSelect ? tr("Alege unul sau mai multe răspunsuri") : tr("Alege un răspuns")}</div>
      <div className="question-choice" data-texts={texts || undefined} data-pics={pics || undefined}>
        <div className="question-options" role={q.multiSelect ? 'group' : 'radiogroup'} onMouseLeave={() => setOver(undefined)}>
          {q.options.map((o, k) => {
            const on = picked.includes(o.label)
            return (
              <div key={o.label} className="question-tile" data-option={`${at}:${k}`} data-pic={pics || undefined} onMouseEnter={() => setOver(k)} onFocus={() => setOver(k)}>
                <button type="button" className="question-option" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={on} data-on={on || undefined} data-multi={q.multiSelect || undefined} title={onSend ? tr("Clic alege, dublu clic alege și trimite") : undefined} onClick={(e) => (onSend && e.detail > 1 ? undefined : onPick(o.label))} onDoubleClick={onSend && (() => onSend(o.label))}>
                  {pics && (o.image ? <Thumb option={o} /> : <span className="question-thumb none" />)}
                  <span className="question-line">
                    <span className="question-mark" aria-hidden />
                    <span className="question-body">
                      <span className="question-label">{o.label}</span>
                      {o.description && <span className="question-desc">{o.description}</span>}
                    </span>
                    <kbd>{k + 1}</kbd>
                  </span>
                </button>
                {seen(o) && (
                  <button type="button" className="question-zoom" title={tr("Vezi în mare, fără să alegi (V)")} aria-label={`${tr("Vezi în mare, fără să alegi (V)")}: ${o.label}`} onClick={() => onLarge(k)}>
                    <ZoomIn size={16} strokeWidth={1.8} />
                  </button>
                )}
                {o.image && <ThumbAsk src={o.image} />}
                {o.preview && (
                  <div className="question-under">
                    <Preview text={o.preview} />
                  </div>
                )}
              </div>
            )
          })}
          <label className="question-option question-own" data-on={typed.trim() ? true : undefined} data-multi={q.multiSelect || undefined}>
            <span className="question-mark" aria-hidden />
            <input value={typed} maxLength={2000} placeholder={tr("Scrie alt răspuns...")} onChange={(e) => onType(e.target.value)} />
            <kbd>{q.options.length + 1}</kbd>
          </label>
        </div>
        {texts && near >= 0 && (
          <div className="question-side" aria-live="polite">
            <div className="question-side-of">{q.options[near].label}</div>
            <Preview text={q.options[near].preview!} />
          </div>
        )}
      </div>
    </div>
  )
}
