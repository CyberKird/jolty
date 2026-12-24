// What the Skydive bar shows (main/computer/skydive-bar.ts tells the window, components/SkydiveBar.tsx draws it).
export type SkydiveAct = 'stop' | 'go' | 'cancel' | 'allow' | 'allowSession' | 'deny'

export interface SkydiveState {
  phase: 'run' | 'paused' | 'ask' | 'confirm'
  /** what the model is doing, or the question */
  text: string
  /** the program an approval would be remembered for */
  app?: string
  detail?: string
  confirm?: { kind: 'send' | 'delete'; seconds: number; until: number }
  calm: boolean
}
