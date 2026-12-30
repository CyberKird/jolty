// Imported first by every test that makes temporary folders. The run gets one folder of its own inside the system's temporary
// folder, everything the test and the programs it starts put in "temp" lands there, and it is removed when the process ends.
// Screenshots stay (folders named *shots* or *-look, and images). JOLTY_KEEP_TMP=1 keeps everything.
// A run that is killed removes nothing: npm run clean:test-temp takes it a day later.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

if (!process.env.JOLTY_TEST_TMP) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-run-'))
  process.env.JOLTY_TEST_TMP = process.env.TEMP = process.env.TMP = process.env.TMPDIR = root
  process.on('exit', () => {
    if (process.env.JOLTY_KEEP_TMP) return console.log(`temp files kept in ${root}`)
    for (const name of fs.readdirSync(root)) {
      if (/shots|-look(-|$)|\.(png|jpe?g|webm|mp4)$/i.test(name)) continue
      try {
        // links are removed, never followed
        fs.rmSync(path.join(root, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      } catch {
        // a program the test started still holds a file
      }
    }
    try {
      fs.rmdirSync(root)
    } catch {
      // screenshots or a held file remain
    }
  })
}
