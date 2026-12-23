// One job of housekeeping-core.ts on a thread of its own: folders of tens of thousands of files are gone through without holding the app.
import { parentPort, workerData } from 'worker_threads'
import * as core from './housekeeping-core'

type Job = 'plan' | 'clean' | 'report' | 'press'
const { job, args } = workerData as { job: Job; args: unknown[] }
parentPort?.postMessage((core[job] as (...a: unknown[]) => unknown)(...args))
