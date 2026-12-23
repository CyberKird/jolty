// The reader thread: transcript-index.ts behind messages. A second entry of the main build (electron.vite.config.ts).
import { parentPort } from 'worker_threads'
import * as index from './transcript-index'

type Call = Exclude<keyof typeof index, 'readFrom'>

parentPort?.on('message', (m: { n: number; dir: string; unsaved: Record<string, string>; call: Call; args: unknown[] }) => {
  try {
    index.readFrom(m.dir, m.unsaved)
    parentPort!.postMessage({ n: m.n, value: (index[m.call] as (...a: unknown[]) => unknown)(...m.args) })
  } catch (err) {
    parentPort!.postMessage({ n: m.n, error: err instanceof Error ? err.message : String(err) })
  }
})
