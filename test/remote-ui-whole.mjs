// A phone reads the whole of a conversation: nothing sticks out of the screen where it cannot be scrolled to, the end is above the
// message box, the beginning is reached by scrolling up, and what the PC sends shortened (long outputs, commands, files) comes whole
// when it is opened. One hidden Electron, closed at the end. SHOTS=<dir> keeps a picture of each checked state.
import path from 'node:path'
import { openPhone } from './remote-ui-phone.mjs'

const PORT = 47841
const words = (n, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ')
const lines = (n, w) => Array.from({ length: n }, (_, i) => `${w} ${i} ${'x'.repeat(60)}`).join('\n')
const LONG_PATH = 'C:\\Users\\someone\\AppData\\Roaming\\Something\\worktrees\\a-very-long-folder-name-without-any-space\\src\\renderer\\components\\Messages.tsx'

// under the 20,000 characters the PC itself keeps of one text
const output = `OUTPUT-START\n${lines(130, 'out')}\nOUTPUT-MIDDLE\n${lines(130, 'more')}\nOUTPUT-END`
const oneLine = `ONE-START ${'y'.repeat(4000)} ONE-MIDDLE ${'z'.repeat(5000)} ONE-END`
const prompt = `PROMPT-START\n${lines(80, 'brief')}\nPROMPT-MIDDLE\n${lines(80, 'rule')}\nPROMPT-END`
const diff = `@@ -1,1 +1,900 @@\n${Array.from({ length: 900 }, (_, i) => `+const line${i} = 1`).join('\n')}\n+const DIFF_END = 1`

const old = Array.from({ length: 260 }, (_, i) =>
  i % 2 ? { kind: 'assistant', id: `oa${i}`, text: `Old answer ${i}. ${'Some words that wrap over a few lines on a phone. '.repeat(1 + (i % 7))}` } : { kind: 'user', id: `ou${i}`, text: i ? `Old question ${i}` : 'FIRST-MESSAGE of the conversation' }
)
const transcript = [
  ...old,
  { kind: 'user', id: 'uLong', text: `USER-START ${words(900)}\n\n${LONG_PATH}\n\nUSER-END` },
  { kind: 'tool', id: 'tOut', name: 'Bash', title: '$ npm test', input: { command: `npm test\n# CMD-START\n${lines(120, '#')}\n# CMD-END` }, output, status: 'done' },
  { kind: 'assistant', id: 'aMid', text: 'Between the steps.' },
  { kind: 'user', id: 'uMid', text: 'go on' },
  { kind: 'tool', id: 'tLine', name: 'Bash', title: '$ cat min.js', input: { command: 'cat min.js' }, output: oneLine, status: 'done' },
  { kind: 'tool', id: 'tDiff', name: 'Edit', title: 'Edit big.ts', input: { file_path: 'C:\\work\\big.ts' }, diffs: [{ path: 'C:\\work\\big.ts', diff }], status: 'done' },
  { kind: 'tool', id: 'tStart', name: 'mcp__jolty__start_session', title: 'start_session', input: { title: 'Worker', brief: prompt }, output: 'Started.', status: 'done' },
  { kind: 'assistant', id: 'aWide', text: `ANSWER-START\n\n${words(500)}\n\n| Column one | Column two | Column three | A fourth column | The last column |\n|---|---|---|---|---|\n| ${LONG_PATH} | short | ${'nospace'.repeat(12)} | value | TABLE-END |\n\n- list\n  - inside a list\n    - deeper \`${LONG_PATH}\`\n      - ${'deepword'.repeat(20)}\n\n> a quote with ${LONG_PATH}\n\n\`\`\`ts\n${lines(60, 'const')}\n// CODE-END\n\`\`\`\n\n1. first\n2. https://example.com/${'path/'.repeat(30)}\n\n${words(300)}\n\nANSWER-END` }
]

const only = process.env.ONLY?.split(',')
const p = await openPhone({ port: PORT, prefix: 'jolty-remote-whole-', transcript })
const { phone } = p
const failures = []
const check = (ok, what, info = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok ? '' : ` ${info}`}`)
  if (!ok) failures.push(what)
}
const shot = (name) => (process.env.SHOTS ? phone.screenshot({ path: path.join(process.env.SHOTS, `whole-${name}.png`) }) : undefined)

/** what of the conversation on screen cannot be read: it ends past the screen and no box around it scrolls to it */
const lost = () =>
  phone.evaluate(() => {
    const root = document.querySelector('.messages')
    const edge = root.getBoundingClientRect().right
    const bad = []
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n; (n = walk.nextNode()); ) {
      if (!n.data.trim()) continue
      const r = document.createRange()
      r.selectNodeContents(n)
      const at = r.getBoundingClientRect()
      if (!at.width || !at.height) continue
      let limit = Infinity
      let how = ''
      let reached = false
      for (let e = n.parentElement; e && root.contains(e); e = e.parentElement) {
        const s = getComputedStyle(e)
        const box = e.getBoundingClientRect()
        if (/(auto|scroll)/.test(s.overflowX) && e !== root) {
          limit = Infinity
          how = ''
          reached = true
          if (e.scrollWidth > e.clientWidth && at.right - box.left + e.scrollLeft > e.scrollWidth + 2) how = `past the end of ${e.className}`
          break
        }
        if (s.overflowX !== 'visible' || s.contentVisibility === 'auto') {
          if (box.right < limit) {
            limit = box.right
            how = `cut by ${e.className || e.tagName}`
          }
        }
        if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) {
          how = ''
          reached = true
          break
        }
      }
      if (reached && !how) continue
      if (how.startsWith('past') || at.right > Math.min(limit, edge) + 1.5) bad.push(`${n.data.trim().slice(0, 40)} [${n.parentElement.className || n.parentElement.tagName}] ${Math.round(at.right)} > ${Math.round(Math.min(limit, edge))} ${how}`)
    }
    return [...new Set(bad)].slice(0, 12)
  })
const drag = (dy) => p.finger(dy)
const toEnd = async () => {
  await phone.evaluate(() => {
    const m = document.querySelector('.messages')
    m.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
    m.scrollTop = m.scrollHeight
  })
  await phone.waitForTimeout(300)
}

try {
  await p.openChat()
  for (const theme of ['volt', 'glass', 'frost']) {
    if (only && !only.includes(theme)) continue
    await p.theme(theme)
    for (const w of [390, 320]) {
      await p.resize(w, 844)
      const at = `${theme} ${w}`
      await toEnd()
      await toEnd()
      await shot(`${theme}-${w}-end`)
      const end = await phone.evaluate(() => {
        const all = [...document.querySelectorAll('.messages .md p')].filter((x) => x.textContent.includes('ANSWER-END'))
        const r = all.at(-1)?.getBoundingClientRect()
        const box = document.querySelector('.composer-wrap .composer')?.getBoundingClientRect()
        return { bottom: r?.bottom, box: box?.top }
      })
      check(end.bottom <= end.box, `${at}: the last line stands above the message box`, JSON.stringify(end))
      check(!(await lost()).length, `${at}: nothing on the last answer is cut at the side`, (await lost()).join('\n     '))
      // through the conversation, a screen at a time
      const bad = new Set()
      let jumped = ''
      for (let i = 0; i < 14; i++) {
        const before = await phone.evaluate(() => document.querySelector('.messages').scrollTop)
        const top = () => phone.evaluate(() => document.querySelector('.messages').scrollTop)
        await drag(400)
        await phone.waitForTimeout(80)
        // a busy PC can swallow one finger; a box that holds the scroll swallows the second too
        if ((await top()) === before) await drag(400)
        const now = await top()
        if (now > before + 400 || (before > 300 && now > before - 60)) jumped = `${before} -> ${now}`
        if (i < 9) await shot(`${theme}-${w}-up${i}`)
        for (const b of await lost()) bad.add(b)
      }
      check(!bad.size, `${at}: nothing further up is cut at the side`, [...bad].slice(0, 10).join('\n     '))
      check(!jumped, `${at}: every drag up moves up and stays there`, jumped)
    }
  }

  // ---- what the PC sends shortened comes whole when it is opened
  await p.resize(390, 844)
  const card = (id) => phone.locator(`.tool[data-item="${id}"]`)
  const wants = { tOut: ['OUTPUT-START', 'OUTPUT-MIDDLE', 'OUTPUT-END'], tLine: ['ONE-START', 'ONE-MIDDLE', 'ONE-END'], tDiff: ['const line0 ', 'const line450 ', 'DIFF_END'], tStart: ['PROMPT-START', 'PROMPT-MIDDLE', 'PROMPT-END'] }
  await phone.evaluate(() => (window.__copied = []) && Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async ([i]) => void window.__copied.push(await (await i.getType('text/plain')).text()), writeText: async (t) => void window.__copied.push(t) } }))
  for (let i = 0; i < 20; i++) {
    // cards of several steps are unfolded first
    const folded = await phone.evaluate(() => document.querySelectorAll('.steps:not(.steps-open) .steps-head').forEach((b) => b.click()))
    void folded
    if (await card('tOut').count()) break
    await drag(400)
  }
  // copied before it was ever opened: still all of it
  await phone.evaluate(() => document.querySelector('.tool[data-item="tOut"] .tool-acts .cp:last-child').click())
  await phone.waitForTimeout(400)
  const copied = await phone.evaluate(() => window.__copied.at(-1) || '')
  check(copied === output, 'copying a closed card takes the whole output', `${copied.length} of ${output.length}`)
  for (const [id, parts] of Object.entries(wants)) {
    await card(id).evaluate((c) => {
      const head = c.querySelector('.tool-head')
      if (head.getAttribute('aria-expanded') !== 'true') head.click()
      c.scrollIntoView({ block: 'start' })
    })
    await phone.waitForTimeout(500)
    await shot(`card-${id}`)
    await card(id).evaluate((c) => c.querySelectorAll('.fold-btn[aria-expanded="false"], .diff .fold-btn').forEach((b) => b.click()))
    await phone.waitForTimeout(200)
    const text = await card(id).evaluate((c) => c.querySelector('.tool-body').textContent)
    const missing = parts.filter((x) => !text.includes(x))
    check(!missing.length, `${id}: the opened card has all its text`, missing.join(', '))
  }

  // ---- the first message is reached by scrolling
  let seen = false
  for (let i = 0; i < 400 && !seen; i++) {
    await drag(400)
    seen = await phone.evaluate(() => {
      const el = [...document.querySelectorAll('.messages .message-text, .messages .msg-user')].find((x) => x.textContent.includes('FIRST-MESSAGE'))
      const r = el?.getBoundingClientRect()
      return Boolean(r && r.bottom > 0 && r.top < innerHeight)
    })
  }
  check(seen, 'the first message is reached by scrolling up')
  await shot('first')
} finally {
  await p.close()
}
console.log(failures.length ? `\n${failures.length} FAILED` : '\nALL PASSED')
process.exit(failures.length ? 1 : 0)
