// What runs inside the gemini.google.com page: plain JavaScript source, kept as strings so the page gets it exactly as
// written (no bundler helpers). The page is the user's own signed-in Gemini, so every hook is language-neutral: custom
// element names, data-test-ids and aria-busy, never the words the interface shows.
// The page has two shapes. Since December 2026 the chat is a React app: the message box is a Lexical editor with
// data-test-id "prompt-input", and every answer carries data-turn-status (pending, streaming, settled), its own word for
// "done". The one before it (Angular: rich-textarea, model-response elements) is still handled as it was, because Google
// rolls such changes out account by account.

export interface PageState {
  responses: number
  busy: boolean
  stop: boolean
  markdown: string
  composer: boolean
  url: string
  /** goes up with every change of the page: what `next` waits on */
  version?: number
  /** the page's own id of the last answer, once it has one */
  id?: string
  /** pending, streaming or settled: only the new page says it */
  status?: string
}

/**
 * How long an answer must stand still before it is over; Infinity while the page says it is still being written.
 * `settled` is for a page that says itself that the answer is complete, which the new one does together with its last words.
 */
export function quietNeeded(st: Pick<PageState, 'stop' | 'busy' | 'markdown' | 'status'>, settle = 900, busy = 3500, settled = settle): number {
  // The stop button is the sign that Gemini is still writing. The old page's aria-busy can stay "true" after the answer is
  // done (seen on gemini.google.com, Nov 2026), which kept the chat running for ever: it only makes the wait longer.
  if (st.stop) return Infinity
  if (!st.markdown.trim()) return 8000
  if (st.status === 'settled') return settled
  return st.busy ? busy : settle
}

/** Whether the last answer on the page is the one to the message just sent, and not one from before it. */
export const isFresh = (st: PageState, before: PageState): boolean =>
  st.responses > before.responses || Boolean(before.id && st.responses === before.responses && st.id !== before.id && (st.id || st.busy))

/** Between two looks at an answer that grows: quick for the eye, slower for a very long one, whose text is read whole each time. */
export const pace = (length: number): number => Math.min(250, 40 + Math.floor(length / 400))

/** HTML of a Gemini answer turned into the markdown Jolty shows. Defines `window.__joltyGemini`. */
export const PAGE_LIB = String.raw`(() => {
  if (window.__joltyGemini) return true
  const SKIP = new Set(['SCRIPT', 'STYLE', 'BUTTON', 'MAT-ICON', 'SVG', 'TOOLTIP', 'SOURCES-CAROUSEL-INLINE', 'SOURCE-FOOTNOTE', 'SOURCES-LIST'])
  const TICK = String.fromCharCode(96)
  const fence = (t) => (t.includes(TICK + TICK + TICK) ? '~~~~' : TICK + TICK + TICK)
  function inline(n) {
    let out = ''
    for (const c of n.childNodes) out += walk(c)
    return out
  }
  // the spaces inside a bold or italic part belong next to it: "**word **" is not bold in markdown
  function marked(n, m) {
    const t = inline(n)
    return t.trim() ? /^\s*/.exec(t)[0] + m + t.trim() + m + /\s*$/.exec(t)[0] : t
  }
  // several paragraphs of a list item go line under line; the blank lines of a code block in it stay
  function tight(t) {
    let code = ''
    const out = []
    for (const l of t.split('\n')) {
      const f = /^\s*(\x60{3}|~{4})/.exec(l)
      if (f) code = code ? (f[1] === code ? '' : code) : f[1]
      if (l.trim() || code) out.push(l)
    }
    return out
  }
  function table(t) {
    const rows = [...t.querySelectorAll('tr')].map((r) => [...r.children].map((c) => inline(c).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()))
    if (!rows.length) return ''
    const w = Math.max(...rows.map((r) => r.length))
    const line = (r) => '| ' + Array.from({ length: w }, (_, i) => r[i] || '').join(' | ') + ' |'
    return [line(rows[0]), '| ' + Array(w).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n') + '\n\n'
  }
  function list(el) {
    const ordered = el.tagName === 'OL'
    let i = Number(el.getAttribute('start') || 1)
    let out = ''
    for (const li of el.children) {
      if (li.tagName !== 'LI') continue
      const mark = ordered ? i++ + '. ' : '- '
      let body = ''
      for (const c of li.childNodes) body += walk(c)
      // what follows the first line belongs to the item only when it is indented as far as the item's text
      out += mark + tight(body.trim()).map((l, k) => (k && l ? ' '.repeat(mark.length) + l : l)).join('\n') + '\n'
    }
    return out + '\n'
  }
  function walk(n) {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, ' ')
    if (n.nodeType !== 1) return ''
    const tag = n.tagName
    if (SKIP.has(tag) || n.hidden || n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('data-hide-from-message-actions')) return ''
    // the new page draws a horizontal rule as an empty block; one with nothing after it is a block still to be filled
    if (tag === 'DIV' && !n.childNodes.length && n.nextElementSibling && n.parentElement.hasAttribute('data-inline-copy-host') && !n.parentElement.hasAttribute('data-model-response-turn-id')) return '---\n\n'
    if (tag === 'CODE-BLOCK' || n.classList.contains('code-block') || n.getAttribute('data-testid') === 'code-block') {
      const code = n.querySelector('code') || n
      const named = ((n.querySelector('.code-block-decoration span, [data-suppress-highlight-to-ask] > span') || {}).textContent || '').trim().toLowerCase()
      // a block without a language has a caption in words there
      const lang = /^[\w+#.-]+$/.test(named) ? named : ''
      const body = code.textContent.replace(/\n$/, '')
      const f = fence(body)
      return f + (lang && lang !== 'plaintext' ? lang : '') + '\n' + body + '\n' + f + '\n\n'
    }
    if (n.classList.contains('math-block') || n.hasAttribute('data-math')) {
      const m = n.getAttribute('data-math') || n.textContent
      return n.classList.contains('math-block') || n.tagName === 'DIV' ? '$$\n' + m + '\n$$\n\n' : '$' + m + '$'
    }
    switch (tag) {
      case 'P': return inline(n).trim() + '\n\n'
      case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': return '#'.repeat(Number(tag[1])) + ' ' + inline(n).trim() + '\n\n'
      // a nested one starts on a line of its own
      case 'UL': case 'OL': return (n.parentElement && n.parentElement.closest('li') ? '\n' : '') + list(n)
      case 'BLOCKQUOTE': return inline(n).trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n'
      case 'HR': return '---\n\n'
      case 'BR': return '\n'
      case 'TABLE': return table(n)
      case 'STRONG': case 'B': return marked(n, '**')
      case 'EM': case 'I': return marked(n, '*')
      case 'S': case 'DEL': return marked(n, '~~')
      case 'CODE': return TICK + n.textContent + TICK
      case 'A': { const t = inline(n).trim(); const h = n.getAttribute('href'); return h && t ? '[' + t + '](' + h + ')' : t }
      case 'IMG': return n.getAttribute('alt') ? '![' + n.getAttribute('alt') + '](' + n.src + ')' : ''
      default: return inline(n)
    }
  }
  const tidy = (t) => {
    // the blank lines of a code block are part of it
    let code = ''
    let empty = 0
    const out = []
    for (const l of t.split('\n')) {
      const f = /^\s*(\x60{3}|~{4})/.exec(l)
      if (f) code = code ? (f[1] === code ? '' : code) : f[1]
      empty = l.trim() ? 0 : empty + 1
      if (code || empty < 2) out.push(l)
    }
    return out.join('\n').trim()
  }
  const RUNNING = new Set(['pending', 'streaming'])
  let version = 0
  let waiting = []
  const bump = () => {
    version++
    const w = waiting
    waiting = []
    for (const f of w) f()
  }
  new MutationObserver(bump).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-turn-status', 'aria-busy', 'aria-label', 'href', 'src'] })
  window.__joltyGemini = {
    markdown: (el) => tidy(walk(el)),
    // one answer by the page's id for it, also when newer ones follow; '' when it is not on the page
    read(id) {
      const body = document.querySelector('[data-model-response-turn-id="' + CSS.escape(id) + '"]')
      return body ? tidy(walk(body)) : ''
    },
    state() {
      const all = document.querySelectorAll('model-response, [data-test-id=model-response]')
      const r = all[all.length - 1] || null
      const status = (r && r.getAttribute('data-turn-status')) || ''
      const base = { responses: all.length, url: location.href, version, status }
      if (status || document.querySelector('[data-test-id=prompt-input]')) {
        const body = r && r.querySelector('[data-model-response-turn-id]')
        return {
          ...base,
          id: (body && body.getAttribute('data-model-response-turn-id')) || '',
          busy: RUNNING.has(status),
          stop: Boolean(document.querySelector('[data-test-id=stop-button]')),
          markdown: body ? tidy(walk(body)) : '',
          composer: Boolean(document.querySelector('[data-test-id=prompt-input]'))
        }
      }
      const body = r && r.querySelector('message-content .markdown')
      const send = document.querySelector('.send-button')
      return {
        ...base,
        busy: body ? body.getAttribute('aria-busy') === 'true' : false,
        stop: Boolean(send && send.classList.contains('stop')) || Boolean(document.querySelector('.send-button button[aria-label*="top"], .send-button .stop-icon, .send-button mat-icon[fonticon="stop"]')),
        markdown: body ? window.__joltyGemini.markdown(body) : '',
        composer: Boolean(document.querySelector('rich-textarea .ql-editor'))
      }
    },
    // the page as soon as it is no longer what version "seen" was, or after "ms"
    next(seen, ms) {
      if (seen !== version) return window.__joltyGemini.state()
      return new Promise((done) => {
        const go = () => {
          clearTimeout(timer)
          waiting = waiting.filter((f) => f !== go)
          done(window.__joltyGemini.state())
        }
        const timer = setTimeout(go, ms)
        waiting.push(go)
      })
    }
  }
  return true
})()`

export const STATE_SCRIPT = 'window.__joltyGemini.state()'

/** The page once it changed after version `seen` (at most `ms` later). null: the page was loaded again and has lost PAGE_LIB. */
export const nextScript = (seen: number, ms: number): string => `window.__joltyGemini ? window.__joltyGemini.next(${seen}, ${Math.round(ms)}) : null`

/** An answer that is over, read again. */
export const readScript = (id: string): string => `window.__joltyGemini ? window.__joltyGemini.read(${JSON.stringify(id)}) : ''`

/** The editor of the message box is up: the page can be used, whatever else it still loads. */
export const COMPOSER_SCRIPT = `Boolean((document.querySelector('[data-test-id=prompt-input]') || {}).__lexicalEditor)`

/**
 * The new page's box (Lexical) takes a whole text as one paste, with its line breaks, in a few milliseconds. The paste
 * replaces what was selected, so a draft left in the box goes; the editor hears of a selection a moment after it is made.
 */
const PASTE = `const box = document.querySelector('[data-test-id=prompt-input]')
  if (box) {
    const bare = (s) => s.replace(/[\\s\\u0000-\\u001f\\u200b-\\u200f\\u2060\\ufeff]+/g, '')
    const want = bare(t)
    let got = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      box.focus()
      if (bare(box.innerText) || attempt) {
        document.execCommand('selectAll')
        await sleep(30 + attempt * 100)
      }
      const data = new DataTransfer()
      data.setData('text/plain', t)
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      for (let i = 0; i < 60; i++) {
        await sleep(i < 20 ? 5 : 20)
        got = bare(box.innerText)
        if (got !== want) continue
        // still there after the editor has redrawn itself
        await sleep(30)
        got = bare(box.innerText)
        if (got === want) return { ok: true, length: got.length, quick: true }
      }
      // the box may write a character its own way, but not lose a part or keep a draft next to the message
      if (Math.abs(got.length - want.length) <= want.length / 200 && got.startsWith(want.slice(0, 40)) && got.endsWith(want.slice(-40))) return { ok: true, length: got.length, quick: true }
    }
    return { ok: false, why: 'the message box took ' + Math.min(got.length, want.length) + ' of ' + want.length + ' characters', length: got.length }
  }`

/**
 * Puts text into the message box. On the old page (Quill) it goes in as typed text: one editing command per line with a paragraph break between
 * them, so Enter is never pressed (it would send). The editor redraws itself after every edit and drops what it is
 * given while it does: one insertText with line breaks keeps only the first line, and so does a tight loop of commands.
 * Giving the event loop a turn after each line keeps all of it (checked on a 12,000 character message). The box also
 * shows the text in full for a moment before such a redraw, so the text is only trusted after it has settled and its
 * last characters are there. It answers ok only when the whole text is really in the box.
 */
export const typeScript = (text: string): string => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const t = ${JSON.stringify(text.replace(/\r\n?/g, '\n'))}
  ${PASTE}
  const ed = document.querySelector('rich-textarea .ql-editor')
  if (!ed) return { ok: false, why: 'no message box' }
  const flat = (s) => s.replace(/\\s+/g, '')
  const want = flat(t)
  const lines = t.split('\\n')
  let got = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    ed.focus()
    getSelection().selectAllChildren(ed)
    document.execCommand('delete')
    await sleep(0)
    for (let i = 0; i < lines.length; i++) {
      if (i) document.execCommand('insertParagraph')
      if (lines[i]) document.execCommand('insertText', false, lines[i])
      await sleep(0)
    }
    await sleep(500)
    got = flat(ed.innerText)
    if (got.length >= want.length && got.endsWith(want.slice(-40))) return { ok: true, length: got.length }
  }
  return { ok: false, why: 'the message box took ' + got.length + ' of ' + want.length + ' characters', length: got.length }
})()`

/** The send button, once the box has text. */
export const SEND_SCRIPT = `(() => {
  const b = document.querySelector('[data-test-id=send-button], .send-button button')
  if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return { ok: false }
  b.click()
  return { ok: true }
})()`

/** The stop button while Gemini answers. */
export const STOP_SCRIPT = `(() => {
  if (document.querySelector('[data-test-id=prompt-input]')) {
    const stop = document.querySelector('[data-test-id=stop-button]')
    if (stop) stop.click()
    return Boolean(stop)
  }
  const b = document.querySelector('.send-button button')
  if (!b) return false
  b.click()
  return true
})()`

/** Thinking levels have no ids of their own on the page, so they get the names the pickers already know, by position. */
export function effortIds(count: number): string[] {
  if (count < 2) return []
  if (count === 2) return ['low', 'high']
  if (count === 3) return ['low', 'medium', 'high']
  return ['minimal', 'low', 'medium', 'high', 'xhigh'].slice(-count)
}

/** Opens the model menu and reads it: the models, the thinking levels and which row is checked. Leaves the menu open. */
export const MENU_SCRIPT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const btn = document.querySelector('[data-test-id=bard-mode-menu-button]')
  if (!btn) return { ok: false }
  if (document.querySelector('[data-test-id=prompt-input]')) {
    const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await sleep(20); return ok() }
    const menus = () => [...document.querySelectorAll('[role=menu]')]
    // a menu that is on its way out still has its rows
    await until(() => !document.querySelector('[role=menu][data-closed], [role=menu][data-ending-style]'))
    if (!document.querySelector('[data-test-id^=bard-mode-option-]')) btn.click()
    if (!(await until(() => document.querySelector('[data-test-id^=bard-mode-option-]')))) return { ok: false }
    const words = (e) => [...e.querySelectorAll('span')].filter((s) => !s.children.length && !s.closest('[aria-hidden=true]')).map((s) => s.innerText.trim()).filter(Boolean)
    // name first, what it is last; a badge ("New") may stand between them
    const row = (e) => { const w = words(e); return { title: w[0] || '', note: w.length > 1 ? w[w.length - 1] : '', selected: e.getAttribute('aria-checked') === 'true' } }
    const models = [...document.querySelectorAll('[role=menuitemradio][data-test-id^=bard-mode-option-]')].map((e) => ({ id: e.getAttribute('data-test-id'), locked: /upsell/.test(e.getAttribute('data-test-id')), ...row(e) }))
    // the thinking levels are a menu of their own that opens from the last row
    const more = menus()[0].querySelector('[role=menuitem][aria-haspopup=menu]')
    if (more && menus().length < 2) more.click()
    if (more) await until(() => menus().length > 1 && menus()[1].querySelector('[role=menuitemradio]'))
    const levels = menus()[1] ? [...menus()[1].querySelectorAll('[role=menuitemradio]')].map(row) : []
    // the button says the model and, unless it is the lowest, the level after it
    const said = btn.cloneNode(true)
    for (const icon of said.querySelectorAll('[aria-hidden=true]')) icon.remove()
    return { ok: true, models, levels, current: said.textContent.trim() }
  }
  if (!document.querySelector('[data-test-id^=bard-mode-option-]')) { btn.click(); for (let i = 0; i < 20 && !document.querySelector('[data-test-id^=bard-mode-option-]'); i++) await sleep(100) }
  const rows = [...document.querySelectorAll('gem-menu-item')]
  const info = (e) => { const lines = e.innerText.split('\\n').map((s) => s.trim()).filter(Boolean); return { title: lines[0] || '', note: lines.slice(1).join(' ') } }
  const models = rows.filter((e) => /^bard-mode-option-/.test(e.getAttribute('data-test-id') || '')).map((e) => ({ id: e.getAttribute('data-test-id'), locked: /upsell/.test(e.getAttribute('data-test-id')), selected: e.classList.contains('selected'), ...info(e) }))
  const plain = rows.filter((e) => !e.getAttribute('data-test-id'))
  // the first row without an id is the heading of the thinking levels, the ones after it are the levels
  const levels = plain.slice(1).map((e) => ({ selected: e.classList.contains('selected'), ...info(e) }))
  return { ok: true, models, levels, current: (btn.innerText || '').trim() }
})()`

/** Clicks a model (by the data-test-id read from the menu) or a thinking level (by position). */
export const pickScript = (kind: 'model' | 'level', key: string | number): string => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  if (document.querySelector('[data-test-id=prompt-input]')) {
    const find = () => ${kind === 'model'
      ? `document.querySelector('[role=menuitemradio][data-test-id="' + CSS.escape(${JSON.stringify(key)}) + '"]')`
      : `[...([...document.querySelectorAll('[role=menu]')][1] || document.createElement('i')).querySelectorAll('[role=menuitemradio]')][${Number(key)}]`}
    const row = find()
    if (!row) return false
    row.click()
    // taken once the row is checked or the menu has gone
    for (let i = 0; i < 50; i++) {
      await sleep(20)
      const now = find()
      if (!now || now.getAttribute('aria-checked') === 'true') break
    }
    return 'taken'
  }
  const rows = [...document.querySelectorAll('gem-menu-item')]
  const row = ${kind === 'model'
    ? `rows.find((e) => e.getAttribute('data-test-id') === ${JSON.stringify(key)})`
    : `rows.filter((e) => !e.getAttribute('data-test-id')).slice(1)[${Number(key)}]`}
  if (!row) return false
  row.click()
  await sleep(300)
  return true
})()`

/** Closes the model menu if it is still open. */
export const CLOSE_MENU_SCRIPT = `(async () => {
  const press = (on) => on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }))
  if (document.querySelector('[data-test-id=prompt-input]')) {
    // one press closes one menu: the levels, then the models
    for (let i = 0; i < 6 && document.querySelector('[role=menu]'); i++) {
      press(document.activeElement || document.body)
      for (let k = 0; k < 10 && document.querySelector('[role=menu]'); k++) await new Promise((r) => setTimeout(r, 15))
    }
    return true
  }
  press(document)
  document.body.click()
  return true
})()`

/** Signed in? The composer is there; and the account's address when the page shows it. */
export const ACCOUNT_SCRIPT = `(() => {
  const composer = Boolean(document.querySelector('[data-test-id=prompt-input], rich-textarea .ql-editor'))
  const el = document.querySelector('a[aria-label*="@"], button[aria-label*="@"]')
  const m = el && /[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}/i.exec(el.getAttribute('aria-label') || '')
  return { composer, signIn: /accounts\\.google\\.com/.test(location.host) || Boolean(document.querySelector('a[href*="ServiceLogin"], a[href*="accounts.google.com/signin"]')), email: m ? m[0] : '' }
})()`

/** Opens the add menu and presses "upload files": the browser then reports a file chooser, which the caller fills. */
export const UPLOAD_SCRIPT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  if (document.querySelector('[data-test-id=prompt-input]')) {
    // the page keeps its file input at hand; pressing the menu row does the same thing
    const input = document.querySelector('input[type=file][multiple]')
    if (!input) return false
    input.click()
    return true
  }
  const plus = document.querySelector('.menu-button button')
  if (!plus) return false
  plus.click()
  for (let i = 0; i < 20; i++) {
    const up = document.querySelector('[data-test-id=local-images-files-uploader-button]')
    if (up) { up.click(); return true }
    await sleep(100)
  }
  return false
})()`

/** The files sitting in the message box, and how many of them are still being read by the page. */
export const ATTACHED_SCRIPT = `(() => {
  const p = [...document.querySelectorAll('uploader-file-preview, [data-test-id=attachment-tile]')]
  return { count: p.length, loading: p.filter((e) => e.querySelector('mat-progress-spinner, mat-spinner, [role=progressbar], .uploading, .loading')).length }
})()`
