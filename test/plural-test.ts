import assert from 'node:assert/strict'
import test from 'node:test'
import { addLocales, setLang, trn } from '../src/shared/i18n'

const KEY = '{n} conversații arhivate'
const RO = { one: '{n} conversație arhivată', many: '{n} de conversații arhivate' }
addLocales({ en: { [KEY]: '{n} conversations archived', [`${KEY}#one`]: '{n} conversation archived' }, de: { [KEY]: '{n} Unterhaltungen archiviert' } })

test('Romanian: one, 2 to 19, and "de" from 20 on', () => {
  setLang('ro')
  assert.equal(trn(KEY, 1, undefined, RO), '1 conversație arhivată')
  assert.equal(trn(KEY, 2, undefined, RO), '2 conversații arhivate')
  assert.equal(trn(KEY, 19, undefined, RO), '19 conversații arhivate')
  assert.equal(trn(KEY, 20, undefined, RO), '20 de conversații arhivate')
  assert.equal(trn(KEY, 101, undefined, RO), '101 conversații arhivate')
  assert.equal(trn(KEY, 120, undefined, RO), '120 de conversații arhivate')
})

test('a language with its own form for one, and one without falls back to the general translation', () => {
  setLang('en')
  assert.equal(trn(KEY, 1), '1 conversation archived')
  assert.equal(trn(KEY, 3), '3 conversations archived')
  setLang('de')
  assert.equal(trn(KEY, 1), '1 Unterhaltungen archiviert', 'no #one entry: the existing translation')
})

test('other placeholders are filled next to the count', () => {
  setLang('ro')
  assert.equal(trn('Pachet salvat: {n} elemente, {size}.', 1, { size: '2 MB' }, { one: 'Pachet salvat: {n} element, {size}.' }), 'Pachet salvat: 1 element, 2 MB.')
})
