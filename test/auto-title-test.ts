import assert from 'node:assert/strict'
import test from 'node:test'
import { isGreeting, readTitle, titlePrompt } from '../src/main/auto-title'

const FOLDER = 'Cursor joltarise website'

test('a greeting alone names nothing, a request after it does', () => {
  for (const t of ['Salut', 'salut!', 'Bună ziua', 'Hey', 'hello there 👋', 'Good morning', 'Salut, ce mai faci?', 'Hola, ¿qué tal?', 'Bonjour', 'नमस्ते', 'こんにちは', '안녕하세요', 'السلام عليكم', 'Hi Claude']) assert.ok(isGreeting(t), t)
  for (const t of ['Salut, repară butonul de login', 'hi, fix the build', 'good', 'da', 'continue', 'Buna, unde sunt?', 'ce faci cu fisierul asta', '', '???', 'hello world in rust']) assert.ok(!isGreeting(t), t)
})

test('the folder reaches the model only when the message speaks of the project', () => {
  for (const t of ['Repară butonul de login', 'Salut, vreau un logo nou', 'make the header sticky']) {
    const p = titlePrompt(t, FOLDER)
    assert.ok(!p.includes(FOLDER), t)
    assert.match(p, /Do not mention a project, folder or website the message does not name/)
  }
  for (const t of ['Fă un audit la proiectul ăsta', 'what does this repo do?', 'Prüfe das Projekt']) assert.ok(titlePrompt(t, FOLDER).includes(`"${FOLDER}"`), t)
})

test('the prompt still starts with the words that mark it as a call of Jolty itself', () => {
  assert.match(titlePrompt('x', FOLDER), /^Name this conversation so the user can find it/)
})

test('the answer: a clean title, nothing, or "no request yet"', () => {
  assert.equal(readTitle('\n"Reparare buton login."\n'), 'Reparare buton login')
  assert.equal(readTitle(''), '')
  assert.equal(readTitle('NONE'), undefined)
  assert.equal(readTitle('**NONE**.'), undefined)
  assert.equal(readTitle('None of the tests run'), 'None of the tests run')
})
