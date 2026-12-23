// The Gemini engine against a page in a real browser: a stand-in for gemini.google.com with the elements of the real one
// (both its shapes: the React page of December 2026 and the Angular one before it), so typing, sending, reading and
// stopping go through the very scripts the app uses. Nothing goes to the network. Needs a Chromium: JBROWSER_CHROME, or
// the one Playwright downloads. Run: npm run test:gemini-dom
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { ChatEvent, Profile, SessionMeta } from '../src/shared/types'
import { GeminiWebSession, type GeminiBrowser, type GeminiPage } from '../src/main/engines/gemini-web'
import { geminiOnce } from '../src/main/engines/gemini-once'
import { ACCOUNT_SCRIPT } from '../src/main/engines/gemini-page'

/** What the page answers: its blocks as HTML, one after another. `math` is drawn as bare letters first, as the page does until it has loaded what draws it. */
interface Plan {
  ui: 'new' | 'old'
  blocks: string[]
  /** ms the first words take, and between two pieces */
  first?: number
  every?: number
  /** answers already in the chat, shown this long after the message box */
  history?: { blocks: string[]; after: number }
  /** the page takes this long to have its message box */
  load?: number
  /** a pause in the middle of the answer, with nothing written */
  gap?: number
}

/** Runs in the page: the stand-in itself. */
function standIn(plan: Plan): void {
  const w = window as unknown as Record<string, unknown>
  const el = (html: string): HTMLElement => {
    const t = document.createElement('template')
    t.innerHTML = html
    return t.content.firstElementChild as HTMLElement
  }
  const isNew = plan.ui === 'new'
  const chat = el('<div id="chat"></div>')
  document.body.append(chat)
  let n = 0
  const answer = (): HTMLElement => {
    n++
    return el(isNew ? `<section data-test-id="model-response" data-turn-status="pending"><span>Gemini</span></section>` : `<model-response><message-content><div class="markdown" aria-busy="true"></div></message-content></model-response>`)
  }
  const bodyOf = (r: HTMLElement): HTMLElement => {
    if (!isNew) return r.querySelector('.markdown')!
    if (!r.querySelector('[data-model-response-turn-id]')) r.replaceChildren(el(`<div data-model-response-turn-id="r_${n}" data-inline-copy-host><div><div data-inline-copy-host></div></div><div data-hide-from-message-actions>A notice</div></div>`))
    return r.querySelector('[data-inline-copy-host] [data-inline-copy-host]')!
  }
  const finish = (r: HTMLElement): void => {
    if (isNew) {
      r.setAttribute('data-turn-status', 'settled')
      r.append(el('<div role="toolbar" data-testid="chat-response-action-bar"><button>copy</button></div>'))
    } else r.querySelector('.markdown')!.setAttribute('aria-busy', 'false')
  }
  const put = (body: HTMLElement, html: string): HTMLElement => {
    const block = el(`<div>${html}</div>`)
    body.append(isNew ? block : (block.firstElementChild ?? document.createElement('hr')))
    return block
  }
  w.sent = []
  w.stopped = 0
  setTimeout(() => {
    const box = el(
      isNew
        ? '<form><div id="files"></div><div data-test-id="prompt-input" contenteditable="true" style="white-space:pre-wrap"><p><br></p></div><span id="send"></span></form>'
        : '<form><div id="files"></div><rich-textarea><div class="ql-editor" contenteditable="true"><p><br></p></div></rich-textarea><div class="send-button"><button type="button" disabled>send</button></div></form>'
    )
    box.addEventListener('submit', (e) => e.preventDefault())
    document.body.append(box)
    const ed = box.querySelector<HTMLElement>('[contenteditable]')!
    if (isNew) {
      ;(ed as unknown as { __lexicalEditor: object }).__lexicalEditor = {}
      const input = el('<input type="file" multiple style="display:none">') as HTMLInputElement
      document.body.append(input)
      input.addEventListener('change', () => {
        for (const f of input.files!) {
          const tile = el(`<li><div data-test-id="attachment-tile">${f.name}<div role="progressbar"></div></div></li>`)
          setTimeout(() => box.querySelector('#files')!.append(tile), 100)
          setTimeout(() => tile.querySelector('[role=progressbar]')!.remove(), 500)
        }
      })
      ed.addEventListener('paste', (e) => {
        e.preventDefault()
        const all = getSelection()!.toString().length > 0 || !ed.innerText.trim()
        const ps = e.clipboardData!.getData('text/plain').split('\n').map((l) => {
          const p = document.createElement('p')
          if (l) p.textContent = l
          else p.append(document.createElement('br'))
          return p
        })
        // the editor draws a moment after it was told
        setTimeout(() => {
          if (all) ed.replaceChildren(...ps)
          else ed.append(...ps)
          buttons()
        }, 4)
      })
    }
    let running: HTMLElement | undefined
    const buttons = (): void => {
      const text = ed.innerText.trim().length > 0
      if (isNew) {
        const want = running ? 'stop-button' : text ? 'send-button' : ''
        const at = box.querySelector('#send')!
        if (at.firstElementChild?.getAttribute('data-test-id') === want) return
        at.replaceChildren(...(want ? [el(`<button type="button" data-test-id="${want}">x</button>`)] : []))
        at.firstElementChild?.addEventListener('click', want === 'stop-button' ? stop : send)
      } else {
        const wrap = box.querySelector('.send-button')!
        wrap.classList.toggle('stop', Boolean(running))
        wrap.querySelector('button')!.disabled = !running && !text
      }
    }
    if (!isNew) {
      box.querySelector('.send-button button')!.addEventListener('click', () => (running ? stop() : send()))
      ed.addEventListener('input', buttons)
    }
    const stop = (): void => {
      if (!running) return
      w.stopped = (w.stopped as number) + 1
      finish(running)
      running = undefined
      buttons()
    }
    const send = (): void => {
      ;(w.sent as object[]).push({ text: isNew ? [...ed.querySelectorAll('p')].map((p) => p.innerText.replace(/\n$/, '')).join('\n') : ed.innerText, files: box.querySelectorAll('#files li').length })
      ed.replaceChildren(el('<p><br></p>'))
      box.querySelector('#files')!.replaceChildren()
      setTimeout(() => {
        const r = answer()
        running = r
        chat.append(r)
        buttons()
        setTimeout(() => {
          if (isNew && running === r) r.setAttribute('data-turn-status', 'streaming')
          history.replaceState(null, '', '/app/77f449cd2727dd08')
        }, 60)
        void (async () => {
          await new Promise((x) => setTimeout(x, plan.first ?? 300))
          for (let i = 0; i < plan.blocks.length; i++) {
            if (running !== r) return
            const late = /data-late="([^"]+)"/.exec(plan.blocks[i])
            const block = put(bodyOf(r), late ? `<p>${late[1]}</p>` : plan.blocks[i])
            if (late) setTimeout(() => block.replaceChildren(el(plan.blocks[i])), 550)
            w.firstAt ??= Date.now()
            if (i === plan.blocks.length - 1) break
            await new Promise((x) => setTimeout(x, plan.gap && i === 1 ? plan.gap : (plan.every ?? 30)))
          }
          if (running !== r) return
          finish(r)
          running = undefined
          buttons()
          w.doneAt = Date.now()
        })()
      }, 80)
    }
    buttons()
    if (plan.history) {
      setTimeout(() => {
        const r = answer()
        for (const b of plan.history!.blocks) put(bodyOf(r), b)
        finish(r)
        chat.append(r)
      }, plan.history.after)
    }
  }, plan.load ?? 0)
}

const exe = [process.env.JBROWSER_CHROME, path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1234/chrome-win64/chrome.exe')].find((f) => f && fs.existsSync(f))
let chrome: Browser
before(async () => {
  chrome = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) })
})
after(() => chrome?.close())

async function bed(plan: Plan, meta: Partial<SessionMeta> = {}) {
  const context = await chrome.newContext()
  let page: Page | undefined
  await context.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Gemini</title><body></body>' }))
  const browser: GeminiBrowser = {
    async open(_key, url) {
      page = await context.newPage()
      await page.addInitScript(`addEventListener('DOMContentLoaded', () => { const __name = (f) => f; (${standIn.toString()})(${JSON.stringify(plan)}) })`)
      await page.goto(url)
      const p = page
      const made: GeminiPage = {
        eval: <T,>(script: string) => p.evaluate(script) as Promise<T>,
        async upload(trigger, files) {
          const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(trigger)])
          await chooser.setFiles(files)
        },
        dispose: () => p.close()
      }
      return made
    }
  }
  const events: (ChatEvent & { at: number })[] = []
  const m: SessionMeta = { id: 's1', profileId: 'p1', engine: 'gemini', cwd: '/', title: 't', permissionMode: 'auto', createdAt: 0, updatedAt: 0, ...meta }
  const profile: Profile = { id: 'p1', name: 'Gemini', engine: 'gemini', auth: 'existing', isDefaultDir: true, color: '#fff' }
  const session = new GeminiWebSession(m, profile, { emit: (e) => events.push({ ...e, at: Date.now() }), recordUsage: () => undefined, recordLimits: () => undefined }, browser)
  return {
    session, events, browser,
    read: async <T,>(expr: string) => (await page!.evaluate(expr)) as T,
    answers: () => events.filter((e) => e.type === 'item' && e.item.kind === 'assistant').map((e) => (e as { item: { text: string } }).item.text),
    streamed: () => events.filter((e) => e.type === 'delta').map((e) => (e as { delta: string }).delta).join(''),
    end: async () => {
      await session.close()
      await context.close()
    }
  }
}

const CODE = (lang: string, code: string): string => `<div data-testid="code-block"><div data-suppress-highlight-to-ask=""><span>${lang}</span><div><button>copy</button></div></div><div role="presentation"><pre><code data-testid="code-content">${code}</code></pre></div></div>`
const BULLET = '<div aria-hidden="true" data-hide-from-message-actions=""><svg></svg></div>'
const RICH = [
  '<h2><span>Heading</span></h2>',
  '<p><span>This is <b>bold </b>and <i>italic</i>, <code>code</code>, <s>gone</s>, a <a href="https://example.com/">link</a>.</span></p>',
  `<div><ul><li>${BULLET}<div><div><p>One</p></div><div><ul><li>${BULLET}<div><div><p>Inside</p></div></div></li></ul></div></div></li></ul></div>`,
  `<div><ol start="3"><li><div data-hide-from-message-actions=""><span>3.</span></div><div><div><p>Third</p></div><div>${CODE('Bash', 'ls\n\n\npwd\n')}</div></div></li></ol></div>`,
  '<div><table><thead><tr><th><div><p>A</p></div></th><th><div><p>B|C</p></div></th></tr></thead><tbody><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table></div>',
  CODE('JavaScript', 'if (a) {\n\n\n  <span>go</span>()\n}\n'),
  CODE('Fragment de cod', 'plain\n'),
  '<blockquote><div aria-hidden="true"></div><div><p>Quote</p></div></blockquote>',
  '',
  '<p><span><span data-math="a^2"><math></math></span> and</span></p>',
  '<div><div data-math="\\frac{1}{2}"><span>1/2</span></div></div>',
  '<p><span>Red.</span><span data-stream-block="inline_citations"><span data-hide-from-message-actions=""><button>red.png</button></span></span></p>'
]
const RICH_MD = ['## Heading', 'This is **bold** and *italic*, `code`, ~~gone~~, a [link](https://example.com/).', '- One\n  - Inside', '3. Third\n   ```bash\n   ls\n\n\n   pwd\n   ```', '| A | B\\|C |\n| --- | --- |\n| 1 | 2 |', '```javascript\nif (a) {\n\n\n  go()\n}\n```', '```\nplain\n```', '> Quote', '---', '$a^2$ and', '$$\n\\frac{1}{2}\n$$', 'Red.'].join('\n\n')
const WORDS = Array.from({ length: 30 }, (_, i) => `<p>Line ${i} of the answer.</p>`)
const WORDS_MD = WORDS.map((w) => w.replace(/<\/?p>/g, '')).join('\n\n')
const LONG = Array.from({ length: 200 }, (_, i) => (i % 7 === 3 ? '' : `  ${i}: "quoted" <b> \`tick\` $x$ ăîșț 漢字`)).join('\n')

test('new page: every kind of block comes out as the markdown it was, line for line, and is streamed on the way', async () => {
  const b = await bed({ ui: 'new', blocks: RICH })
  await b.session.send('go')
  assert.equal(b.answers().at(-1), RICH_MD)
  assert.ok(b.events.filter((e) => e.type === 'delta').length > 4)
  assert.equal(b.session.meta.engineSessionId, 'https://gemini.google.com/app/77f449cd2727dd08')
  await b.end()
})

for (const ui of ['new', 'old'] as const) {
  test(`${ui} page: a long message arrives whole, over a draft that was in the box, and the whole answer comes back`, async () => {
    const b = await bed({ ui, blocks: WORDS })
    await b.session.send('first')
    if (ui === 'new') await b.read(`document.querySelector('[contenteditable]').innerText = 'a draft'`)
    await b.session.send(LONG)
    const sent = await b.read<{ text: string }[]>('window.sent')
    assert.equal(sent.length, 2)
    const flat = (s: string): string => s.replace(/\s+/g, '')
    assert.equal(flat(sent[1].text), flat(LONG))
    if (ui === 'new') assert.equal(sent[1].text, LONG)
    assert.deepEqual(b.answers(), [WORDS_MD, WORDS_MD])
    await b.end()
  })

  test(`${ui} page: an answer that pauses for five seconds in the middle is not taken for finished`, async () => {
    const b = await bed({ ui, blocks: WORDS, gap: 5000 })
    await b.session.send('go')
    assert.deepEqual(b.answers(), [WORDS_MD])
    await b.end()
  })

  test(`${ui} page: an old chat whose answers show up after the box does not give an old answer for the new one`, async () => {
    const b = await bed({ ui, blocks: ['<p>New answer.</p>'], load: 200, history: { blocks: ['<p>From before.</p>'], after: 400 } }, { engineSessionId: 'https://gemini.google.com/app/77f449cd2727dd08' })
    await b.session.send('go')
    assert.deepEqual(b.answers(), ['New answer.'])
    await b.end()
  })

  test(`${ui} page: Stop in the middle presses the page's stop button, and the next message goes out`, async () => {
    const b = await bed({ ui, blocks: WORDS, every: 100 })
    const sending = b.session.send('go')
    while (!b.streamed()) await new Promise((r) => setTimeout(r, 20))
    const t0 = Date.now()
    await b.session.interrupt()
    await sending
    assert.ok(Date.now() - t0 < 500)
    assert.equal(await b.read('window.stopped'), 1)
    await b.session.send('again')
    assert.equal((await b.read<object[]>('window.sent')).length, 2)
    assert.equal(b.answers().at(-1), WORDS_MD)
    await b.end()
  })

  test(`${ui} page: ask_model gets the whole answer`, async () => {
    const b = await bed({ ui, blocks: WORDS })
    assert.equal(await geminiOnce(b.browser, 'go', []), WORDS_MD)
    await b.end()
  })
}

test('new page: Stop right after the message left still stops Gemini', async () => {
  const b = await bed({ ui: 'new', blocks: WORDS, every: 100 })
  const sending = b.session.send('go')
  for (;;) {
    await new Promise((r) => setTimeout(r, 5))
    if (await b.read<number>('(window.sent || []).length').catch(() => 0)) break
  }
  await b.session.interrupt()
  await sending
  assert.equal(await b.read('window.stopped'), 1)
  await b.end()
})

test('new page: files are read by the page before the message goes', async () => {
  const b = await bed({ ui: 'new', blocks: ['<p>Seen.</p>'] })
  await b.session.send('what is this', ['a', 'b'].map((id) => ({ id, name: `${id}.png`, mime: 'image/png', data: Buffer.from(id).toString('base64') })))
  assert.deepEqual(await b.read('window.sent'), [{ text: 'what is this', files: 2 }])
  await b.end()
})

test('new page: a formula drawn after the answer is complete ends up in the chat', async () => {
  for (const words of ['It costs `5`.', 'Plain words.']) {
    const b = await bed({ ui: 'new', blocks: [`<p>${words}</p>`, '<p data-late="a2"><span data-math="a^2"></span></p>'] })
    await b.session.send('go')
    await new Promise((r) => setTimeout(r, 900))
    assert.equal(b.answers().at(-1), `${words}\n\n$a^2$`)
    await b.end()
  }
})

test('signed out: said as such', async () => {
  const context = await chrome.newContext()
  await context.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '<a href="https://accounts.google.com/ServiceLogin">Sign in</a>' }))
  const page = await context.newPage()
  await page.goto('https://gemini.google.com/app')
  assert.deepEqual(await page.evaluate(ACCOUNT_SCRIPT), { composer: false, signIn: true, email: '' })
  await context.close()
})

export { bed, WORDS, WORDS_MD }
