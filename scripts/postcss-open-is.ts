// Chromium files every rule under the class, id or tag its selector ends in, and tries only the rules filed under what an
// element has. A selector that ends in a list, `.x :is(.a, .b)`, is filed under nothing: it is tried on every element, each time
// styles are worked out. There were about 100 of them, and with those that must be general (`.x > *`, `::selection`) they made
// 9 of 10 tries. This PostCSS plugin writes such a list out, `.x .a, .x .b`: the same elements, the same order of the
// rules, and the same weight, because :is() weighs as much as its heaviest member: a lighter one gets a :not() that is always true
// (`.a:not(._)` weighs as two classes). A list with something in it that cannot be filed is left as it is.

import type { AtRule, Plugin } from 'postcss'

type Weight = [ids: number, classes: number, types: number]

/** One simple selector, or one combinator (" ", ">", "+", "~"). */
interface Part {
  kind: 'type' | 'class' | 'id' | 'attr' | 'pseudo' | 'element' | 'any' | 'comb'
  text: string
  /** what a functional pseudo-class has in its brackets */
  arg?: string
}

/** Pseudo-elements that may be written with one colon. */
const OLD_ELEMENTS = /^:(before|after|first-line|first-letter)$/i
/** Classes and marks that <html> itself carries: a list member that starts with one may mean the page, not something in it. */
const ON_HTML = /^(html|:root|\[data-theme|\[dir|\[lang|\.(remote|low-power|reduce-motion|motion-reduced|lite-glass|kb-))/i

/** Cuts at the commas outside brackets and quotes. */
export function splitList(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let from = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && !depth) {
      out.push(s.slice(from, i).trim())
      from = i + 1
    }
  }
  out.push(s.slice(from).trim())
  return out
}

/** Where the bracket opened at `i` closes, or -1. */
function closing(s: string, i: number): number {
  let depth = 0
  let quote = ''
  for (; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && --depth === 0) return i
  }
  return -1
}

const NAME = /^(?:[\w-]|[^\x00-\x7f]|\\.)+/

/** The parts of one selector, or undefined for anything this file does not know. */
function parse(selector: string): Part[] | undefined {
  const s = selector.trim()
  const out: Part[] = []
  let i = 0
  while (i < s.length) {
    const comb = /^\s*([>+~])\s*|^\s+/.exec(s.slice(i))
    if (comb) {
      out.push({ kind: 'comb', text: comb[1] ?? ' ' })
      i += comb[0].length
      continue
    }
    const c = s[i]
    if (c === '*') {
      out.push({ kind: 'any', text: c })
      i++
      continue
    }
    if (c === '[') {
      const end = closing(s, i)
      if (end < 0) return undefined
      out.push({ kind: 'attr', text: s.slice(i, end + 1) })
      i = end + 1
      continue
    }
    const lead = /^(::?|\.|#)?/.exec(s.slice(i))![0]
    const name = NAME.exec(s.slice(i + lead.length))?.[0]
    if (!name) return undefined
    let text = lead + name
    i += text.length
    let arg: string | undefined
    if (lead[0] === ':' && s[i] === '(') {
      const end = closing(s, i)
      if (end < 0) return undefined
      arg = s.slice(i + 1, end)
      text += s.slice(i, end + 1)
      i = end + 1
    }
    const kind = lead === '.' ? 'class' : lead === '#' ? 'id' : lead === '::' || OLD_ELEMENTS.test(text) ? 'element' : lead === ':' ? 'pseudo' : 'type'
    out.push({ kind, text, arg })
  }
  return out
}

const heavier = (a: Weight, b: Weight): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

function weigh(parts: Part[]): Weight | undefined {
  const w: Weight = [0, 0, 0]
  for (const p of parts) {
    if (p.kind === 'id') w[0]++
    else if (p.kind === 'class' || p.kind === 'attr') w[1]++
    else if (p.kind === 'type' || p.kind === 'element') w[2]++
    else if (p.kind === 'pseudo') {
      const fn = p.arg === undefined ? '' : p.text.slice(1, p.text.indexOf('(')).toLowerCase()
      if (fn === 'where') continue
      if (fn === 'is' || fn === 'not' || fn === 'has') {
        const inner = heaviest(splitList(p.arg!).map((x) => x.replace(/^[>+~]\s*/, '')))
        if (!inner) return undefined
        for (const k of [0, 1, 2]) w[k] += inner[k]
        // `:nth-child(1 of .a)` weighs more than a class
      } else if (/\sof\s/.test(p.arg ?? '')) return undefined
      else w[1]++
    }
  }
  return w
}

function heaviest(list: string[]): Weight | undefined {
  let top: Weight | undefined
  for (const x of list) {
    const parts = parse(x)
    const w = parts && weigh(parts)
    if (!w) return undefined
    if (!top || heavier(w, top) > 0) top = w
  }
  return top
}

/** An always true condition that adds the difference in weight, or undefined when nothing can. */
function padding(from: Weight, to: Weight): string | undefined {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  if (d.some((n) => n < 0)) return undefined
  return ':not(#_)'.repeat(d[0]) + ':not(._)'.repeat(d[1]) + ':not(_)'.repeat(d[2])
}

const filed = (p: Part): boolean => p.kind === 'class' || p.kind === 'id' || p.kind === 'type'
/** Where the last compound begins: after the last combinator. */
const lastStart = (parts: Part[]): number => parts.map((p) => p.kind).lastIndexOf('comb') + 1
const text = (parts: Part[]): string => parts.map((p) => (p.kind === 'comb' && p.text !== ' ' ? ` ${p.text} ` : p.text)).join('')

/** The selectors one stands for once the list it ends in is written out; itself when there is none, or no exact way to do it. */
export function openIs(selector: string): string[] {
  const same = [selector]
  const parts = parse(selector)
  if (!parts || selector.includes('&')) return same
  const start = lastStart(parts)
  const before = parts.slice(0, start)
  const last = parts.slice(start)
  // filed under something already, or a shape that needs more care than this
  if (last.some((p) => filed(p) || p.kind === 'any')) return same
  const at = last.findIndex((p) => p.kind === 'pseudo' && /^:is\(/i.test(p.text))
  if (at < 0) return same
  const members = splitList(last[at].arg!)
  const top = heaviest(members)
  if (members.length < 2 || !top) return same
  // `.x :is(.a .b)` also matches when .a is around .x: written out as `.x .a .b` it would not. Under <html> alone nothing is around it.
  const page = before.length > 0 && before[before.length - 1].text === ' ' && before.filter((p) => p.kind === 'comb').length === 1 && before[0].text === 'html'
  const out: string[] = []
  for (const m of members) {
    const mp = parse(m)!
    const cut = lastStart(mp)
    const around = cut > 0 && before.length > 0 && (!page || ON_HTML.test(m) || !mp.slice(0, mp.findIndex((p) => p.kind === 'comb')).some(filed))
    const own = mp.slice(cut)
    if (!own.some(filed) || own.some((p) => p.kind === 'element')) return same
    const rest = text([...last.slice(0, at), ...last.slice(at + 1)])
    const pad = around ? undefined : padding(weigh(mp)!, top)
    // :where() of one weighs nothing, means what :is() means, and is filed under what it holds
    out.push(pad === undefined ? `${text(before)}:where(${m})${padding([0, 0, 0], top)}${rest}` : text([...before, ...mp]) + pad + rest)
  }
  return out
}

export default function openIsLists(): Plugin {
  return {
    postcssPlugin: 'jolty-open-is',
    OnceExit(root) {
      root.walkRules((rule) => {
        if (!/:is\(/i.test(rule.selector)) return
        // inside another rule (nesting) the parent's selector counts too
        if (rule.parent?.type === 'rule' || (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as AtRule).name))) return
        const now = splitList(rule.selector)
        const next = now.flatMap(openIs)
        if (next.length > now.length) rule.selectors = next
      })
    }
  }
}
