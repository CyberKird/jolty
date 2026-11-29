/**
 * A readable name for a model id a provider gives only as a slug, so third-party models read like Claude's
 * ("DeepSeek V4.1 Flash", not "deepseek/deepseek-v4.1-flash-1017"). The id stays the model's real name underneath.
 */
const BRANDS: Record<string, string> = {
  deepseek: 'DeepSeek', glm: 'GLM', gpt: 'GPT', kimi: 'Kimi', qwen: 'Qwen', mimo: 'MiMo', llama: 'Llama', gemini: 'Gemini', gemma: 'Gemma',
  mistral: 'Mistral', grok: 'Grok', minimax: 'MiniMax', nemotron: 'Nemotron', claude: 'Claude', oss: 'OSS', ai: 'AI', csf: 'CSF', moe: 'MoE', vl: 'VL'
}

const word = (t: string): string => {
  const low = t.toLowerCase()
  if (BRANDS[low]) return BRANDS[low]
  // v4.1, k2, a3b, 27b, r1: a letter and a number are one label, written in capitals
  if (/^[a-z]\d/.test(low) || /^\d+(\.\d+)?[a-z]$/.test(low)) return low.toUpperCase()
  return low.charAt(0).toUpperCase() + low.slice(1)
}

export function prettyModelName(id: string): string {
  const tail = id.split('/').pop() || id
  const out = tail.split(/[-_:\s]+/).filter(Boolean).map(word).join(' ')
  return out || id
}
