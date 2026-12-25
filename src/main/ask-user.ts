// Questions with choices for the user, shown as a card in the chat: Claude Code's own AskUserQuestion tool,
// and ask_user on the Jolty MCP server for the engines that have no such tool (Codex, OpenCode, Gemini).
import type { AskOption, AskQuestion } from '@shared/types'
import { embeddable } from '@shared/chat-image'

export const ASK_USER_TOOL = 'ask_user'

const MAX_QUESTIONS = 4
const MAX_OPTIONS = 6

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '')

/** The first Markdown image in a text, and the text without it. The address may stand in <> (a path with spaces or brackets). */
function liftImage(text: string): { image?: string; rest: string } {
  const m = /!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\n]+?))(?:\s+"[^"\n]*")?\s*\)/.exec(text)
  const image = (m?.[1] ?? m?.[2])?.trim()
  return m && image && embeddable(image) ? { image, rest: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim() } : { rest: text }
}

/** Up to four short points; one text with several is cut where they part. */
const points = (v: unknown): string[] | undefined => {
  const list = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|;/) : []).map((x) => clip(x, 90).replace(/^[-+*•]\s*/, '')).filter(Boolean).slice(0, 4)
  return list.length ? list : undefined
}

/** An option with its picture in one place, wherever the model put it: its own field, the preview or the description. */
function option(o: unknown): AskOption {
  if (typeof o === 'string') return { label: clip(o, 120) }
  const raw = (o ?? {}) as Record<string, unknown>
  const own = clip(raw.image, 2000)
  const given = embeddable(own) ? own : liftImage(own).image
  const preview = given ? { rest: clip(raw.preview, 8000) } : liftImage(clip(raw.preview, 8000))
  const about = given || preview.image ? { rest: clip(raw.description, 1200) } : liftImage(clip(raw.description, 1200))
  const image = given ?? preview.image ?? about.image
  const [pros, cons, cost, why] = [points(raw.pros), points(raw.cons), clip(raw.cost, 90), clip(raw.why, 240)]
  return { label: clip(raw.label, 120), description: about.rest || undefined, ...(preview.rest && { preview: preview.rest }), ...(image && { image }), ...(pros && { pros }), ...(cons && { cons }), ...(cost && { cost }), ...(why && { why }) }
}

/** The questions of a tool call, cleaned up; undefined when there is nothing a card can show. */
export function parseQuestions(input: unknown): AskQuestion[] | undefined {
  const raw = (input as { questions?: unknown })?.questions
  if (!Array.isArray(raw)) return undefined
  const out: AskQuestion[] = []
  for (const q of raw.slice(0, 20)) {
    const question = clip((q as { question?: unknown })?.question, 3000)
    const opts = (q as { options?: unknown })?.options
    if (!question || !Array.isArray(opts)) continue
    const options = opts
      .slice(0, MAX_OPTIONS)
      .map(option)
      .filter((o) => o.label)
    if (options.length < 2) continue
    out.push({ question, header: clip((q as { header?: unknown }).header, 24) || undefined, options, multiSelect: (q as { multiSelect?: unknown }).multiSelect === true })
  }
  // the answers are keyed by the question text, so two equal questions would share one answer
  const seen = new Set<string>()
  const unique = out.filter((q) => !seen.has(q.question) && seen.add(q.question)).slice(0, MAX_QUESTIONS)
  return unique.length ? unique : undefined
}

/** Answers from the renderer: only the questions that were asked, as text. */
export function cleanAnswers(questions: AskQuestion[], answers: unknown): Record<string, string> | undefined {
  if (!answers || typeof answers !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const q of questions) {
    const a = clip((answers as Record<string, unknown>)[q.question], 4000)
    if (a) out[q.question] = a
  }
  return Object.keys(out).length ? out : undefined
}

/** The tool result when the user closes the card without answering. */
export const DISMISSED =
  'The user dismissed the question without answering. Do not ask the same thing again: go on with your best judgment and say in one line what you chose, or stop if the task cannot go on without the answer.'

/** What ask_user hands back to the model. */
export function formatAnswers(questions: AskQuestion[], answers: Record<string, string> | undefined): string {
  if (!answers) return DISMISSED
  return questions.map((q) => `${q.question}\nAnswer: ${answers[q.question] || '(no answer)'}`).join('\n\n')
}

/** Sessions nobody is watching (a scheduled run, a job of a lead session) decide on their own. */
export const NOBODY_WATCHING =
  'Nobody is watching this session, so no one can answer. Decide yourself with your best judgment, say in one line what you chose and why, and go on.'

/** When to ask. `tool` is the name the engine knows the question tool by. */
export function askRule(tool: string): string {
  const where = tool === 'AskUserQuestion' ? "as a Markdown image (an absolute path or an https link) in the option's preview" : "in the option's image field (an absolute path or an https link)"
  return `Questions for the user: when you reach a real decision that changes the result (two or more reasonable approaches, a design or product choice, scope, a destructive or costly step) and the request, the project, the memory and earlier conversations do not settle it, ask with the ${tool} tool instead of guessing or writing the question as plain text: 1 to 4 questions, each with 2 to 4 short, distinct options and a one-line description of what each means; put the option you recommend first and add " (recommended)" to its label; the user can always type their own answer, so never add an "Other" option. Do not ask about what you can decide or check yourself, about steps the user already approved, or just to confirm you may continue: then keep working. Batch related questions into one call instead of asking one after another. The user chooses from the card alone, so whatever they have to look at to choose belongs in it: give every option its picture, ${where}, also when you already showed the pictures in the chat, and put a text, a layout sketch or a piece of code to compare in the option's preview.${tool === 'AskUserQuestion' ? '' : ' When the options have trade-offs, fill in pros, cons and cost in a few words each, and why on the one you recommend, instead of long descriptions.'} An answer may carry a note of the user on their choice: follow it. An answer may also ask you to explain the options or to make other ones: do that, then ask again with the same tool.`
}

export const ASK_USER_SCHEMA = {
  name: ASK_USER_TOOL,
  description:
    'Asks the user 1 to 4 multiple-choice questions in a card in the chat and waits for the answers. The user can also type their own answer. An option can carry a picture and a preview; give them whenever the choice is about something to look at, the user sees them on the card and can open them large. Use it when a real decision is open and nothing you can read settles it.',
  inputSchema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_QUESTIONS,
        items: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'the full question, ending with a question mark; it may hold Markdown images (absolute path or https link) that concern all the options' },
            header: { type: 'string', description: 'very short label shown as a tag (max 12 characters)' },
            options: {
              type: 'array',
              minItems: 2,
              maxItems: 4,
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: '1 to 5 words' },
                  description: { type: 'string', description: 'what choosing it means' },
                  image: { type: 'string', description: 'a picture of this option: the absolute path of a png, jpg, gif or webp file on this PC, or an https link. Required when the user has to see the options to choose, also if you already showed the pictures in the chat' },
                  preview: { type: 'string', description: 'what this option looks like, to read: Markdown, a text, a layout sketch or a piece of code' },
                  pros: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'what speaks for it, 2 to 5 words each; only when the options have real trade-offs' },
                  cons: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'what speaks against it, 2 to 5 words each' },
                  cost: { type: 'string', description: 'what it costs in money, time or effort, in a few words, when that differs between the options' },
                  why: { type: 'string', description: 'on the option you recommend: why, in one short sentence' }
                },
                required: ['label']
              }
            },
            multiSelect: { type: 'boolean', description: 'true when several options can be picked together' }
          },
          required: ['question', 'options']
        }
      }
    },
    required: ['questions']
  }
}
