// What a question card sends back besides a choice. An answer is text the model reads, for every engine the same: the option, a note of the
// user on it, or a wish about the question itself. The phrases are for the model, so they are English and never shown as they are.
import type { AskOption, AskQuestion } from './types'

const NOTE = '\nNote from the user about this choice: '
const EXPLAIN = '(No choice yet.) The user asks you to explain the options more simply first: what each one means for them, in plain words, with an example where it helps. Then ask this question again with the same tool, with its options and pictures.'
const OTHERS = '(None of these.) The user wants other options. Make a new round that is clearly different from these and ask again with the same tool, with pictures or previews if these had them.'
const WHY = ' What they said about these: '

export const withNote = (answer: string, note: string): string => (note.trim() ? `${answer}${NOTE}${note.trim()}` : answer)
export const explainWish = (): string => EXPLAIN
export const othersWish = (reason: string): string => (reason.trim() ? `${OTHERS}${WHY}${reason.trim()}` : OTHERS)
/** The user did not choose: the question comes back, so nothing is kept of this round. */
export const isWish = (answer: string): boolean => answer.startsWith(EXPLAIN) || answer.startsWith(OTHERS)

/** An answer taken apart for the card that stays in the chat. */
export function readAnswer(q: AskQuestion, answer: string): { picked: AskOption[]; own: string; note: string } {
  const at = answer.indexOf(NOTE)
  let head = at < 0 ? answer : answer.slice(0, at)
  const picked: AskOption[] = []
  // longest first: a label may be the beginning of another
  for (const o of [...q.options].sort((a, b) => b.label.length - a.label.length)) {
    const parts = `, ${head}, `
    if (!parts.includes(`, ${o.label}, `)) continue
    picked.push(o)
    head = parts.replace(`, ${o.label}, `, ', ').replace(/^, |, $/g, '').replace(/^,\s*|,\s*$/g, '')
  }
  return { picked: q.options.filter((o) => picked.includes(o)), own: head.trim(), note: at < 0 ? '' : answer.slice(at + NOTE.length) }
}

/** "(recommended)" at the end of a label is for the eye: the card shows it as a tag, the answer keeps the label as the model wrote it. */
const REC = /\s*[([](recommended|recomandat[ăa]?|empfohlen|recomendad[oa]|recommandée?|consigliat[oa])[)\]]\s*$/i
export const isRecommended = (label: string): boolean => REC.test(label)
export const plainLabel = (label: string): string => label.replace(REC, '') || label
