// The user's own instructions for every conversation, on every engine (Settings, Models and sessions). Claude Code reads CLAUDE.md by itself; most
// other engines read no such file of the user's, so Jolty hands these over with its own instructions (main/engines/user-instructions.ts).

export const INSTRUCTIONS_MAX = 8000

/** What may be saved: text with line breaks, nothing invisible, at most INSTRUCTIONS_MAX characters; undefined when nothing is left. */
export function cleanInstructions(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const text = v
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, INSTRUCTIONS_MAX)
    // a cut in the middle of an emoji leaves half of it
    .replace(/[\ud800-\udbff]$/, '')
    .trim()
  return text || undefined
}
