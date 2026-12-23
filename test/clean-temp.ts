// Folders that Jolty's own test runs left in the system's temporary folder (a run that was stopped cleans nothing). Lists them; with
// `npm run clean:test-temp -- --yes` it removes them. Only names a test here really makes with mkdtemp, a day old, with no repository
// that has work in it, and not open anywhere: the same rules as the app's cleanup (housekeeping-core.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { finished, take } from '../src/main/housekeeping-core'

const prefixes = new Set<string>()
const read = (dir: string): void => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) read(path.join(dir, e.name))
    else if (/\.(ts|mjs|js)$/.test(e.name)) for (const m of fs.readFileSync(path.join(dir, e.name), 'utf8').matchAll(/mkdtemp(?:Sync)?\([^'"`]*['"`](jolty-[a-z0-9-]+-)['"`]/g)) prefixes.add(m[1])
  }
}
read('test')
const temp = os.tmpdir()
const yes = process.argv.includes('--yes')
let sum = 0
let n = 0
for (const name of fs.readdirSync(temp)) {
  // mkdtemp adds six characters
  if (!/^[A-Za-z0-9]{6}$/.test(name.replace(/\.jolty-removing$/, '').slice(-6)) || !prefixes.has(name.replace(/\.jolty-removing$/, '').slice(0, -6))) continue
  const at = path.join(temp, name)
  const st = fs.lstatSync(at)
  if (!st.isDirectory()) continue
  const bytes = finished(at, st)
  if (bytes === undefined) continue
  if (yes)
    try {
      take(at)
    } catch {
      console.log(`in use, kept: ${at}`)
      continue
    }
  n++
  sum += bytes
  console.log(`${(bytes / 1e6).toFixed(1).padStart(8)} MB  ${at}`)
}
console.log(`${n} folders, ${(sum / 1e6).toFixed(0)} MB ${yes ? 'removed' : 'would go; add -- --yes to remove them'}`)
