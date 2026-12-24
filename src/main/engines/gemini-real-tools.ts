// The tool groups Gemini can use in a chat: the Jolty browser and the PC, the same servers Claude and Codex reach over
// MCP, called here in the app itself (the page cannot speak MCP, so gemini-tools.ts carries the requests in text).
import { BROWSER_ACT_TOOLS, BROWSER_BLOCKED_TOOLS, BROWSER_READ_TOOLS, BROWSER_RULES, BROWSER_SAVE_TOOLS, BROWSER_SERVER } from '../browser'
import { COMPUTER_ACT_TOOLS, COMPUTER_READ_TOOLS, COMPUTER_RULES, COMPUTER_SERVER } from '../computer/names'
import { nativeComputer } from '../computer/native'
import { nativeBrowser } from '../jbrowser/native'
import { handleJoltyTools, JOLTY_READ_TOOLS, JOLTY_SELF_TOOLS, JOLTY_SERVER, joltyToolsPrompt } from '../jolty-tools'
import { ASK_USER_TOOL, askRule } from '../ask-user'
import { loadSettings } from '../store'
import type { GeminiTools } from './gemini-web'
import type { ToolSet } from './gemini-tools'

const BROWSER_HOW =
  "Tabs you open appear in a separate Jolty browser window, so the user's own tabs stay untouched. Read pages with browser_snapshot (refs like e12 stay valid until the page changes; mode \"text\" gives just the readable text of an article or thread), use browser_find for things off screen and browser_scroll to move. Use browser_take_screenshot only when you need to see layout or images. To get a file use browser_download, and for data that is only in the page browser_save; never click something that starts a normal download."

const browserSet: ToolSet = {
  server: BROWSER_SERVER,
  mcp: { handle: (sid, msg) => nativeBrowser.service.handle(sid, msg) },
  expose: (n) => BROWSER_READ_TOOLS.includes(n) || BROWSER_ACT_TOOLS.includes(n) || BROWSER_SAVE_TOOLS.includes(n),
  kind: (n) => (BROWSER_BLOCKED_TOOLS.includes(n) ? 'blocked' : BROWSER_READ_TOOLS.includes(n) ? 'read' : BROWSER_ACT_TOOLS.includes(n) ? 'act' : 'other'),
  rules: `The browser tools (the user's Jolty browser window): ${BROWSER_HOW} ${BROWSER_RULES}`
}

const computerSet: ToolSet = {
  server: COMPUTER_SERVER,
  mcp: { handle: (sid, msg) => nativeComputer.handle(sid, msg) },
  expose: (n) => COMPUTER_READ_TOOLS.includes(n) || COMPUTER_ACT_TOOLS.includes(n),
  // the computer server asks the user itself, per application, outside Manual mode
  kind: (n) => (COMPUTER_READ_TOOLS.includes(n) || COMPUTER_ACT_TOOLS.includes(n) ? 'self' : 'other'),
  rules: `The PC tools: start with computer_screenshot (coordinates are pixels of the latest screenshot, origin top-left), every action answers with a new picture when the screen changed, computer_do runs several known steps in one call, and use them only for what a browser page cannot do. ${COMPUTER_RULES}`
}

// parallel sessions, search and schedules: always on, like for Claude; acting asks in Manual mode only
const joltySet: ToolSet = {
  server: JOLTY_SERVER,
  mcp: { handle: (sid, msg) => handleJoltyTools(sid, msg) },
  expose: () => true,
  kind: (n) => (n !== ASK_USER_TOOL && JOLTY_SELF_TOOLS.includes(n) ? 'asks' : JOLTY_READ_TOOLS.includes(n) || n === ASK_USER_TOOL ? 'read' : 'self'),
  get rules() {
    return `${askRule(ASK_USER_TOOL)} ${joltyToolsPrompt()}`
  }
}

export const realTools: GeminiTools = {
  sets: (meta) => [joltySet, ...(meta.browser ? [browserSet] : []), ...(meta.computer ? [computerSet] : [])],
  siteTrust: () => loadSettings().siteTrust || 'site',
  newTurn: (sid) => nativeComputer.newTurn(sid),
  interrupt: (sid) => nativeComputer.interrupt(sid)
}
