// What the bar over the screen shows while a model works on the PC (main/computer/skydive-bar.ts tells the window, components/SkydiveBar.tsx draws it).
/** Jolty's pointer: an arrow whose tail is the bolt of the logo, in a 28 x 44 box with the tip at (3, 2). */
export const POINTER = 'M3 2V27L9.2 22.4L13 29.8L9.4 31L20.2 43.5L18 29.4L21.6 28.2L17 20.2L25.4 19.6Z'

export type SkydiveAct = 'stop' | 'go' | 'cancel' | 'allow' | 'allowSession' | 'deny'

export interface SkydiveState {
  /** warn: the mouse and keyboard are about to be taken over */
  phase: 'run' | 'warn' | 'paused' | 'ask' | 'confirm'
  /** what the model is doing, or the question */
  text: string
  /** the program an approval would be remembered for */
  app?: string
  detail?: string
  /** says what Jolty does and which key stops it; empty in Skydive, where Esc twice does as well */
  hint: string
  steps?: { at: number; of: number }
  warn?: { seconds: number; until: number }
  confirm?: { kind: 'send' | 'delete'; seconds: number; until: number }
  calm: boolean
  /** on its way out */
  leaving?: boolean
  /** it lies at the bottom of the screen, so it grows upwards */
  low?: boolean
}
