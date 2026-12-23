// What another model gets when it is asked the question of an answer again ("Ask another model"): the question, a brief of what
// was said before it and the project files the first answer worked with. Everything here is read before anything is sent, so the
// window can show it; files that hold secrets, and keys inside a text, never leave. Texts for the models stay in English.
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { CouncilDraft, CouncilFile } from '@shared/council'
import { LETTERS } from '@shared/council'
import { getLang, LANG_ENGLISH_NAME } from '@shared/i18n'
import { splitQuote } from '@shared/quote'
import { splitRefs } from '@shared/msg-ref'
import { toolKind } from '@shared/steps'
import type { Attachment, ChatItem } from '@shared/types'
import { inputPaths, isSecretPath } from './engines/secret-files'
import { digest, roughTokens } from './handoff'

const MAX_FILES = 10
/** bytes of one file and of all of them: a second opinion should cost little */
const FILE_BYTES = 40 * 1024
const FILES_BYTES = 120 * 1024
/** an answer longer than this goes into the comparison, or to the chat's own model after a move, by its start and end */
const ANSWER_CHARS = 16000

/** more names that hold logins, on top of the list every chat asks about */
const MORE_SECRETS = /(^|[\\/])(\.npmrc|\.netrc|_netrc|\.pgpass|\.htpasswd|credentials(\.\w+)?|service[-_]?account[^\\/]*\.json|[^\\/]*\.(pfx|p12|jks|keystore|kdbx|ppk))$|[\\/](\.aws|\.kube|\.gnupg|\.git|\.docker)[\\/]/i
const secretName = (p: string): boolean => isSecretPath(p) || MORE_SECRETS.test(p)

/** keys that can be told by their shape, and values given to a name that says it is a secret */
const KEYS = /\b(?:sk-ant-[\w-]{16,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})/g
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const NAMED = /\b((?:[\w-]*[_-])?(?:password|passwd|pwd|parola|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*)(["'`]?)([^\s"'`,;]{4,})\2/gi
/** what stands in a text where a key or a password was */
const GONE = '[secret removed]'
/** a value that is code, not a secret: process.env.X, getToken(), <placeholder>, ${X} */
const CODE = /^(?:[A-Za-z_$][\w$]*[.([<]|[<${*[])/

/**
 * The text without the keys and passwords in it, and how many were taken out. In a source file (`code`) a bare word after "token:" is a
 * type or a variable; in a message it may well be the password, so there it goes.
 */
export function redact(text: string, code = false): { text: string; hidden: number } {
  let hidden = 0
  const gone = (): string => {
    hidden++
    return GONE
  }
  const out = text
    .replace(PRIVATE_KEY, gone)
    .replace(KEYS, gone)
    .replace(NAMED, (whole, head: string, q: string, value: string) => (value.startsWith('[secret') || (!q && (CODE.test(value) || (code && /^[A-Za-z_$][\w$]*$/.test(value) && !/\d/.test(value)))) || (code && value.length < 8) ? whole : `${head}${q}${gone()}${q}`))
  return { text: out, hidden }
}

export interface CouncilContext {
  draft: Omit<CouncilDraft, 'picks' | 'told'>
  images: Attachment[]
  /** the message for the other model and the files that did not fit in it; `blind`: it was not given the pictures; `room`: characters it can take */
  prompt(without: readonly string[], blind: boolean, room?: number): { text: string; left: string[] }
}

/** The messages of the user this answer replies to: the last one before it, with those written right before that one. */
export function questionOf(items: readonly ChatItem[], at: number): { first: number; asked: Extract<ChatItem, { kind: 'user' }>[] } {
  const asked: Extract<ChatItem, { kind: 'user' }>[] = []
  let first = at
  for (let i = at - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user' && !it.auto) {
      asked.unshift(it)
      first = i
    } else if (asked.length && it.kind === 'assistant') break
  }
  return { first, asked }
}

/** What the message says, with the quote and the mentions it carries as plain text. */
function plainAsk(text: string): string {
  const { refs, body: rest } = splitRefs(text)
  const { quote, body } = splitQuote(rest)
  return [...refs.map((r) => `(about the earlier message of ${r.who === 'user' ? 'the user' : 'the assistant'}: "${r.excerpt}")`), quote ? `(about this passage: "${quote}")` : '', body].filter(Boolean).join('\n').trim() || text.trim()
}

/** The project files of the turn that gave the answer, the ones it read or changed. */
function filesOf(turn: readonly ChatItem[], cwd: string): { files: (CouncilFile & { text: string })[]; skipped: CouncilDraft['skipped'] } {
  const seen = new Map<string, boolean>()
  for (const it of turn) {
    if (it.kind !== 'tool' || it.status === 'error') continue
    const kind = toolKind(it.name)
    const diffs = (it.diffs ?? []).map((d) => d.path)
    const changed = kind === 'edit' || kind === 'write' || diffs.length > 0
    if (!changed && kind !== 'read') continue
    for (const p of [...inputPaths(it.input), ...diffs]) {
      const abs = path.resolve(cwd, p)
      seen.set(abs, changed || (seen.get(abs) ?? false))
    }
  }
  const files: (CouncilFile & { text: string })[] = []
  const skipped: CouncilDraft['skipped'] = []
  let root: string
  try {
    root = fs.realpathSync(cwd)
  } catch {
    return { files, skipped }
  }
  let total = 0
  for (const [abs, changed] of seen) {
    const name = path.basename(abs)
    if (secretName(abs)) {
      skipped.push({ name, why: 'secret' })
      continue
    }
    let real: string
    let size: number
    try {
      real = fs.realpathSync(abs)
      const st = fs.statSync(real)
      if (!st.isFile()) continue
      size = st.size
    } catch {
      // gone since: nothing to send, nothing to say
      continue
    }
    const rel = path.relative(root, real)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      skipped.push({ name, why: 'outside' })
      continue
    }
    // a link may point at something its name does not say
    if (secretName(real)) {
      skipped.push({ name, why: 'secret' })
      continue
    }
    const shown = rel.replace(/\\/g, '/')
    if (files.length >= MAX_FILES || size > FILE_BYTES || total + size > FILES_BYTES) {
      skipped.push({ name: shown, why: 'big' })
      continue
    }
    const bytes = fs.readFileSync(real)
    if (bytes.includes(0)) {
      skipped.push({ name: shown, why: 'other' })
      continue
    }
    const text = bytes.toString('utf8')
    // a file with a key in it holds secrets, whatever its name
    if (redact(text, true).hidden) {
      skipped.push({ name: shown, why: 'secret' })
      continue
    }
    total += size
    files.push({ name: shown, tokens: roughTokens(text), changed, text })
  }
  return { files, skipped }
}

/** The question of the answer at `at`, whole, without the keys in it. */
export const questionText = (items: readonly ChatItem[], at: number): { text: string; hidden: number } => redact(questionOf(items, at).asked.map((a) => plainAsk(a.text)).join('\n\n'))

/** Everything the other models would get for the answer `itemId`; undefined when there is no question before it. */
export function councilContext(items: readonly ChatItem[], itemId: string, cwd: string): CouncilContext | undefined {
  const at = items.findIndex((i) => i.id === itemId && i.kind === 'assistant')
  if (at < 0) return undefined
  const { first, asked } = questionOf(items, at)
  if (!asked.length) return undefined
  const q = questionText(items, at)
  const before = digest(items.slice(0, first), { budget: 9000, perRequest: 3000, perAnswer: 1500 })
  const start = redact(before.first ?? '')
  const talk = redact(before.recent)
  const { files, skipped } = filesOf(items.slice(first, at), cwd)
  const images = asked.flatMap((a) => a.images ?? []).flatMap((img): Attachment[] => {
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(img.dataUrl)
    return m ? [{ id: randomUUID(), name: img.name, mime: m[1], data: m[2] }] : []
  })
  const attached = asked.flatMap((a) => a.files ?? []).map((f) => f.name)

  const write = (send: typeof files, left: string[], blind: boolean): string => {
    const missing = [
      ...(attached.length ? [`The user attached files you cannot see: ${attached.join(', ')}.`] : []),
      ...(left.length ? [`These project files were too long to include: ${left.join(', ')}.`] : []),
      ...(blind && images.length ? [`The user attached ${images.length} picture(s) you cannot see.`] : [])
    ]
    return [
      'A user asked the question below in a conversation with another AI model. Give your own answer to it: the user will read the two side by side.',
      'You have no tools here: you cannot open files, run commands, browse or change anything, so never say that you did. Answer from what is below. If the question asks for a change, say exactly what you would change and show the code.',
      'If something you need is missing, say so in one sentence instead of guessing.',
      '',
      ...(start.text ? ['The first request of the conversation:', '<request>', start.text, '</request>', ''] : []),
      ...(talk.text ? [`What was said before the question${before.dropped ? ` (${before.dropped} older messages left out)` : ''}:`, '<conversation>', talk.text, '</conversation>', ''] : []),
      ...(send.length
        ? [
            'Project files that matter here:',
            ...send.map((f) => `<file name=${JSON.stringify(f.name)}${f.changed ? ' note="as it is now, already changed by the other model while it answered"' : ''}>\n${f.text}\n</file>`),
            ''
          ]
        : []),
      ...(missing.length ? [...missing, ''] : []),
      '<question>',
      q.text,
      '</question>',
      '',
      'Answer in the language the question is written in. Do not use em dashes or en dashes as punctuation.'
    ].join('\n')
  }
  const prompt = (without: readonly string[], blind: boolean, room = Infinity): { text: string; left: string[] } => {
    const send = files.filter((f) => !without.includes(f.name))
    const left: string[] = []
    let text = write(send, left, blind)
    // the longest goes first, so that most of them stay
    while (text.length > room && send.length) {
      const long = send.reduce((a, b) => (b.text.length > a.text.length ? b : a))
      send.splice(send.indexOf(long), 1)
      left.push(long.name)
      text = write(send, left, blind)
    }
    return { text, left }
  }

  // for the user's eyes: what was taken out of their own words
  const shown = q.text.replaceAll(GONE, '•••')
  return {
    draft: {
      question: shown.length > 280 ? `${shown.slice(0, 280)}…` : shown,
      messages: items.slice(0, first).filter((i) => (i.kind === 'user' && !i.auto) || (i.kind === 'assistant' && i.text.trim())).length - before.dropped,
      tokens: roughTokens(prompt(files.map((f) => f.name), false).text),
      files: files.map(({ text: _text, ...f }) => f),
      skipped,
      images: images.length,
      attached,
      hidden: q.hidden + start.hidden + talk.hidden
    },
    images,
    prompt
  }
}

export const clip = (s: string, n = ANSWER_CHARS): string => (s.length > n ? `${s.slice(0, Math.floor(n * 0.7))}\n[... ${s.length - n} characters left out ...]\n${s.slice(-Math.floor(n * 0.3))}` : s)

/** The comparison: the question and the answers under letters, so the names do not weigh in. `mine`: the letter of the model that is asked; `room`: characters it can take. */
export function comparePrompt(question: string, answers: string[], mine: number, room = Infinity): string {
  const each = Math.min(ANSWER_CHARS, Math.floor((room - 6000) / answers.length))
  return [
    `Below are a question and ${answers.length} answers to it by different AI models. Tell the user where the answers disagree. Answer ${LETTERS[mine]} is your own: treat it like the others.`,
    '',
    'First line, one word: SAME (they agree on everything that matters), PARTLY (the same direction, with differences that matter) or DIFFERENT (they contradict each other or recommend different things).',
    'Then at most 3 lines, each starting with "- ": one point they disagree on, with what each one says, naming the answers as [A], [B], [C]. Only differences that would change what the user does or believes, no style, no length.',
    'For SAME write one line instead: what they agree on.',
    'Be honest: if you cannot tell who is right, say that it needs checking. Do not rank the answers and do not praise any.',
    `Except for the first word, write in ${LANG_ENGLISH_NAME[getLang()]}. At most 90 words. Do not use em dashes or en dashes as punctuation.`,
    '',
    '<question>',
    clip(question, 4000),
    '</question>',
    ...answers.flatMap((a, i) => ['', `<answer name="${LETTERS[i]}">`, clip(redact(a).text, each), '</answer>'])
  ].join('\n')
}

/** What the chat's own model is told with the user's next message when the user chose another answer, or went back to its own. */
export function pickNote(question: string, picked: { who: string; text: string } | undefined, brief = false): string {
  const about = `"${question.replace(/\s+/g, ' ').trim().slice(0, 200)}"`
  if (!picked) return `[Note from the app: the user goes back to your own answer to ${about}. Leave the other model's answer aside.]`
  return [
    `[Note from the app: the user also asked another model (${picked.who}) about ${about} and chose to go on from its answer instead of yours. Take it as the answer this conversation continues from. That model had no tools: nothing in it has been done or checked yet, and it may have missed things you know. If it is wrong or clashes with work already done, say so briefly.]`,
    '<chosen_answer>',
    clip(picked.text, brief ? 6000 : 20000),
    '</chosen_answer>'
  ].join('\n')
}
