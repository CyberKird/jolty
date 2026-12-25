// Writes src/renderer/src/assets/ai-logos.ts from the static SVGs of lobe-icons (MIT) and simple-icons' xiaomi.svg (CC0), shapes untouched:
//   npm pack @lobehub/icons-static-svg, unpack it, put xiaomi.svg beside the others, then  node tools/ai-logos.mjs <folder with the svgs>
import fs from 'node:fs'
import path from 'node:path'
const FILES = { claude: 'claude', openai: 'openai', codex: 'codex', gemini: 'gemini', gemma: 'google', google: 'google', opencode: 'opencode', hermes: 'hermesagent', deepseek: 'deepseek', kimi: 'kimi', moonshot: 'moonshot', zai: 'zai', qwen: 'qwen', meta: 'meta', mistral: 'mistral', xiaomi: 'xiaomi', ollama: 'ollama', grok: 'grok', minimax: 'minimax', openrouter: 'openrouter', perplexity: 'perplexity', cohere: 'cohere', microsoft: 'microsoft', nvidia: 'nvidia', stepfun: 'stepfun', doubao: 'doubao', hunyuan: 'hunyuan', yi: 'yi', lmstudio: 'lmstudio' }
delete FILES.gemma
const out = Object.entries(FILES).map(([key, file]) => {
  const svg = fs.readFileSync(path.join(process.argv[2], file + '.svg'), 'utf8')
  if (!/viewBox="0 0 24 24"/.test(svg)) throw new Error(file + ': not on a 24 grid')
  const rule = /fill-rule="evenodd"/.test(svg) ? ` fill-rule='evenodd'` : ''
  const body = [...svg.matchAll(/<path[^>]*>/g)].map((m) => `<path d='${/\sd="([^"]+)"/.exec(m[0])[1]}'${/(?:fill-)?opacity="([^"]+)"/.exec(m[0]) ? ` opacity='${/opacity="([^"]+)"/.exec(m[0])[1]}'` : ''}/>`).join('')
  return `  ${key}: "<g${rule}>${body}</g>"`
})
fs.writeFileSync('src/renderer/src/assets/ai-logos.ts', `// Made by tools/ai-logos.mjs, do not edit. The logos of AI models and providers on a 24 grid, in one colour, shapes as published:\n// lobe-icons (MIT) and simple-icons (Xiaomi, CC0). Licences and the trademark note: public/licenses/logos.\nexport const AI_LOGOS = {\n${out.join(',\n')}\n} as const\n\nexport type AiLogoId = keyof typeof AI_LOGOS\n`)
