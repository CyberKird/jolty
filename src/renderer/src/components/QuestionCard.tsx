// A question with choices from the agent (AskUserQuestion, ask_user). What the user has to see to choose is in the card: an option with a
// picture is a tile with it, one with something to read shows it beside or under the list. One click chooses; the magnifier (or V) opens an
// option large without choosing it, where the others are a step away. The card never covers the conversation: it scrolls inside, and folds
// to one line.
import { ChevronDown, ChevronUp, Clock, Columns2, ImageOff, Minus, Moon, Plus, Sun, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import { explainWish, isRecommended, othersWish, plainLabel, withNote } from '@shared/ask'
import type { AskOption, AskQuestion, PermissionRequest } from '@shared/types'
import { exitMs } from '../usePresence'
import { ImageViewer } from './ImageViewer'
import { OptionStage } from './OptionStage'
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

/** One option large, the others a step to the left and right; or some of them side by side. */
function Large({ q, at, picked, onAt, onChoose, onClose }: { q: AskQuestion; at: number | undefined; picked: string[]; onAt: (k: number) => void; onChoose: (label: string) => void; onClose: () => void }) {
  // what was shown stays while it fades out
  const last = useRef(0)
  if (at !== undefined) last.current = at
  const k = last.current
  const list = q.options.map((x, i) => (seen(x) ? i : -1)).filter((i) => i >= 0)
  /** the options side by side, in their order; undefined: one at a time */
  const [side, setSide] = useState<number[]>()
  const [real, setReal] = useState(false)
  const [light, setLight] = useState(false)
  const next = (from: number, by: number): number => list[(list.indexOf(from) + by + list.length) % list.length]
  const shown = side ?? [k]
  const choose = (n: number): void => {
    if (!picked.includes(q.options[n].label)) onChoose(q.options[n].label)
    onClose()
  }
  const toggle = (n: number): void => {
    if (!side) return onAt(n)
    const now = side.includes(n) ? side.filter((x) => x !== n) : [...side, n].sort((a, b) => a - b)
    if (now.length) setSide(now)
  }
  const compare = (): void => (side ? (onAt(side[0]), setSide(undefined)) : setSide([k, next(k, 1)].sort((a, b) => a - b)))
  useEffect(() => {
    if (at === undefined) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // a button with the focus is pressed by its own Enter
      const own = (document.activeElement as HTMLElement | null)?.closest('.lightbox button')
      const key = e.key.toLowerCase()
      const n = Number(e.key)
      const act =
        e.key === 'ArrowLeft' && !side ? () => onAt(next(k, -1))
        : e.key === 'ArrowRight' && !side ? () => onAt(next(k, 1))
        : e.key === 'Enter' && !own && !side ? () => choose(k)
        : key === 'c' && list.length > 1 ? compare
        : key === 'r' ? () => setReal(!real)
        : key === 'b' ? () => setLight(!light)
        : key === 'v' ? onClose
        : n >= 1 && list.includes(n - 1) ? () => toggle(n - 1)
        : undefined
      if (!act) return
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  const pics = shown.some((n) => q.options[n].image)
  return (
    <ImageViewer
      open={at !== undefined}
      src=""
      name={shown.map((n) => plainLabel(q.options[n].label)).join(' · ')}
      onClose={onClose}
      body={
        <OptionStage
          options={shown.map((n) => q.options[n])}
          real={real}
          light={light}
          read={(o) => <Preview text={o.preview || o.description || o.label} />}
          caption={side && ((o) => (
            <>
              <span className="ellipsis">{plainLabel(o.label)}</span>
              <button type="button" className="lightbox-btn question-choose" title={tr("Alege varianta asta")} onClick={() => choose(q.options.indexOf(o))}>{tr("Alege")}</button>
            </>
          ))}
        />
      }
      extra={pics ? (
        <>
          <button type="button" className="lightbox-btn" aria-pressed={real} title={tr("Mărimea reală, un pixel al imaginii pe un pixel al ecranului (R)")} onClick={() => setReal(!real)}>100%</button>
          <button type="button" className="lightbox-btn" aria-pressed={light} aria-label={tr("Fundal deschis sau închis (B)")} title={tr("Fundal deschis sau închis (B)")} onClick={() => setLight(!light)}>
            {light ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </>
      ) : undefined}
      foot={
        <>
          {list.length > 1 && (
            <div className="stage-chips" role="group" aria-label={q.question}>
              {list.map((n) => (
                <button key={n} type="button" className="lightbox-btn" aria-pressed={shown.includes(n)} title={`${q.options[n].label} (${n + 1})`} onClick={() => toggle(n)}>{n + 1}</button>
              ))}
              <button type="button" className="lightbox-btn" aria-pressed={Boolean(side)} title={tr("Pune variantele una lângă alta; cifrele le adaugă și le scot (C)")} onClick={compare}>
                <Columns2 size={16} /> <span>{tr("Compară")}</span>
              </button>
            </div>
          )}
          {!side && <button type="button" className="lightbox-btn question-choose" title={`${q.options[k].label} (Enter)`} onClick={() => choose(k)}>{tr("Alege varianta asta")}</button>}
        </>
      }
    />
  )
}

export function QuestionCard({ req, onAnswer, ownKeys, again }: { req: PermissionRequest; /** a question answered before: only another choice, or none */ again?: boolean; /** the number keys and Enter work only with the focus in this card (several cards on one page) */ ownKeys?: boolean; onAnswer: (answers: Record<string, string> | undefined) => void }) {
  const questions = req.questions || []
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []))
  const [typed, setTyped] = useState<string[]>(() => questions.map(() => ''))
  const [notes, setNotes] = useState<string[]>(() => questions.map(() => ''))
  /** the line that asks why none of these will do is open */
  const [others, setOthers] = useState<string>()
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
    if (complete) finish(Object.fromEntries(questions.map((q, i) => [q.question, picked[i].length ? withNote(answerOf(i), notes[i]) : answerOf(i)])))
  }
  /** Not a choice: the questions still open (or all of them) go back with a wish, the others with their answer. */
  const wish = (text: string): void => {
    const open = questions.filter((_, i) => !answerOf(i))
    finish(Object.fromEntries(questions.map((q, i) => [q.question, open.length && !open.includes(q) ? withNote(answerOf(i), notes[i]) : text])))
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
        if (!complete || (inCard && el?.matches('button:not(.question-option), .question-why *'))) return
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
              <QuestionBlock key={q.question} q={q} at={i} picked={picked[i]} typed={typed[i]} onPick={(label) => choose(i, label)} onSend={only ? (label) => finish({ [q.question]: label }) : undefined} onLarge={(k) => setLarge({ q: i, k })} onType={(t) => type(i, t)} note={notes[i]} onNote={(t) => setNotes((all) => all.map((x, k) => (k === i ? t : x)))} />
            ))}
          </div>
          {others !== undefined && (
            <form
              className="question-why"
              onSubmit={(e) => {
                e.preventDefault()
                wish(othersWish(others))
              }}
            >
              <input className="input" autoFocus maxLength={1000} value={others} placeholder={tr("Ce nu merge la ele? (opțional)")} aria-label={tr("Ce nu merge la ele? (opțional)")} onChange={(e) => setOthers(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setOthers(undefined))} />
              <button type="submit" className="btn" title={tr("Modelul face alte variante și întreabă din nou")}>{tr("Cere altele")}</button>
            </form>
          )}
          <div className="row question-actions">
            <button className="btn ghost" title={again ? tr("Renunță") : tr("Modelul alege singur și merge mai departe")} onClick={() => finish(undefined)}>
              {again ? tr("Renunță") : tr("Decide tu")}
            </button>
            {!again && <>
            <button className="btn ghost" title={tr("Modelul explică variantele mai simplu, apoi întreabă din nou")} onClick={() => wish(explainWish())}>
              {tr("Explică")}
            </button>
            <button className="btn ghost" aria-expanded={others !== undefined} title={tr("Niciuna nu e bună: modelul face alte variante și întreabă din nou")} onClick={() => setOthers(others === undefined ? '' : undefined)}>
              {tr("Alte variante")}
            </button>
            </>}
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

/** What speaks for and against it, and what it costs: a few words each, nothing when the model gave none. */
function Facts({ option: o }: { option: AskOption }) {
  if (!o.pros && !o.cons && !o.cost && !o.why) return null
  return (
    <span className="question-facts">
      {o.why && <span className="question-because">{o.why}</span>}
      {o.pros?.map((x) => <span key={`+${x}`} className="pro"><Plus size={12} strokeWidth={2.4} aria-label={tr("Pentru")} />{x}</span>)}
      {o.cons?.map((x) => <span key={`-${x}`} className="con"><Minus size={12} strokeWidth={2.4} aria-label={tr("Împotrivă")} />{x}</span>)}
      {o.cost && <span className="cost"><Clock size={12} strokeWidth={2} aria-label={tr("Cost")} />{o.cost}</span>}
    </span>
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
  note: string
  onNote: (text: string) => void
}

function QuestionBlock({ q, at, picked, typed, onPick, onSend, onLarge, onType, note, onNote }: BlockProps) {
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
                      <span className="question-label">
                        {plainLabel(o.label)}{' '}
                        {(o.why || isRecommended(o.label)) && <span className="question-rec">{tr("Recomandat")}</span>}
                      </span>
                      {o.description && <span className="question-desc">{o.description}</span>}
                      <Facts option={o} />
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
            <div className="question-side-of">{plainLabel(q.options[near].label)}</div>
            <Preview text={q.options[near].preview!} />
          </div>
        )}
      </div>
      {picked.length > 0 && (
        <input className="input question-note" maxLength={1000} value={note} placeholder={tr("Adaugă ceva la alegere, de exemplu „dar mai mic” (opțional)")} aria-label={tr("Adaugă ceva la alegere, de exemplu „dar mai mic” (opțional)")} onChange={(e) => onNote(e.target.value)} />
      )}
    </div>
  )
}
