// Naming a conversation after what was asked in it (jolty.ts autoTitle asks a cheap model): the prompt, and what counts as
// "nothing asked yet", when the conversation keeps its neutral name until a message with a request comes.

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const wordsOf = (s: string): string[] => plain(s).split(/[^\p{L}]+/u).filter(Boolean)

/** a word that opens a greeting */
const HELLO = new Set(
  wordsOf(
    'salut salutare buna neata hei hey hi hello yo heya servus noroc hallo moin guten bonjour bonsoir coucou hola buenas buenos ciao buongiorno buonasera salve ola oi bom boa halo hai selamat namaste नमस्ते नमस्कार こんにちは こんばんは おはよう おはようございます 안녕 안녕하세요 مرحبا مرحبًا أهلا السلام'
  )
)
/** what may stand around it: "good morning", "ce mai faci", a name of the assistant */
const AROUND = new Set(
  wordsOf(
    'ziua dimineata seara noaptea ce mai faci esti bine tuturor good morning afternoon evening there how are you doing tag morgen abend wie gehts geht es dir ca va dias tardes noches que tal como estas come stai va dia tarde noite tudo bem pagi siang sore malam apa kabar عليكم claude codex gemini jolty hermes chatgpt gpt'
  )
)

/** Only a greeting ("Salut", "Hi there!"): nothing to name the conversation after. Longer small talk is left to the model (NO_TOPIC). */
export function isGreeting(text: string): boolean {
  const words = wordsOf(text.slice(0, 200))
  return words.length > 0 && words.length <= 6 && (HELLO.has(words[0]) || (words[0] === 'good' && words.length > 1)) && words.every((w) => HELLO.has(w) || AROUND.has(w))
}

/** the model's answer when the message has no request yet */
const NO_TOPIC = 'NONE'

/** The message speaks of the project as such ("review this project", "ce face repo-ul"): only then is its name of any use. */
const PROJECT = /proiect|project|proyect|projekt|projet|progett|projeto|proyek|\brepo|codebase|プロジェクト|프로젝트|مشروع|المشروع|प्रोजेक्ट|परियोजना/iu

/** Starts with the words HELPER_PROMPT (jolty.ts) knows Jolty's own calls by. The folder's name is left out unless the message
 *  speaks of the project: a small model given a name puts it in every title. */
export function titlePrompt(text: string, folder: string): string {
  const project = PROJECT.test(text)
    ? `Mention the project only when the request is about the project as a whole (an overview, an audit, setting it up); its folder is called "${folder}". When the request is about something in the project, name that thing and leave the project out.`
    : 'Do not mention a project, folder or website the message does not name.'
  return `Name this conversation so the user can find it later in a list. Reply with the title only: 3 to 7 words, in the language of the message, no quotes, no final punctuation. Name what is asked for: the concrete task, feature, bug or topic. ${project} If the message is only a greeting or small talk, with no request or topic yet, reply with exactly ${NO_TOPIC}.

First message:
${text.slice(0, 1500)}`
}

/** The title in the model's answer; '' when it gave none, undefined when it says there is nothing to name yet. */
export function readTitle(out: string): string | undefined {
  const title = (out.split('\n').find((l) => l.trim()) || '').replace(/^[\s"'„“`*#-]+|[\s"'”“`*.]+$/g, '').slice(0, 60)
  return title === NO_TOPIC ? undefined : title
}
