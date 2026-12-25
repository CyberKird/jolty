// Gemini through the user's own signed-in gemini.google.com, driven in the Jolty browser: the subscription (Google AI
// Pro and the like) is used as it is, with no API key and no Gemini CLI. A chat here is a chat there: the page does the
// thinking, Jolty types, reads the answer as it grows and shows it like any other model. It has no tools of its own and
// no files of the project; when the chat has the browser or the PC switched on, it asks for those tools in plain text
// and Jolty runs them (gemini-tools.ts), so it can act like the other models.
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { tr } from '@shared/i18n'
import type { AccountStatus, Attachment, ChatItem, ExternalSession, ModelOption, PermissionDecision, PermissionMode, Profile, RateLimitSnapshot, SessionMeta } from '@shared/types'
import type { EngineDriver, EngineHost, EngineSession, OneShotOpts } from './types'
import { claudeToolTitle, truncate } from './format'
import { callTool, imageFiles, listTools, MAX_STEPS, resultMessage, splitReply, toolsPrompt, type ToolCall, type ToolDefLite, type ToolOutcome, type ToolSet } from './gemini-tools'
import { geminiOnce } from './gemini-once'
import { MID_RUN_NOTE } from './prompt'
import { ACCOUNT_SCRIPT, ATTACHED_SCRIPT, CLOSE_MENU_SCRIPT, MENU_SCRIPT, PAGE_LIB, SEND_SCRIPT, STATE_SCRIPT, STOP_SCRIPT, UPLOAD_SCRIPT, isFresh, nextScript, pace, pickScript, quietNeeded, readScript, typeScript, type PageState } from './gemini-page'

export const GEMINI_URL = 'https://gemini.google.com/app'
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** The page as the session needs it: run a script in it, hand it files, close it. Tests bring their own. */
export interface GeminiPage {
  eval<T = unknown>(script: string): Promise<T>
  upload(trigger: string, files: string[]): Promise<void>
  dispose(): Promise<void>
  /** false once the tab is gone (the user closed it, the browser quit): the next message opens another */
  alive?(): boolean
}

/** The tool groups a chat can switch on (the browser, the PC) and the few things the loop needs from the app around it. */
export interface GeminiTools {
  /** the groups this chat has switched on */
  sets(meta: SessionMeta): ToolSet[]
  /** "site" asks once per site before acting on a page, "free" never asks */
  siteTrust(): string
  /** a new message of the user: groups that keep a budget per chat start it over */
  newTurn?(sid: string): void
  /** Stop: what is under way ends at once */
  interrupt?(sid: string): void
  /** tools in a row before the loop stops (tests lower it) */
  maxSteps?: number
}

export interface Catalog {
  at: number
  models: ModelOption[]
}

/** What the last look at the page said about the sign-in. */
export interface SeenAccount {
  profileId: string
  at: number
  loggedIn: boolean
  email?: string
}

export interface GeminiBrowser {
  open(key: string, url: string): Promise<GeminiPage>
  /** whether a tab can open behind the user's back: the browser is there already and does not come to the front for it */
  quiet?(): boolean
  /** the last model list read from the page, kept between runs: the only thing listing models looks at */
  catalog?: { read(): Catalog | undefined; write(c: Catalog): void }
  /** the last known sign-in, kept between runs: what a page shows without opening Gemini */
  account?: { read(): SeenAccount | undefined; write(a: SeenAccount): void }
}

interface MenuRead {
  ok: boolean
  models?: { id: string; title: string; note: string; locked: boolean; selected?: boolean }[]
  levels?: { title: string; note: string; selected?: boolean }[]
  current?: string
}

/** Thinking levels have no ids of their own on the page, so they get the names the pickers already know, by position. */
export function effortIds(count: number): string[] {
  if (count < 2) return []
  if (count === 2) return ['low', 'high']
  if (count === 3) return ['low', 'medium', 'high']
  return ['minimal', 'low', 'medium', 'high', 'xhigh'].slice(-count)
}

/** The model menu as the picker's list: locked rows (upsells for a plan the user does not have) are left out. */
export function parseMenu(menu: MenuRead): ModelOption[] {
  if (!menu.ok) return []
  const efforts = effortIds(menu.levels?.length ?? 0)
  const models = (menu.models ?? []).filter((m) => !m.locked && m.title)
  const current = Math.max(0, models.findIndex((m) => m.selected))
  const named = Boolean(menu.current) && models.some((m) => m.selected && m.note && menu.current!.startsWith(m.note))
  const level = menu.levels?.findIndex((l) => l.selected) ?? -1
  return models.map((m, i): ModelOption => {
    // the menu names a row by what it is for ("Fast answers") and gives the model under it ("3.6 Flash"), or the other way round: the row shows the model's name, the other line is its hover note
    // (a name without a number, "Helium", is known by the button of the menu, which shows the model that is on)
    const swap = Boolean(m.note) && !/\d/.test(m.title) && (/\d/.test(m.note) || (named && !/\s/.test(m.note)))
    return {
    id: m.title, label: swap ? m.note : m.title, tip: (swap ? m.title : m.note) || undefined, isDefault: i === current, vision: true,
    ...(efforts.length ? { efforts, defaultEffort: efforts[level >= 0 ? level : Math.floor((efforts.length - 1) / 2)] } : {})
    }
  })
}

/** Gemini does not report tokens: about four characters make one, enough for the usage page to move. */
const roughTokens = (s: string): number => Math.ceil(s.length / 4)

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' }

/** Attachments as files on disk (the page takes files, not bytes), in a folder of their own. */
function writeFiles(items: Attachment[]): { dir: string; files: string[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-gemini-'))
  try {
    const files = items.map((a, i) => {
      const ext = path.extname(a.name || '') || (EXT[a.mime] ? '.' + EXT[a.mime] : '')
      const file = path.join(dir, `file-${i + 1}${ext}`)
      if (a.data) fs.writeFileSync(file, Buffer.from(a.data, 'base64'))
      else if (a.path) fs.copyFileSync(a.path, file)
      else throw new Error('attachment without data')
      return file
    })
    return { dir, files }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/** a list older than this is read again the next time a Gemini page is open for something else */
const CATALOG_MS = 12 * 3600_000

const catalogStale = (browser: GeminiBrowser): boolean => Boolean(browser.catalog) && Date.now() - (browser.catalog?.read()?.at ?? 0) >= CATALOG_MS

function keepCatalog(browser: GeminiBrowser, menu: MenuRead): void {
  const models = parseMenu(menu)
  if (models.length) browser.catalog?.write({ at: Date.now(), models })
}

/** the address of a chat that has begun, not the empty page a new one starts on */
const CHAT_URL = /\/app\/[0-9a-f]+/i

/** a tab opened ahead of a message that never came is closed again after this long */
const UNUSED_MS = 10 * 60_000
/** when an answer that is over is read again: the page loads what draws its first formula or code block only then, and redraws */
const REREAD_MS = [700, 2000, 5000]

const LOGIN_MESSAGE = (): string => tr("Nu ești conectat la Google în browserul Jolty. Deschide gemini.google.com acolo, conectează-te cu abonamentul tău și încearcă din nou.")

export class GeminiWebSession implements EngineSession {
  private key: string
  private page?: GeminiPage
  private opening?: Promise<GeminiPage>
  private busy = false
  private cancelled = false
  private closed = false
  /** how often Stop was pressed: a message still waiting for the stopped turn to wind down does not go out after another Stop */
  private stops = 0
  /** what the user wrote while Gemini worked: it goes with the next tool result, or right after the answer being written */
  private held: { text: string; images: Attachment[]; id?: string }[] = []
  /** the page of this tab has shown its message box and, for a chat that goes on, what was said in it */
  private settledIn = false
  /** the model and level the page is on, so a message only touches the menu when the chat's choice changed */
  private applied: { model?: string; effort?: string } = {}
  /** tool groups the model has been told about, so the instructions go once */
  private announced = new Set<string>()
  private defs = new Map<string, ToolDefLite[]>()
  /** the site the browser tools are on now, and the ones the user said yes to for this chat */
  private site?: string
  private trusted = new Set<string>()
  private pending = new Map<string, { resolve: (d: PermissionDecision) => void; site?: string }>()
  /** the tab being made ready while the user still writes */
  private preparing?: Promise<boolean>
  private unused?: ReturnType<typeof setTimeout>
  /** ends the wait for the page at once when the user presses Stop */
  private wake?: () => void
  /** the press on the page's stop button: false when there was none yet */
  private halting?: Promise<boolean>
  private rereads = new Set<ReturnType<typeof setTimeout>>()

  constructor(readonly meta: SessionMeta, private profile: Profile, private host: EngineHost, private browser: GeminiBrowser, private tools?: GeminiTools) {
    this.key = `gemini-web-${meta.id}`
  }

  private async tab(): Promise<GeminiPage> {
    if (this.closed) throw new Error(tr("Conversația Gemini este închisă."))
    if (this.page) {
      if (this.page.alive?.() !== false) return this.page
      // the user closed the tab: what is left of it goes, and the chat comes back in a new one
      const gone = this.page
      this.page = undefined
      await gone.dispose().catch(() => undefined)
    }
    this.opening ??= this.browser.open(this.key, this.meta.engineSessionId || GEMINI_URL).then(async (page) => {
      if (this.closed) {
        await page.dispose().catch(() => undefined)
        throw new Error(tr("Conversația Gemini este închisă."))
      }
      this.page = page
      this.settledIn = false
      // a new conversation there has not been told about the tools
      if (!this.meta.engineSessionId) this.announced.clear()
      this.applied = {}
      return page
    }).finally(() => {
      this.opening = undefined
    })
    return this.opening
  }

  /**
   * Opens the chat's page while the user writes the first message, so sending it does not wait for the page to load. Only when the
   * browser is open already, the account is known to be signed in, and a tab opens without coming to the front. Tells the chat nothing.
   */
  prepare(): Promise<boolean> {
    const seen = this.browser.account?.read()
    if (this.closed || this.busy || (this.page && this.page.alive?.() !== false) || !this.browser.quiet?.() || seen?.profileId !== this.profile.id || !seen.loggedIn) return Promise.resolve(false)
    this.preparing ??= (async () => {
      try {
        const page = await this.tab()
        await this.ready(page)
        await this.choose(page)
        if (!this.busy) this.unused = setTimeout(() => void this.drop(), UNUSED_MS)
        return true
      } catch {
        // the message itself will say what is wrong
        await this.drop()
        return false
      } finally {
        this.preparing = undefined
      }
    })()
    return this.preparing
  }

  /** Closes the tab; the next message opens another. */
  private async drop(): Promise<void> {
    const page = this.page
    this.page = undefined
    await page?.dispose().catch(() => undefined)
  }

  /** The page is ready when the message box is there; a sign-in page instead means the login is gone. */
  private async ready(page: GeminiPage): Promise<void> {
    await page.eval(PAGE_LIB)
    const start = Date.now()
    for (;;) {
      const a = await page.eval<{ composer: boolean; signIn: boolean; email?: string }>(ACCOUNT_SCRIPT)
      if (a.composer) {
        this.browser.account?.write({ profileId: this.profile.id, at: Date.now(), loggedIn: true, email: a.email || undefined })
        break
      }
      const waited = Date.now() - start
      if (a.signIn && waited > 1000) {
        this.browser.account?.write({ profileId: this.profile.id, at: Date.now(), loggedIn: false })
        throw new Error(LOGIN_MESSAGE())
      }
      if (waited > 10_000) throw new Error(LOGIN_MESSAGE())
      await sleep(50)
    }
    if (this.settledIn || !CHAT_URL.test(this.meta.engineSessionId ?? '')) return
    // The message box of an old chat is there before the chat itself: an answer from before that arrives after the
    // message was sent would be taken for the answer to it.
    for (let i = 0; i < 160; i++) {
      const st = await page.eval<PageState | null>(STATE_SCRIPT)
      if (!st || st.responses > 0 || !CHAT_URL.test(st.url)) break
      await sleep(50)
    }
    this.settledIn = true
  }

  /** Model and thinking level of the chat, put on the page before the message. */
  private async choose(page: GeminiPage): Promise<void> {
    const { model, effort } = this.meta
    const same = (!model && !effort) || (model === this.applied.model && effort === this.applied.effort)
    const stale = catalogStale(this.browser)
    if (same && !stale) return
    const menu = await page.eval<MenuRead>(MENU_SCRIPT)
    if (stale) keepCatalog(this.browser, menu)
    if (same) {
      await page.eval(CLOSE_MENU_SCRIPT)
      return
    }
    if (menu.ok) {
      if (model && model !== this.applied.model) {
        const row = menu.models?.find((m) => m.title === model && !m.locked)
        if (row) {
          // choosing a model closes the menu: opening it again shows the levels of the new model
          if (!row.selected && (await page.eval(pickScript('model', row.id))) !== 'taken') await sleep(400)
        }
      }
      if (effort && effort !== this.applied.effort) {
        const again = await page.eval<MenuRead>(MENU_SCRIPT)
        const index = effortIds(again.levels?.length ?? 0).indexOf(effort)
        if (index >= 0 && !again.levels![index].selected) await page.eval(pickScript('level', index))
      }
    }
    await page.eval(CLOSE_MENU_SCRIPT)
    this.applied = { model, effort }
  }

  private async attach(page: GeminiPage, items: Attachment[]): Promise<() => void> {
    const { dir, files } = writeFiles(items)
    try {
      // files a stopped message left in the box are there already
      const there = (await page.eval<{ count: number }>(ATTACHED_SCRIPT)).count
      await page.upload(UPLOAD_SCRIPT, files)
      // sending before the page has read the files would send the message without them
      for (const end = Date.now() + 300_000; Date.now() < end; ) {
        const a = await page.eval<{ count: number; loading: number }>(ATTACHED_SCRIPT)
        if (a.count >= there + items.length && a.loading === 0) break
        await sleep(80)
      }
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw new Error(tr("Nu am putut atașa fișierele în Gemini: {why}", { why: e instanceof Error ? e.message : String(e) }))
    }
    return () => fs.rmSync(dir, { recursive: true, force: true })
  }

  /** The tool groups switched on for this chat, with the tools each one offers. */
  private async activeSets(): Promise<{ set: ToolSet; defs: ToolDefLite[] }[]> {
    const out: { set: ToolSet; defs: ToolDefLite[] }[] = []
    for (const set of this.tools?.sets(this.meta) ?? []) {
      let defs = this.defs.get(set.server)
      if (!defs) {
        defs = (await listTools(set, this.meta.id)).filter((d) => set.expose(d.name))
        if (defs.length) this.defs.set(set.server, defs)
      }
      if (defs.length) out.push({ set, defs })
    }
    return out
  }

  async send(text: string, images: Attachment[] = [], clientId?: string): Promise<void> {
    const stops = this.stops
    while (this.cancelled && this.busy && !this.closed && stops === this.stops) await sleep(100)
    this.held.push({ text, images, id: clientId })
    if (this.busy || stops !== this.stops) return
    this.busy = true
    this.cancelled = false
    this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'running' })
    try {
      await this.preparing
      clearTimeout(this.unused)
      const page = await this.tab()
      await this.ready(page)
      await this.choose(page)
      this.tools?.newTurn?.(this.meta.id)
      const sets = await this.activeSets()
      const owner = (name: string): ToolSet | undefined => sets.find(({ set, defs }) => set.expose(name) && defs.some((d) => d.name === name))?.set
      const fresh = sets.filter(({ set }) => !this.announced.has(set.server))
      const first = this.takeHeld()!
      let asked = first.text
      let message = fresh.length ? `${toolsPrompt(fresh)}\n\n${asked}` : asked
      for (const { set } of fresh) this.announced.add(set.server)
      let files = first.images
      let said = ''
      for (let step = 0; ; step++) {
        const raw = await this.exchange(page, message, files, sets.length ? owner : undefined)
        said += raw
        if (this.cancelled) return
        const call = sets.length ? splitReply(raw, (n) => Boolean(owner(n))).call : undefined
        const limit = Boolean(call) && step >= (this.tools?.maxSteps ?? MAX_STEPS)
        if (limit) {
          this.host.emit({ type: 'item', sessionId: this.meta.id, item: { kind: 'notice', id: randomUUID(), level: 'warn', text: tr("Gemini a folosit {n} unelte la rând. M-am oprit; scrie «continuă» dacă vrei să meargă mai departe.", { n: this.tools?.maxSteps ?? MAX_STEPS }) } })
        }
        if (!call || limit) {
          // the answer is written: what the user wrote meanwhile is the next message, without the chat going quiet in between
          const next = this.takeHeld()
          if (!next) break
          message = next.text
          files = next.images
          asked += next.text
          step = -1
          continue
        }
        const outcome = await this.runTool(owner(call.tool)!, call)
        if (this.cancelled) return
        message = resultMessage(call.tool, outcome)
        files = imageFiles(outcome.images, 'tool')
        // the step is done: what the user wrote meanwhile goes along with its result
        const more = this.takeHeld()
        if (more) {
          message += `\n\n${MID_RUN_NOTE}\n\n${more.text}`
          files = [...files, ...more.images]
          asked += more.text
        }
      }
      this.host.recordUsage({
        profileId: this.profile.id, engine: 'gemini', model: this.meta.model || 'Gemini',
        inputTokens: roughTokens(asked), outputTokens: roughTokens(said), cacheReadTokens: 0, cacheWriteTokens: 0, ts: Date.now(), sessionId: this.meta.id
      })
      this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'idle' })
    } catch (err) {
      if (this.cancelled) return
      const error = err instanceof Error ? err.message : String(err)
      if (!this.closed) this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'error', error })
      throw err
    } finally {
      this.busy = false
      if (this.cancelled && !this.closed) this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'idle' })
    }
  }

  /** Everything the user has written and Gemini has not seen, as one message. */
  private takeHeld(): { text: string; images: Attachment[] } | undefined {
    const all = this.held.splice(0)
    // it goes into the page's message box right after this
    for (const { id } of all) if (id) this.host.emit({ type: 'delivery', sessionId: this.meta.id, itemId: id, state: 'read' })
    return all.length ? { text: all.map((h) => h.text).join('\n\n'), images: all.flatMap((h) => h.images) } : undefined
  }

  /** One message to the page and the answer to it (the raw markdown, tool block included). */
  private async exchange(page: GeminiPage, text: string, files: Attachment[], owner?: (name: string) => ToolSet | undefined): Promise<string> {
    let cleanup: (() => void) | undefined
    try {
      if (files.length) cleanup = await this.attach(page, files)
      const before = await page.eval<PageState>(STATE_SCRIPT)
      const typed = await page.eval<{ ok: boolean; why?: string; quick?: boolean }>(typeScript(text))
      if (!typed.ok) throw new Error(typed.why || 'no message box')
      let sent = false
      for (let i = 0; i < (typed.quick ? 300 : 60) && !sent; i++) {
        // the old page needs a moment after typing before its button means it
        if (!typed.quick) await sleep(i ? 150 : 300)
        else if (i) await sleep(30)
        if (this.cancelled) {
          // stopped before it went out: it goes along with the next message, as its files do, which are in the box
          this.held.unshift({ text, images: [] })
          return ''
        }
        sent = (await page.eval<{ ok: boolean }>(SEND_SCRIPT)).ok
      }
      if (!sent) throw new Error(tr("Gemini nu a primit mesajul (butonul de trimitere nu s-a activat)."))
      const at = Date.now()
      const raw = await this.follow(page, before, owner)
      // Stop pressed as the message left found no stop button yet: Gemini would go on writing for nobody
      while (this.cancelled && !this.closed && Date.now() - at < 1500) {
        if (await this.halting) break
        await sleep(50)
        this.halting = page.eval<boolean>(STOP_SCRIPT).catch(() => true)
      }
      return raw
    } finally {
      cleanup?.()
    }
  }

  /** Runs one tool the model asked for: shown in the chat like any tool, asked first when the mode and the tool call for it. */
  private async runTool(set: ToolSet, call: ToolCall): Promise<ToolOutcome> {
    const id = randomUUID()
    const name = `mcp__${set.server}__${call.tool}`
    const base = { kind: 'tool' as const, id, name, title: claudeToolTitle(name, call.args), input: call.args }
    this.host.emit({ type: 'item', sessionId: this.meta.id, item: { ...base, status: 'running' } })
    if (!(await this.allowed(set, call, base.title))) {
      this.host.emit({ type: 'item', sessionId: this.meta.id, item: { ...base, status: 'error', output: tr("Refuzat.") } })
      return { text: 'The user did not allow this action. Do not try it again; tell the user what you wanted to do and ask.', images: [], error: true }
    }
    const out = await callTool(set, this.meta.id, call)
    const host = /Page URL:\s*https?:\/\/([^\s/:?#]+)/i.exec(out.text)?.[1]?.toLowerCase()
    if (host) this.site = host
    this.host.emit({
      type: 'item', sessionId: this.meta.id,
      item: { ...base, status: out.error ? 'error' : 'done', output: truncate(out.text), ...(out.images.length ? { images: out.images.map((im) => `data:${im.mime};base64,${im.data}`) } : {}) }
    })
    return out
  }

  /** Same rules as for Claude: looking is free outside Manual mode, acting on a page is asked once per site, the rest one by one. */
  private async allowed(set: ToolSet, call: ToolCall, title: string): Promise<boolean> {
    const kind = set.kind(call.tool)
    if (kind === 'blocked') return false
    if (kind === 'asks') return true
    const mode = this.meta.permissionMode
    if (mode !== 'ask') {
      if (kind === 'read' || kind === 'self' || mode === 'full') return true
      if (kind === 'act') {
        if (this.tools?.siteTrust() === 'free') return true
        if (this.site && this.trusted.has(this.site)) return true
      }
    }
    const site = kind === 'act' ? this.site : undefined
    const id = randomUUID()
    this.host.emit({
      type: 'permission', sessionId: this.meta.id,
      request: { id, toolName: `mcp__${set.server}__${call.tool}`, title, detail: truncate(JSON.stringify(call.args, null, 2), 4000), canAllowForSession: Boolean(site), sessionLabel: site ? tr("Mereu pe {site}", { site }) : undefined }
    })
    const decision = await new Promise<PermissionDecision>((resolve) => this.pending.set(id, { resolve, site }))
    return decision !== 'deny'
  }

  /** Reads the new answer while it grows, shows it (without the tool block), and returns the final markdown. */
  private async follow(page: GeminiPage, before: PageState, owner?: (name: string) => ToolSet | undefined): Promise<string> {
    const id = randomUUID()
    let started = Date.now()
    const stopped = new Promise<undefined>((r) => (this.wake = () => r(undefined)))
    let shown = ''
    let raw = ''
    let changed = Date.now()
    let last: PageState
    let version = -1
    let wait = 500
    let lost = 0
    for (;;) {
      if (this.cancelled || this.closed) return raw
      // the page answers as soon as something on it changes, so words show when they are written and the end is seen when it comes
      const st = await Promise.race([page.eval<PageState | null>(nextScript(version, wait)), stopped])
      if (this.cancelled || this.closed) return raw
      if (!st) {
        // the page was loaded again (it does that itself after an update): it shows the same chat once it is back
        lost ||= Date.now()
        if (Date.now() - lost > 90_000) throw new Error(tr("Gemini nu a răspuns în 90 de secunde. Verifică fereastra browserului Jolty."))
        await page.eval(PAGE_LIB)
        version = -1
        // its answers take a moment to be back
        started = Date.now()
        await sleep(200)
        continue
      }
      last = st
      lost = 0
      version = st.version ?? -1
      wait = 500
      if (isFresh(st, before)) {
        // the quiet time runs from the last change of the whole reply, also while a tool block (not shown) grows
        if (st.markdown !== raw) {
          raw = st.markdown
          changed = Date.now()
        }
        const reply = owner ? splitReply(raw, (n) => Boolean(owner(n))) : { text: raw }
        const visible = reply.text
        if (visible !== shown) {
          if (visible.startsWith(shown) && visible.length > shown.length) this.host.emit({ type: 'delta', sessionId: this.meta.id, itemId: id, kind: 'assistant', delta: visible.slice(shown.length) })
          // a rewrite of earlier text is not streamed: the final item below replaces what was shown
          shown = visible
        }
        // a whole tool block is there to be run; formulas and code may still be redrawn, plain words are not
        const settled = reply.call ? 150 : /[`$\\]/.test(raw) ? 900 : 250
        const left = quietNeeded(st, 900, 3500, settled) - (Date.now() - changed)
        if (left <= 0) break
        wait = Math.min(500, left)
      } else if (Date.now() - started > 90000) {
        throw new Error(tr("Gemini nu a răspuns în 90 de secunde. Verifică fereastra browserului Jolty."))
      }
      const nap = Math.min(pace(raw.length), wait)
      await sleep(nap)
      wait = Math.max(1, wait - nap)
    }
    if (shown) {
      this.host.emit({ type: 'item', sessionId: this.meta.id, item: { kind: 'assistant', id, text: shown } as ChatItem })
      if (last.status === 'settled' && last.id) this.reread(page, last.id, id, raw, owner)
    }
    // the address of the chat on gemini.google.com is what brings the conversation back after a restart
    if (CHAT_URL.test(last.url) && this.meta.engineSessionId !== last.url) {
      this.meta.engineSessionId = last.url
      this.host.emit({ type: 'meta', sessionId: this.meta.id, meta: this.meta })
    }
    return raw
  }

  /** Looks at a finished answer a few more times, while the chat already goes on: a formula drawn late takes the place of its bare letters. */
  private reread(page: GeminiPage, turn: string, itemId: string, raw: string, owner?: (name: string) => ToolSet | undefined): void {
    for (const ms of REREAD_MS) {
      const timer = setTimeout(() => {
        this.rereads.delete(timer)
        if (this.closed || this.page !== page) return
        void page.eval<string>(readScript(turn)).then((now) => {
          if (typeof now !== 'string' || !now.trim() || now === raw || this.closed) return
          raw = now
          const text = owner ? splitReply(now, (n) => Boolean(owner(n))).text : now
          if (text) this.host.emit({ type: 'item', sessionId: this.meta.id, item: { kind: 'assistant', id: itemId, text } as ChatItem, late: true })
        }).catch(() => undefined)
      }, ms)
      this.rereads.add(timer)
    }
  }

  private denyAll(): void {
    for (const [id, p] of this.pending) {
      this.pending.delete(id)
      this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId: id })
      p.resolve('deny')
    }
  }

  takeBack(): void {
    this.held.pop()
  }

  async interrupt(): Promise<void> {
    this.stops++
    this.cancelled = true
    this.wake?.()
    this.denyAll()
    this.tools?.interrupt?.(this.meta.id)
    this.halting = this.page?.eval<boolean>(STOP_SCRIPT).catch(() => true)
    await this.halting
  }

  async setModel(model: string): Promise<void> {
    if (this.busy) throw new Error(tr("Oprește răspunsul Gemini înainte să schimbi modelul."))
    this.meta.model = model || undefined
  }

  async setEffort(effort: string): Promise<void> {
    this.meta.effort = effort || undefined
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    this.meta.permissionMode = mode
  }

  async setBrowser(): Promise<void> {
    // the switch lives in meta.browser: each message looks at it
  }

  async setComputer(): Promise<void> {
    // same for meta.computer
  }

  async compact(): Promise<void> {
    throw new Error(tr("Gemini își gestionează singur contextul conversației."))
  }

  async rewind(): Promise<never> {
    throw new Error(tr("Gemini nu lucrează pe fișierele proiectului, deci nu are ce să dea înapoi."))
  }

  respond(requestId: string, decision: PermissionDecision): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId })
    if (decision === 'allowSession' && p.site) this.trusted.add(p.site)
    p.resolve(decision)
  }

  async close(): Promise<void> {
    this.closed = true
    clearTimeout(this.unused)
    for (const t of this.rereads) clearTimeout(t)
    this.rereads.clear()
    await this.interrupt()
    const page = this.page
    this.page = undefined
    await page?.dispose()
  }
}

export class GeminiWebDriver implements EngineDriver {
  private sessions = new Set<EngineSession>()
  constructor(private browser: GeminiBrowser, private tools?: GeminiTools) {}

  createSession(profile: Profile, meta: SessionMeta, host: EngineHost): EngineSession {
    const session = new GeminiWebSession(meta, profile, host, this.browser, this.tools)
    this.sessions.add(session)
    return session
  }

  /** Opens gemini.google.com for a moment, in a tab of its own. */
  private async look<T>(run: (page: GeminiPage) => Promise<T>): Promise<T> {
    const page = await this.browser.open(`gemini-web-probe-${randomUUID().slice(0, 8)}`, GEMINI_URL)
    try {
      await page.eval(PAGE_LIB)
      for (let i = 0; i < 40; i++) {
        const a = await page.eval<{ composer: boolean; signIn: boolean }>(ACCOUNT_SCRIPT)
        if (a.composer || (a.signIn && i > 4)) break
        await sleep(200)
      }
      return await run(page)
    } finally {
      await page.dispose()
    }
  }

  /** What the last look found (a check, a sign-in, a message in a chat). Pages ask this on their own, so it never opens a tab. */
  async status(profile: Profile): Promise<AccountStatus> {
    const seen = this.browser.account?.read()
    if (seen?.profileId !== profile.id) return { profileId: profile.id, loggedIn: false, checkedAt: 0 }
    return { ...this.told(profile, seen.loggedIn, seen.email), checkedAt: seen.at }
  }

  private told(profile: Profile, loggedIn: boolean, email?: string): AccountStatus {
    return loggedIn
      ? { profileId: profile.id, loggedIn, email: email || undefined, detail: tr("Abonamentul tău Gemini din browserul Jolty") }
      : { profileId: profile.id, loggedIn, error: LOGIN_MESSAGE() }
  }

  /** Looks at the page itself, in a tab that opens for a moment: only when the user asked for it. */
  async check(profile: Profile): Promise<AccountStatus> {
    try {
      return await this.look(async (page) => {
        const a = await page.eval<{ composer: boolean; email: string }>(ACCOUNT_SCRIPT)
        if (a.composer && catalogStale(this.browser)) {
          const menu = await page.eval<MenuRead>(MENU_SCRIPT).catch(() => undefined)
          if (menu) keepCatalog(this.browser, menu)
        }
        this.browser.account?.write({ profileId: profile.id, at: Date.now(), loggedIn: a.composer, email: a.email || undefined })
        return this.told(profile, a.composer, a.email)
      })
    } catch (e) {
      return { profileId: profile.id, loggedIn: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  /** Sign-in happens on Google's own page in the Jolty browser window; this opens it and waits for the answer. */
  async login(profile: Profile): Promise<AccountStatus> {
    const page = await this.browser.open(`gemini-web-login-${randomUUID().slice(0, 8)}`, GEMINI_URL)
    try {
      const end = Date.now() + 5 * 60_000
      while (Date.now() < end) {
        const a = await page.eval<{ composer: boolean }>(ACCOUNT_SCRIPT).catch(() => ({ composer: false }))
        if (a.composer) return this.check(profile)
        await sleep(2000)
      }
    } finally {
      await page.dispose()
    }
    return { profileId: profile.id, loggedIn: false, error: LOGIN_MESSAGE() }
  }

  async logout(): Promise<AccountStatus> {
    throw new Error(tr("Deconectarea se face din contul tău Google, în browser."))
  }

  /** The list as it was last read from a page that was open anyway (keepCatalog). Asking for it never opens a tab: list_models, the
   *  model picker and the checks in the background all come here, and a Gemini window jumping up for them is nothing the user asked for. */
  async models(): Promise<ModelOption[]> {
    return this.browser.catalog?.read()?.models ?? []
  }

  async externalSessions(): Promise<ExternalSession[]> {
    return []
  }

  /** One question and one answer in a tab of its own (ask_model); `files` may be anything the Gemini page takes. */
  async describe(_profile: Profile, files: Attachment[], prompt: string, model?: string, opts: OneShotOpts = {}): Promise<string> {
    return geminiOnce(this.browser, prompt, files, model, opts.timeoutMs ? { cap: opts.timeoutMs } : {}, opts.signal)
  }

  async history(): Promise<ChatItem[]> {
    return []
  }

  async limits(): Promise<RateLimitSnapshot | undefined> {
    return undefined
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.sessions].map((s) => s.close().catch(() => undefined)))
    this.sessions.clear()
  }
}
