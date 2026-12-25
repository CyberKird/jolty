// The counting thread: run.ts behind messages. An entry of the main build of its own (electron.vite.config.ts).
import { parentPort, workerData } from 'worker_threads'
import type { WorkRange } from '@shared/work-stats'
import { WorkIndex, type ChatIn, type Roots } from './run'

type Ask = { n: number; op: 'stats'; range: WorkRange; outside: boolean } | { n: number; op: 'refresh'; chats: ChatIn[] }

// half the time at rest while it goes through years of history, so nobody notices it
const index = new WorkIndex(workerData as Roots, (ms) => Math.min(ms, 1500))

parentPort?.on('message', (m: Ask) => {
  const answer = (value?: unknown, error?: unknown): void => parentPort!.postMessage({ n: m.n, value, ...(error !== undefined && { error: error instanceof Error ? error.message : String(error) }) })
  try {
    if (m.op === 'stats') answer(index.stats(m.range, m.outside))
    else
      index.refresh(m.chats).then(
        () => answer(index.troubles.splice(0)),
        (err) => answer(undefined, err)
      )
  } catch (err) {
    answer(undefined, err)
  }
})
