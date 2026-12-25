// Which logo stands for a conversation: the maker of the model it uses; with no model known, the provider or the engine; '' when nobody
// has one that may be shipped (a neutral dot then). The drawings are in renderer/src/assets/ai-logos.ts.
import type { EngineKind, Profile } from './types'
import { companyOf } from './council'
import { prettyModelName } from './model-names'
import { isUncensored } from './uncensored'

/** by the model's own name, whoever serves it ("deepseek-v4", "DeepSeek-V4.1-heretic", "gemma3:12b"), or by who publishes it when the name
 *  says nothing ("ibm-granite/..."); the first that fits */
const MAKERS: [RegExp, string][] = [
  // the family alone ("opus"), or a name that begins with it: "qwen3.8-27b-fable" is a Qwen
  [/^(claude|anthropic|opus|sonnet|haiku|fable)([^a-z]|$)/, 'claude'],
  [/deepseek/, 'deepseek'],
  [/kimi|moonshot/, 'kimi'],
  [/(^|[^a-z])(glm|chatglm|zai|z-ai|zhipu)/, 'zai'],
  [/mimo|xiaomi/, 'xiaomi'],
  [/gemma|(^|[^a-z])lyria/, 'google'],
  [/gemini/, 'gemini'],
  [/nemotron/, 'nvidia'],
  [/hermes|nousresearch/, 'hermes'],
  [/qwen|qwq|tongyi/, 'qwen'],
  [/mistral|mixtral|codestral|devstral|magistral|ministral|pixtral|voxtral/, 'mistral'],
  [/grok|^x-ai$/, 'grok'],
  [/minimax/, 'minimax'],
  [/(^|[^a-z])hy(-mt)?\d|hunyuan|tencent/, 'hunyuan'],
  [/(^|[^a-z])(ling|ring|lingsante)-\d|inclusionai/, 'ling'],
  [/longcat|meituan/, 'longcat'],
  [/(^|[^a-z])muse-(ember|spark|wonder|glimmer)|llama|(^|[^a-z])l3\.\d-|^meta$/, 'meta'],
  [/claude/, 'claude'],
  [/(^|[^a-z])(gpt|o[1-9]|chatgpt|codex|openai)([^a-z]|$)/, 'openai'],
  [/sonar|perplexity/, 'perplexity'],
  [/(^|[^a-z])command-|cohere|(^|[^a-z])aya([^a-z]|$)|north-mini/, 'cohere'],
  [/(^|[^a-z])(phi|wizardlm)([^a-z]|$)|microsoft/, 'microsoft'],
  [/stepfun|(^|[^a-z])step-\d/, 'stepfun'],
  [/doubao|(^|[^a-z])seed-|bytedance/, 'doubao'],
  [/(^|[^a-z])yi-/, 'yi'],
  [/(^|[^a-z])nova-/, 'nova'],
  [/amazon|(^|[^a-z])ergo-/, 'aws'],
  [/(^|[^a-z])ernie|baidu/, 'baidu'],
  [/(^|[^a-z])laguna|poolside/, 'poolside'],
  [/^trinity|arcee/, 'arcee'],
  [/^beam([^a-z]|$)|^reflection(-ai)?$/, 'reflection'],
  [/^mercury|^inception$/, 'inception'],
  [/^lfm|^liquid$/, 'liquid'],
  [/^solar-|upstage/, 'upstage'],
  [/^reka|rekaai/, 'reka'],
  [/^(fugu|sakana)/, 'sakana'],
  [/^granite|^ibm/, 'ibm'],
  [/^kolibri|aleph-alpha/, 'alephalpha'],
  [/^aion/, 'aionlabs'],
  [/^perceptron/, 'perceptron'],
  [/^morph/, 'morph'],
  [/^relace/, 'relace'],
  [/^olmo|allenai/, 'ai2'],
  [/^jamba|^ai21/, 'ai21'],
  [/^exaone|^lg-?ai/, 'lg'],
  [/^falcon|^tiiuae$/, 'tii'],
  [/^venice/, 'venice'],
  [/^cogito|deepcogito/, 'deepcogito'],
  [/^kat-|kwaipilot/, 'kwaipilot'],
  [/^nvidia$/, 'nvidia'],
  [/^google$/, 'google']
]
const PROVIDERS: [RegExp, string][] = [
  [/deepseek/, 'deepseek'], [/openrouter/, 'openrouter'], [/moonshot|kimi/, 'moonshot'], [/z\.ai|bigmodel/, 'zai'], [/xiaomi/, 'xiaomi'], [/mistral/, 'mistral'],
  [/(^|\.)x\.ai/, 'grok'], [/minimax/, 'minimax'], [/openai/, 'openai'], [/anthropic/, 'claude'], [/googleapis/, 'google'], [/dashscope|aliyun/, 'qwen'], [/nvidia/, 'nvidia'],
  [/:1234(\/|$)/, 'lmstudio']
]
const ENGINES: Record<EngineKind, string> = { claude: 'claude', codex: 'codex', gemini: 'gemini', opencode: 'opencode', hermes: 'hermes' }

type Who = Pick<Profile, 'engine' | 'auth' | 'baseUrl' | 'local' | 'name' | 'models'>

/** The model a conversation runs on when it names none: the first of an account that lists its own. */
const modelOf = (p: Who | undefined, model: string | undefined): string | undefined => model || (p?.auth === 'endpoint' ? p.models?.[0] : undefined)

const madeBy = (name: string): string | undefined => MAKERS.find(([re]) => re.test(name))?.[1]

/** The maker of a model by its id; undefined when the id does not say, as for the names a lab hides behind before a launch ("big-pickle"). */
export function makerLogo(model: string | undefined): string | undefined {
  const parts = (model || '').toLowerCase().replace(/nano-?gpt/g, '').split('/')
  const name = madeBy(parts.pop()!)
  if (name || !parts.length) return name
  // "nvidia/qwen/qwen-image": the first of three is only who serves it
  return madeBy(parts.pop()!.replace(/^~/, ''))
}

export function logoFor(engine: EngineKind, p?: Who, model?: string): string {
  const maker = makerLogo(modelOf(p, model))
  if (maker) return maker
  if (p?.auth !== 'endpoint') return ENGINES[engine]
  const at = (p.baseUrl || '').toLowerCase()
  return PROVIDERS.find(([re]) => re.test(at))?.[1] ?? (p.local ? 'ollama' : '')
}

/** Whether the model a conversation runs on answers without refusals: its logo wears an eye patch then. */
export const wearsPatch = (p: Who | undefined, model: string | undefined): boolean => isUncensored(modelOf(p, model))

/** For the hover: model, provider, account, each once, and that the model is uncensored. */
export function whoHint(engine: EngineKind, p?: Who, model?: string): string {
  const id = modelOf(p, model)
  const parts = [id ? prettyModelName(id) : '', companyOf(p ?? { engine, auth: 'subscription' }, model) || 'Ollama', p?.name || '', isUncensored(id) ? 'uncensored' : '']
  const seen = new Set<string>()
  return parts.filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase())).join(' · ')
}
