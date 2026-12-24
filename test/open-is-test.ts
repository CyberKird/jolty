// scripts/postcss-open-is.ts: a selector that ends in :is(.a, .b) is written out so the browser can file it under .a and .b, with
// the same meaning and the same weight; everything else is left as it is.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss from 'postcss'
import openIsLists, { openIs, splitList } from '../scripts/postcss-open-is'

const flat = (css: string): string => css.replace(/\s+/g, ' ').replace(/\s*([{};,])\s*/g, '$1').trim()
const run = (css: string): string => flat(postcss([openIsLists()]).process(css, { from: undefined }).css)

test('a list at the end is written out', () => {
  assert.deepEqual(openIs('.x > :is(.a, .b)'), ['.x > .a', '.x > .b'])
  assert.deepEqual(openIs(':is(.a, .b):active:not(:disabled)'), ['.a:active:not(:disabled)', '.b:active:not(:disabled)'])
  assert.deepEqual(openIs('html.remote .md :is(th, td)'), ['html.remote .md th', 'html.remote .md td'])
  assert.deepEqual(openIs('.m :is(.a, .b)::before'), ['.m .a::before', '.m .b::before'])
  assert.deepEqual(openIs('html:is([data-theme="glass"], [data-theme="frost"]) :is(.a, .b)'), ['html:is([data-theme="glass"], [data-theme="frost"]) .a', 'html:is([data-theme="glass"], [data-theme="frost"]) .b'])
})

test('a lighter member gets the weight of the heaviest', () => {
  assert.deepEqual(openIs(':is(.a, .b.c)'), ['.a:not(._)', '.b.c'])
  assert.deepEqual(openIs('.x :is(input[type="radio"], input[type="checkbox"].b):not(:checked)'), ['.x input[type="radio"]:not(._):not(:checked)', '.x input[type="checkbox"].b:not(:checked)'])
  // a weight that cannot be reached by adding: from nothing
  assert.deepEqual(openIs('.x > :is(svg, .btn):hover'), ['.x > :where(svg):not(._):hover', '.x > .btn:hover'])
  assert.deepEqual(openIs('.x :is(.a, #b)'), ['.x :where(.a):not(#_)', '.x #b'])
  assert.deepEqual(openIs(':is(#a, #b.c)'), ['#a:not(._)', '#b.c'])
  assert.deepEqual(openIs(':is(.a, .b > button)'), ['.a:not(_)', '.b > button'])
})

test('a path in a list may start outside what is before the list', () => {
  assert.deepEqual(openIs('html.remote :is(.head .cp, .chip)'), ['html.remote .head .cp', 'html.remote .chip:not(._)'])
  for (const x of ['.x ', 'html.remote .x ', 'html > ', 'html .x > ']) assert.deepEqual(openIs(`${x}:is(.a .b, .c)`), [`${x}:where(.a .b):not(._):not(._)`, `${x}.c:not(._)`])
  for (const m of ['.low-power .b', '[dir="rtl"] .b', ':not(.q) .b']) assert.deepEqual(openIs(`html :is(${m}, .c)`), [`html :where(${m}):not(._):not(._)`, 'html .c:not(._)'])
})

test('what is filed already, or cannot be said exactly, stays', () => {
  for (const s of ['.a:is(.b, .c)', 'button:is(.b, .c)', '.x :is(.b)', '.x :is(:first-child, .b)', '.x :is(*, .b)', '.x :is(.b::before, .c)', '.x :where(.a, .b)', '.x > *', ':is(.a, .b) .c', '&:hover :is(.a, .b)', ':is(.a:nth-child(1 of .q), .b)']) assert.deepEqual(openIs(s), [s])
})

test('the rules keep their order, nested and keyframe rules are not touched', () => {
  assert.equal(run('.p { x: 1 } .q, .r :is(.a, .b) { x: 2 } .s { x: 3 }'), flat('.p { x: 1 } .q, .r .a, .r .b { x: 2 } .s { x: 3 }'))
  assert.equal(run('@media (width > 1px) { .r :is(.a, .b) { x: 2 } }'), flat('@media (width > 1px) { .r .a, .r .b { x: 2 } }'))
  const css = '.p { :is(.a, .b) { x: 1 } } @keyframes k { from { x: 1 } }'
  assert.equal(run(css), flat(css))
})

test('commas in brackets and quotes do not cut', () => {
  assert.deepEqual(splitList('.a[x="1,2"], .b:is(.c, .d), .e\\,f'), ['.a[x="1,2"]', '.b:is(.c, .d)', '.e\\,f'])
})

test('in the real stylesheets few lists stay at the end of a selector', () => {
  const root = 'src/renderer/src'
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css') && !f.includes('vendor'))
  const left: string[] = []
  for (const f of files) {
    const css = readFileSync(join(root, f), 'utf8')
    const before = postcss.parse(css)
    const after = postcss([openIsLists()]).process(css, { from: undefined }).root
    let a = 0
    let b = 0
    before.walkRules(() => void a++)
    after.walkRules((r) => {
      b++
      if (r.parent?.type === 'rule') return
      for (const s of splitList(r.selector)) if (/(^|[\s>+~]):is\([^()]*(\([^()]*\)[^()]*)*\)[^\s>+~]*$/.test(s)) left.push(`${f}: ${s.slice(0, 160)}`)
    })
    assert.equal(a, b, f)
  }
  assert.ok(files.length > 5)
  assert.ok(left.length <= 3, `${left.length} lists the browser tries on every element:\n${left.join('\n')}`)
})

test('no :has() ends in a general selector: the browser would style everything inside again at every change there', () => {
  const root = 'src/renderer/src'
  const bad: string[] = []
  for (const f of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css') && !f.includes('vendor')))
    postcss.parse(readFileSync(join(root, f), 'utf8')).walkRules((r) => {
      for (const s of splitList(r.selector).flatMap(openIs)) {
        // what is in brackets does not count: `.a:has(> .b) > :not(.c)` ends in `:not()`
        const bare = s.replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '()')
        const last = bare.split(/[\s>+~]+/).at(-1)!
        if (/:has\(\).*[\s>+~]/.test(bare) && !/^[a-z]|[.#][\w-]/i.test(last)) bad.push(`${f}: ${s}`)
      }
    })
  assert.deepEqual(bad, [])
})
