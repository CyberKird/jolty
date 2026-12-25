// Writes src/renderer/src/assets/ai-logos.ts from the static SVGs of lobe-icons (MIT) and simple-icons' xiaomi.svg (CC0), shapes untouched:
//   npm pack @lobehub/icons-static-svg, unpack it, put xiaomi.svg beside the others, then  node tools/ai-logos.mjs <folder with the svgs>
import fs from 'node:fs'
import path from 'node:path'
const FILES = { claude: 'claude', openai: 'openai', codex: 'codex', gemini: 'gemini', gemma: 'google', google: 'google', opencode: 'opencode', hermes: 'hermesagent', deepseek: 'deepseek', kimi: 'kimi', moonshot: 'moonshot', zai: 'zai', qwen: 'qwen', meta: 'meta', mistral: 'mistral', xiaomi: 'xiaomi', ollama: 'ollama', grok: 'grok', minimax: 'minimax', openrouter: 'openrouter', perplexity: 'perplexity', cohere: 'cohere', microsoft: 'microsoft', nvidia: 'nvidia', stepfun: 'stepfun', doubao: 'doubao', hunyuan: 'hunyuan', yi: 'yi', lmstudio: 'lmstudio', nova: 'nova', aws: 'aws', baidu: 'baidu', poolside: 'poolside', arcee: 'arcee', reflection: 'reflection', inception: 'inception', liquid: 'liquid', upstage: 'upstage', reka: 'reka', sakana: 'sakana', ibm: 'ibm', alephalpha: 'alephalpha', aionlabs: 'aionlabs', perceptron: 'perceptron', morph: 'morph', relace: 'relace', ai2: 'ai2', ai21: 'ai21', lg: 'lg', tii: 'tii', venice: 'venice', deepcogito: 'deepcogito', kwaipilot: 'kwaipilot', ling: 'ling', longcat: 'longcat' }
delete FILES.gemma
const out = Object.entries(FILES).map(([key, file]) => {
  const svg = fs.readFileSync(path.join(process.argv[2], file + '.svg'), 'utf8')
  if (!/viewBox="0 0 24 24"/.test(svg)) throw new Error(file + ': not on a 24 grid')
  // what only cuts or fades (masks, clips) is not part of the shape
  const drawn = svg.replace(/<(mask|clipPath|defs)\b[\s\S]*?<\/\1>/g, '')
  const rule = /fill-rule="evenodd"/.test(svg) ? ` fill-rule='evenodd'` : ''
  const body = [...drawn.matchAll(/<path[^>]*>/g)].map((m) => `<path d='${/\sd="([^"]+)"/.exec(m[0])[1]}'${/(?:fill-)?opacity="([^"]+)"/.exec(m[0]) ? ` opacity='${/opacity="([^"]+)"/.exec(m[0])[1]}'` : ''}/>`).join('')
  return `  ${key}: "<g${rule}>${body}</g>"`
})
fs.writeFileSync('src/renderer/src/assets/ai-logos.ts', `// Made by tools/ai-logos.mjs, do not edit. The logos of AI models and providers on a 24 grid, in one colour, shapes as published:\n// lobe-icons (MIT) and simple-icons (Xiaomi, CC0). Licences and the trademark note: public/licenses/logos.\nexport const AI_LOGOS = {\n${out.join(',\n')}\n} as const\n\nexport type AiLogoId = keyof typeof AI_LOGOS\n`)
