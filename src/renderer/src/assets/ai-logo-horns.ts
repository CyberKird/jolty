// The two horns of an uncensored model, fitted by hand to each logo of ai-logos.ts, so they grow out of its own outline: on the logo's 24
// grid, where the left and the right one stand on its top edge and how far each leans from upright (degrees, minus is to the left), then
// how low the logo reaches. Size and curve are the same for all (hornedFit), a pair has its own only where it stands in a narrow place.
// A logo that is not here gets PLAIN: shoulders of a round or square shape.
import type { AiLogoId } from './ai-logos'

type Root = readonly [x: number, y: number, lean: number]
export interface Horned { left: Root; right: Root; foot: number; /** share of the usual size */ size?: number }
const at = (left: Root, right: Root, foot: number, size?: number): Horned => ({ left, right, foot, size })

export const PLAIN: Horned = at([5.4, 2.7, -28], [18.6, 2.7, 28], 23)
/** nobody to name: the dot */
export const DOT: Horned = at([8.6, 6.8, -26], [15.4, 6.8, 26], 18.5)

export const LOGO_HORNS: Record<AiLogoId, Horned> = {
  // the ends of two rays
  claude: at([6.5, 0.9, -24], [18.9, 3, 26], 23.9),
  openai: at([5.7, 2.6, -30], [18.2, 2.3, 30], 23.7),
  codex: at([5.7, 2.7, -30], [18.1, 2.2, 30], 23.9),
  // the slopes of the upper point
  gemini: at([9.4, 5.9, -36], [14.6, 5.9, 36], 22.9, 0.92),
  google: at([5.7, 3.4, -30], [17.7, 2.5, 28], 22.9),
  opencode: at([5.9, 2.2, -20], [18.1, 2.2, 20], 21.9),
  // through her hair
  hermes: at([6, 2.2, -28], [17.6, 2.2, 28], 23.9),
  // the whale's head; its back and tail stay free
  deepseek: at([4.3, 4.9, -30], [11.3, 3.9, 20], 20.6),
  // the tops of the stem and of the arm, clear of the dot
  kimi: at([4.7, 3.9, -16], [16, 3.9, 10], 19.9),
  moonshot: at([5.4, 2.4, -30], [18.6, 2.1, 30], 23.9),
  // the corners of the top bar
  zai: at([3.8, 2.3, -22], [21.6, 2.3, 22], 21.9),
  // the upper of the three pieces
  qwen: at([8.6, 1.3, -30], [18.9, 2.9, 26], 23.9),
  // the top of each loop
  meta: at([6.4, 4.2, -20], [17.9, 4.2, 20], 19.9),
  mistral: at([5.2, 3.6, -14], [18.9, 3.6, 14], 20.4),
  xiaomi: at([5, 1, -26], [19, 1, 26], 23.9),
  // on the forehead, between the ears
  ollama: at([9.9, 4.1, -14], [14.1, 4.1, 14], 22.9, 0.86),
  // on the ring, clear of the stroke through it
  grok: at([7.2, 5, -28], [15.6, 4, 12], 23.2),
  minimax: at([9.6, 2.5, -20], [16.2, 2.3, 20], 21.9, 0.92),
  openrouter: at([5.4, 4.5, -28], [19.6, 4.1, 26], 20.7),
  // the two peaks of the open book
  perplexity: at([6, 1.8, -20], [18.4, 1.6, 20], 23.9),
  cohere: at([4.7, 1.8, -28], [18.9, 1.3, 28], 22.9),
  microsoft: at([4, 2.3, -20], [19.8, 2.3, 20], 21.9),
  // the eyelid and the corner of the square
  nvidia: at([6.6, 7.7, -30], [20.8, 4.8, 22], 19.4),
  stepfun: at([5.4, 2.8, -30], [18.6, 2.8, 30], 23.9),
  doubao: at([5.4, 1.4, -28], [14.4, 2.1, 30], 23.9),
  hunyuan: at([5.4, 2.8, -30], [18.6, 2.8, 30], 23.9),
  // the ends of the arms of the Y
  yi: at([3.7, 2.7, -26], [17.4, 2.9, 26], 21.9),
  lmstudio: at([3.4, 2.3, -24], [13.6, 2.3, 24], 21.3),
  nova: at([4.6, 3.8, -34], [18.7, 3.8, 34], 23.5),
  // the a and the s
  aws: at([3.7, 6.4, -22], [20.6, 6.3, 22], 20.3),
  // the two upper toes of the paw
  baidu: at([9, 1.5, -22], [15.9, 1.8, 22], 22.9, 0.92),
  poolside: at([5.4, 2.8, -30], [18.6, 2.8, 30], 23.9),
  arcee: at([9.8, 4.3, -34], [14, 3, 34], 20.4, 0.88),
  // one on each circle
  reflection: at([5.4, 6.5, -20], [18.6, 6.5, 20], 17.6),
  inception: at([5.8, 3.2, -30], [13.1, 1.3, 20], 22.9),
  liquid: at([9.2, 4.2, -34], [14.4, 4.2, 34], 23.9, 0.92),
  upstage: at([4.4, 7.1, -24], [20.8, 0.6, 16], 23.9),
  reka: at([2.8, 0.3, -18], [21, 0.2, 18], 23.9),
  sakana: at([6.8, 5.8, -30], [18.2, 3.3, 20], 21.9),
  ibm: at([3.2, 7.2, -20], [20.8, 7.2, 20], 16.9),
  alephalpha: at([7.8, 1.1, -26], [16.4, 0.9, 24], 23.9),
  // through his curls
  aionlabs: at([6.3, 2.1, -28], [17.7, 1.5, 28], 23.9),
  perceptron: at([2, 8.2, -20], [20.6, 7.5, 22], 17.9),
  morph: at([6.8, 2.3, -16], [17.2, 2.2, 16], 21.9),
  relace: at([3, 1.3, -18], [21, 1.3, 18], 22.9),
  ai2: at([6.6, 5, -26], [17.6, 5, 26], 23.8),
  ai21: at([4.6, 7.3, -22], [21, 7.6, 20], 16.9),
  lg: at([5.4, 2.8, -30], [18.6, 2.8, 30], 23.9),
  tii: at([6.2, 7.8, -24], [17.6, 1.7, 26], 23.9),
  // the ends of the two keys
  venice: at([3.4, 3.8, -30], [20.7, 3.6, 30], 23.8),
  deepcogito: at([5.4, 3.1, -30], [17.2, 1.3, 30], 23.9),
  kwaipilot: at([5.4, 2.8, -30], [18.4, 2.6, 30], 23.2),
  ling: at([6.2, 3, -32], [17.7, 3.9, 24], 23.9),
  // between the ears of the cat
  longcat: at([9.4, 5.8, -14], [14.2, 5.8, 14], 19.8, 0.86)
}
