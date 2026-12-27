import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { PermissionMode } from '@shared/types'
import { BROWSER_BLOCKED_TOOLS, BROWSER_READ_TOOLS, BROWSER_SAVE_TOOLS, BROWSER_SERVER, browserPrompt } from '../browser'
import { COMPUTER_ACT_TOOLS, COMPUTER_READ_TOOLS, COMPUTER_SERVER, computerPrompt } from '../computer/names'
import { JOLTY_READ_TOOLS, JOLTY_SELF_TOOLS, JOLTY_SERVER, joltyToolsPrompt } from '../jolty-tools'
import { ASK_USER_TOOL, askRule } from '../ask-user'
import { dataDir, loadSettings } from '../store'
import { JsonRpcProcess } from './jsonrpc'
import type { OneShotOpts } from './types'
import { installOpencode } from './opencode-install'
import { COPY_RULE, IMAGE_RULE, LANGUAGE_RULE, STEER_RULE } from './prompt'
import { userInstructions } from './user-instructions'
import { tr } from '@shared/i18n'

const EXE = process.platform === 'win32' ? 'opencode.exe' : 'opencode'

/** opencode.exe next to a launcher, as the npm package lays it out (the .cmd shims cannot be spawned directly). */
function nextToLauncher(dir: string): string | undefined {
  const roots = [path.join(dir, 'node_modules', 'opencode-ai', 'node_modules'), path.join(dir, 'node_modules'), path.join(dir, '..')]
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    for (const name of fs.readdirSync(root)) {
      if (!name.startsWith('opencode-') || name === 'opencode-ai') continue
      const file = path.join(root, name, 'bin', EXE)
      if (fs.existsSync(file)) return file
    }
  }
  return undefined
}

export function opencodeExecutable(): string | undefined {
  const custom = loadSettings().opencodePath
  if (custom) return fs.existsSync(custom) ? custom : undefined
  // Jolty installs OpenCode 2 here, and an older one in PATH must not win: v1 no longer has the free models
  const dirs = [path.join(os.homedir(), '.opencode', 'bin'), ...(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)]
  for (const dir of dirs) {
    const direct = path.join(dir, EXE)
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct
    if (fs.existsSync(path.join(dir, 'opencode.cmd'))) {
      const found = nextToLauncher(dir)
      if (found) return found
    }
  }
  return undefined
}

/** "1.19.4" and "opencode v2.2.0" alike: the major number, 0 when the output is unreadable. */
export function opencodeMajor(version: string | undefined): number {
  return Number(/\d+/.exec(version || '')?.[0] || 0)
}

export function opencodeVersion(exe: string): Promise<string | undefined> {
  return new Promise((resolve) => execFile(exe, ['--version'], { windowsHide: true, timeout: 10000 }, (error, stdout) => resolve(error ? undefined : String(stdout).trim())))
}

let upgrade: Promise<void> | undefined

/**
 * OpenCode 1 (the npm package, or the copy the Desktop installer leaves in PATH) lost its free models, so before an
 * OpenCode chat starts an older copy is replaced by version 2 in ~/.opencode/bin, which opencodeExecutable() prefers.
 * Once per run; a failed download leaves the old copy in use and is tried again at the next start.
 */
export function ensureOpencode2(): Promise<void> {
  upgrade ??= (async () => {
    const exe = opencodeExecutable()
    if (process.platform !== 'win32' || !exe || loadSettings().opencodePath) return
    if (opencodeMajor(await opencodeVersion(exe)) >= 2) return
    await installOpencode()
  })().catch(() => undefined)
  return upgrade
}

/** opencode asks for approvals through its own permission config, so the Jolty mode is passed in as config. */
export function opencodePermissions(mode: PermissionMode, protectSecrets = true): Record<string, 'ask' | 'allow'> {
  // "no questions" also covers folders outside the project (opencode's own auth.json, ~/.config) and its repeated-call guard
  const base: Record<string, 'ask' | 'allow'> =
    mode === 'full' ? { edit: 'allow', bash: 'allow', external_directory: 'allow', doom_loop: 'allow' } : mode === 'autoEdit' ? { edit: 'allow', bash: 'ask' } : { edit: 'ask', bash: 'ask' }
  // opencode asks before reading .env files on its own: that is the "ask before touching secret files" setting, so it follows it
  return protectSecrets ? base : { ...base, read: 'allow' }
}

type Rule = 'ask' | 'allow' | 'deny'

/** The browser's tools by name (opencode calls MCP tools `<server>_<tool>`): looking is free, acting asks in Manual mode, a file from a page asks unless nothing does. */
export function browserRules(mode: PermissionMode): Record<string, Rule> {
  const acting: Rule = mode === 'ask' || mode === 'plan' ? 'ask' : 'allow'
  return {
    [`${BROWSER_SERVER}_*`]: acting,
    ...Object.fromEntries(BROWSER_READ_TOOLS.map((t) => [`${BROWSER_SERVER}_${t}`, 'allow' as Rule])),
    ...Object.fromEntries(BROWSER_SAVE_TOOLS.map((t) => [`${BROWSER_SERVER}_${t}`, (mode === 'full' ? 'allow' : 'ask') as Rule])),
    ...Object.fromEntries(BROWSER_BLOCKED_TOOLS.map((t) => [`${BROWSER_SERVER}_${t}`, 'deny' as Rule]))
  }
}

/** Computer use: outside Manual mode every tool is allowed, because Jolty's server asks the user per application. */
function computerRules(mode: PermissionMode): Record<string, Rule> {
  const rule: Rule = mode === 'ask' ? 'ask' : 'allow'
  return Object.fromEntries([...COMPUTER_READ_TOOLS, ...COMPUTER_ACT_TOOLS].map((t) => [`${COMPUTER_SERVER}_${t}`, rule]))
}

/** Jolty's own tools: reading runs on its own outside Manual mode, acting asks there, like the browser's. */
export function joltyRules(mode: PermissionMode): Record<string, Rule> {
  const acting: Rule = mode === 'ask' || mode === 'plan' ? 'ask' : 'allow'
  return {
    [`${JOLTY_SERVER}_*`]: acting,
    ...Object.fromEntries(JOLTY_READ_TOOLS.map((t) => [`${JOLTY_SERVER}_${t}`, 'allow' as Rule])),
    // the question is itself the user's say, and the tools that change Jolty ask on their own: no approval before them, in any mode
    ...Object.fromEntries(JOLTY_SELF_TOOLS.map((t) => [`${JOLTY_SERVER}_${t}`, 'allow' as Rule]))
  }
}

/** opencode has no system prompt over ACP: the Jolty, browser and computer instructions go in as an instructions file. */
function toolInstructions(browser: boolean, computer: boolean): string {
  const file = path.join(dataDir(), 'opencode-tools.md')
  fs.writeFileSync(file, [LANGUAGE_RULE, STEER_RULE, COPY_RULE, IMAGE_RULE, askRule(`${JOLTY_SERVER}_${ASK_USER_TOOL}`), joltyToolsPrompt(), browser ? browserPrompt() : '', computer ? computerPrompt() : '', userInstructions()].filter(Boolean).join('\n\n') + '\n')
  return file
}

/**
 * The thinking levels of each model ("variants" in opencode's own words): they differ per model, some have
 * low/high/max, some five levels, some none. ACP only reports them once a model is selected, so the picker
 * reads them in one go from `opencode models --verbose`.
 */
export function opencodeVariants(): Promise<Map<string, string[]>> {
  const exe = opencodeExecutable()
  if (!exe) return Promise.reject(new Error(tr("OpenCode nu este instalat. Instalează-l din Verificare sistem sau alege opencode.exe în Setări.")))
  return new Promise((resolve, reject) => {
    execFile(exe, ['models', '--verbose'], { windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, OPENCODE_CONFIG_CONTENT: '{"autoupdate":false}' } }, (error, stdout) => {
      if (error) return reject(error)
      const out = new Map<string, string[]>()
      // each model is its id on a line of its own, then its JSON
      const parts = stdout.split(/^(\S+\/\S+)\r?\n/m)
      for (let i = 1; i < parts.length; i += 2) {
        try { out.set(parts[i], Object.keys(JSON.parse(parts[i + 1]).variants || {})) } catch { /* a model with unreadable details just has no levels */ }
      }
      resolve(out)
    })
  })
}

/**
 * One question to one OpenCode model, no tools: for the composer's "Improve message". OpenCode has no ACP call for a
 * single answer without a chat, so `opencode run` does it and the session it leaves behind is deleted again.
 */
export async function opencodeOnce(prompt: string, model: string, opts: OneShotOpts = {}): Promise<string> {
  await ensureOpencode2()
  const exe = opencodeExecutable()
  if (!exe) return Promise.reject(new Error(tr("OpenCode nu este instalat. Instalează-l din Verificare sistem sau alege opencode.exe în Setări.")))
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !/^(CLAUDECODE|CLAUDE_.*|ANTHROPIC_.*|CODEX_.*|OPENAI_.*|ELECTRON_RUN_AS_NODE)$/i.test(key)) env[key] = value
  // the user's ~/.claude rules and memory are for coding agents, they would leak into the rewrite
  env.OPENCODE_DISABLE_CLAUDE_CODE = '1'
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ autoupdate: false, permission: opts.sealed ? { '*': 'deny' } : { edit: 'deny', bash: 'deny', webfetch: 'deny' } })
  return new Promise((resolve, reject) => {
    // OpenCode 2 dropped `--dir`: the same thing is the working directory of the command
    // Windows takes about 32,000 characters on a command line: a longer question goes in through stdin, which `run` adds to the message
    const long = prompt.length > 20000
    const child = execFile(exe, ['run', '-m', opts.effort ? `${model}#${opts.effort}` : model, '--format', 'json', long ? 'Answer the request that follows.' : prompt], { cwd: os.tmpdir(), windowsHide: true, timeout: opts.timeoutMs ?? 120000, signal: opts.signal, maxBuffer: 16 * 1024 * 1024, env }, (error, stdout) => {
      let text = ''
      let session = ''
      let failure = ''
      const spent = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
      for (const line of String(stdout).split(/\r?\n/)) {
        try {
          const event = JSON.parse(line)
          session = session || event.sessionID || ''
          if (event.type === 'text' && typeof event.part?.text === 'string') text += event.part.text
          const used = event.type === 'step_finish' ? event.part?.tokens : undefined
          if (used) {
            spent.inputTokens += used.input || 0
            spent.outputTokens += (used.output || 0) + (used.reasoning || 0)
            spent.cacheReadTokens += used.cache?.read || 0
            spent.cacheWriteTokens += used.cache?.write || 0
          }
          if (event.type === 'error') failure = event.error?.data?.message || event.error?.message || JSON.stringify(event.error || event).slice(0, 200)
        } catch { /* not an event line */ }
      }
      if (session) execFile(exe, ['session', 'delete', session], { windowsHide: true, timeout: 30000, env }, () => undefined)
      if (spent.inputTokens || spent.outputTokens) opts.usage?.(spent)
      if (text.trim() && !opts.signal?.aborted) return resolve(text.trim())
      reject(new Error(failure || error?.message || tr("descrierea nu a primit răspuns")))
    })
    // `opencode run` reads a piped stdin to the end before it starts: with the pipe left open it waits for ever
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(long ? prompt : undefined)
  })
}

/**
 * Connectors that are off, for OpenCode's configuration: a later layer replaces a server's whole entry, and a bare `disabled` is not a valid
 * one (checked on 2.2.1), so each gets a complete entry that leads nowhere. The user's file, and the keys in it, are not touched or copied.
 */
export const opencodeOff = (names: string[]): Record<string, unknown> =>
  names.length ? { mcp: { servers: Object.fromEntries(names.map((n) => [n, { type: 'remote', url: 'http://127.0.0.1:9/', disabled: true }])) } } : {}

export function launchOpencode(mode: PermissionMode = 'ask', browser = false, computer = false, mcpOff: string[] = []): JsonRpcProcess {
  const exe = opencodeExecutable()
  if (!exe) throw new Error(tr("OpenCode nu este instalat. Instalează-l din Verificare sistem sau alege opencode.exe în Setări."))
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(CLAUDECODE|CLAUDE_.*|ANTHROPIC_.*|CODEX_.*|OPENAI_.*|ELECTRON_RUN_AS_NODE)$/i.test(key)) env[key] = value
  }
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    permission: { ...opencodePermissions(mode, loadSettings().protectSecretFiles !== false), ...(browser ? browserRules(mode) : {}), ...(computer ? computerRules(mode) : {}), ...joltyRules(mode) },
    instructions: [toolInstructions(browser, computer)],
    ...opencodeOff(mcpOff),
    autoupdate: false
  })
  return new JsonRpcProcess(exe, ['acp'], env, { jsonrpc: true, label: 'OpenCode' })
}
