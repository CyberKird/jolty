import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import { Marked } from 'marked'
import { Plus, X } from 'lucide-react'
import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { isShell, shellCommand, valueKind } from '@shared/copy-values'
import { lineNumbers, markOf, type ReviewComment } from '@shared/review'
import type { FileDiff } from '@shared/types'
import { api, errMsg, useStore } from '../store'
import { chipText, copyText, runAct } from '../copy'
import { openViewer } from './ImageViewer'
import { tr } from '@shared/i18n'
import { markMentionSizes } from './mention-sizes'
import { embeddable, needsClick } from '@shared/chat-image'
import { guardImagePaths, hrefImagePath, mentionsImage } from '@shared/image-paths'
import { usePathPics } from './PathPics'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function highlight(code: string, lang?: string): string {
  try {
    if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
    if (code.length < 20000) return hljs.highlightAuto(code).value
  } catch {
    // fall through to plain text
  }
  return escapeHtml(code)
}

/**
 * Colouring of finished code blocks in messages. A streaming answer is parsed again on every flush, and colouring each
 * of its blocks again (an untagged one tries every language) cost more than the flush interval; only the block still
 * being written is coloured afresh (and not kept). Reopening a conversation reuses them too.
 */
const closedFence = (raw: string): boolean => /(?:```|~~~)[ \t]*\n*$/.test(raw)
const blockColours = new Map<string, string>()
function highlightBlock(code: string, lang?: string): string {
  const key = `${lang || ''}\u0000${code}`
  let html = blockColours.get(key)
  if (html === undefined) {
    html = highlight(code, lang)
    if (blockColours.size >= 200) blockColours.delete(blockColours.keys().next().value!)
  }
  // moved to the end: the least recently shown block is the one dropped
  blockColours.delete(key)
  blockColours.set(key, html)
  return html
}

/** Colouring for a file the model is still writing: auto-detecting the language is slow, so without a known one it stays plain text. */
export function highlightLive(code: string, lang?: string): string {
  return lang && hljs.getLanguage(lang) ? highlight(code, lang) : escapeHtml(code)
}

const attr = (s: string): string => escapeHtml(s).replace(/"/g, '&quot;')

/** A control inside rendered Markdown. Its words are CSS content (never in a selection or in innerText); one delegated handler runs it. */
const control = (act: string, label: string, text = '', done = ''): string =>
  `<button type="button" class="cp" data-act="${act}" aria-label="${attr(label)}" title="${attr(label)}"><i class="ic ic-${act}" aria-hidden="true"></i>${text ? `<span class="lbl" aria-hidden="true" data-t="${attr(text)}" data-ok="${attr(done)}"></span>` : ''}</button>`

/** A block longer than this folds, with a fade and a button; the whole text is still what Copy takes. */
const FOLD_LINES = 28
/** A drawing or a table made of characters: its lines mean something only unbroken, so a phone does not wrap it. */
const ART = /[\u2500-\u259f]|^\s*[+|][-=+|]{6,}/m

function newMarked(fold: boolean): Marked {
  return new Marked({
    gfm: true,
    breaks: false,
    walkTokens,
    renderer: {
      code({ text, lang, raw }) {
        const l = (lang || '').trim().split(/\s+/)[0]
        const lines = text.split('\n').length
        const long = fold && lines > FOLD_LINES
        const shell = isShell(l)
        const copied = tr("Copiat")
        // a terminal block copies its commands; when sample output is mixed in, the whole block is a second button
        const main = shell ? control('cmd', tr("Copiază comanda"), tr("Comandă"), copied) : control('code', tr("Copiază codul"), tr("Copiază"), copied)
        const all = shell && shellCommand(text) !== text ? control('code', tr("Copiază codul"), tr("Tot"), copied) : ''
        return `<div class="cb"${long ? ' data-long' : ''}${ART.test(text) ? ' data-art' : ''}><div class="cb-head"><span class="cb-lang" data-t="${attr(l)}"></span><span class="cb-acts">${control('wrap', tr("Împachetează liniile"))}${all}${main}</span></div><pre><code class="hljs${l ? ` language-${attr(l)}` : ''}">${(closedFence(raw) ? highlightBlock : highlight)(text, lang || undefined)}</code></pre>${
          long ? `<button type="button" class="cb-more" data-act="more" aria-expanded="false" data-t="${attr(tr("Arată tot ({n} linii)", { n: lines }))}" data-t2="${attr(tr("Restrânge"))}"></button>` : ''
        }</div>`
      },
      // an embedded image: the page's CSP admits only data: images, so it is fetched through the main process and filled in
      image({ href, text }) {
        return imageHtml(href, text)
      },
      // a span that looks like a value to copy becomes a chip; an ordinary word stays plain code
      codespan({ text }) {
        // marked hands over the raw characters: a <placeholder> must be escaped or the sanitizer drops it as a tag and the span comes out empty
        const kind = valueKind(text)
        const shown = escapeHtml(text)
        return kind ? `<code class="cv" data-k="${kind}" data-t="${attr(tr("Clic pentru a copia"))}" role="button" tabindex="0">${shown}</code>` : `<code>${shown}</code>`
      }
    }
  })
}

/** Images already fetched, as data: URLs: a reply re-rendered on every streamed flush shows them at once instead of reloading. */
const shownImages = new Map<string, string>()
/** Fetches still running, and images that could not be shown (kept as links). */
const loadingImages = new Set<string>()
const failedImages = new Set<string>()
/** Web images the user chose to load with a click (their address looked like it could carry data out). */
const allowedImages = new Set<string>()

function imageHtml(href: string, alt: string): string {
  const src = href.trim()
  const label = alt.trim() || tr("imagine")
  if (!embeddable(src) || failedImages.has(src)) return `<a href="${attr(src)}">${escapeHtml(label)}</a>`
  const data = shownImages.get(src)
  if (data) return `<span class="md-img" data-src="${attr(src)}"><img src="${data}" alt="${attr(label)}" title="${attr(label)}" loading="lazy" decoding="async"></span>`
  if (needsClick(src) && !allowedImages.has(src)) {
    let host = src
    try { host = new URL(src).host } catch { /* show the address as written */ }
    return `<span class="md-img ask" data-src="${attr(src)}"><button type="button" class="md-img-load" data-act="img" data-t="${attr(tr("Arată imaginea de pe {host}", { host }))}"></button></span>`
  }
  return `<span class="md-img wait" data-src="${attr(src)}" data-alt="${attr(label)}" role="img" aria-label="${attr(label)}"></span>`
}

/** Fills in the images of a rendered message that are not loaded yet; a message rendered again meanwhile gets them from the cache. */
function loadImages(root: HTMLElement | null): void {
  if (!root) return
  for (const box of root.querySelectorAll<HTMLElement>('.md-img.wait')) {
    const src = box.dataset.src
    if (!src || loadingImages.has(src)) continue
    loadingImages.add(src)
    void api.app
      .chatImage(src)
      .then((data) => {
        if (!/^data:image\/(png|jpeg|gif|webp);base64,/.test(data)) throw new Error('bad image')
        shownImages.set(src, data)
        if (shownImages.size > 80) shownImages.delete(shownImages.keys().next().value!)
      })
      .catch(() => failedImages.add(src))
      .finally(() => {
        loadingImages.delete(src)
        // patch every copy now on screen (the same image can sit in several messages)
        for (const el of document.querySelectorAll<HTMLElement>('.md-img.wait')) {
          if (el.dataset.src !== src) continue
          const alt = el.dataset.alt || ''
          const tpl = document.createElement('template')
          tpl.innerHTML = DOMPurify.sanitize(imageHtml(src, alt))
          el.replaceWith(tpl.content)
        }
      })
  }
}

/** The state of a picture shown outside a reply (an option of a question), under the same rules: what a reply already loaded is there at once,
 *  and an address that could carry data out waits for a click (`ask`). */
export function useChatImage(src: string | undefined): { url?: string; ask?: string; failed?: boolean; allow: () => void } {
  const [, again] = useState(0)
  const ok = Boolean(src && embeddable(src))
  const ask = ok && needsClick(src!) && !allowedImages.has(src!) && !shownImages.has(src!)
  useEffect(() => {
    if (!src || !ok || ask || shownImages.has(src) || failedImages.has(src)) return
    let gone = false
    void api.app
      .chatImage(src)
      .then((data) => {
        if (!/^data:image\/(png|jpeg|gif|webp);base64,/.test(data)) throw new Error('bad image')
        shownImages.set(src, data)
      })
      .catch(() => failedImages.add(src))
      .finally(() => !gone && again((n) => n + 1))
    return () => {
      gone = true
    }
  }, [src, ok, ask])
  let host = src || ''
  try { host = new URL(host).host } catch { /* a path */ }
  return {
    url: src ? shownImages.get(src) : undefined,
    ask: ask ? host : undefined,
    failed: Boolean(src) && (!ok || failedImages.has(src!)),
    allow: () => {
      allowedImages.add(src!)
      again((n) => n + 1)
    }
  }
}

function walkTokens(token: { type: string; href?: string }): void {
  if ((token.type !== 'link' && token.type !== 'image') || !token.href) return
  // A leading slash keeps Windows paths valid under the sanitizer's normal URL rules.
  if (/^[a-z]:[\\/]/i.test(token.href)) token.href = `/${token.href}`
  else if (/^file:\/\//i.test(token.href)) {
    try {
      const url = new URL(token.href)
      if (!url.hostname) token.href = url.pathname
    } catch {
      // Invalid file URLs stay subject to the sanitizer's default checks.
    }
  }
}

// a reply still arriving is not folded: the reader watches the code being written
const marked = newMarked(true)
const markedLive = newMarked(false)

const tableOpen = (): string => `<div class="tbl"><span class="tbl-acts" role="group" aria-label="${attr(tr("Copiază tabelul"))}">${control('md', tr("Copiază tabelul ca Markdown"), 'MD', tr("Copiat"))}${control('tsv', tr("Copiază tabelul ca TSV (Excel, Sheets)"), 'TSV', tr("Copiat"))}${control('csv', tr("Copiază tabelul ca CSV"), 'CSV', tr("Copiat"))}</span><div class="tbl-scroll"><table>`

/**
 * Em and en dashes in prose become plain hyphens, as the user wants none in the app. Code blocks and
 * inline code keep their exact characters, since they show what is really in the files.
 */
/**
 * A Windows path in an image, written with backslashes: Markdown reads `\.` or `\_` as an escape and drops the backslash
 * (`C:\Users\me\.claude\x.png` became `C:\Users\me.claude\x.png`), so the file was not found. Forward slashes mean the
 * same path to Windows and survive the parser. Code keeps its exact characters.
 */
export function imagePaths(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/(!\[[^\]\n]*\]\(\s*<?)([a-z]:\\[^)>\n]*)/gi, (_m, head: string, p: string) => head + p.replace(/\\/g, '/'))))
    .join('')
}

export function plainDashes(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/([ \t]*)[\u2013\u2014]([ \t]*)/g, (_m, before: string, after: string, at: number, s: string) =>
            at === 0 || s[at - 1] === '\n' ? `${before}-${after}` : before || after ? ' - ' : '-'
          )
    )
    .join('')
}

// chat text is rendered via dangerouslySetInnerHTML, so links carry no onClick; a plain <a>
// click would navigate the app's own window (or silently do nothing under CSP). Route it instead.
function onLinkClick(e: MouseEvent<HTMLDivElement>): void {
  const a = (e.target as HTMLElement).closest('a')
  const href = a?.getAttribute('href')
  if (!href || href.startsWith('#')) return
  e.preventDefault()
  // The main process opens documents and reveals executable files without running them.
  const opened = /^https?:\/\//i.test(href) ? api.app.openExternal(href) : api.app.openLocal(href)
  void opened.catch((err) => useStore.getState().toast(errMsg(err), true))
}

/** One click handler for everything inside a message: copy buttons, copy chips and links. */
function onMdClick(e: MouseEvent<HTMLDivElement>): void {
  const t = e.target as HTMLElement
  const act = t.closest<HTMLElement>('[data-act]')
  if (act?.dataset.act === 'img') {
    const box = act.closest<HTMLElement>('.md-img')
    const src = box?.dataset.src
    if (!box || !src) return
    allowedImages.add(src)
    box.className = 'md-img wait'
    box.replaceChildren()
    return loadImages(box.parentElement)
  }
  if (act) return runAct(act)
  // a shown image opens in Jolty's own preview, as every picture of a chat does
  const img = t.closest<HTMLImageElement>('.md-img img')
  if (img && img.src.startsWith('data:image/')) {
    const file = hrefImagePath(img.closest<HTMLElement>('.md-img')?.dataset.src || '')
    return openViewer(img.src, img.alt || tr("imagine"), file?.replace(/\//g, '\\'))
  }
  const chip = t.closest<HTMLElement>('code.cv')
  // dragging over a chip to select it is not a click to copy; a chip inside a link follows the link
  if (chip && !chip.closest('a') && window.getSelection()?.isCollapsed !== false) return copyText(chipText(chip), chip)
  onLinkClick(e)
}

function onMdKey(e: KeyboardEvent<HTMLDivElement>): void {
  const chip = e.target as HTMLElement
  if ((e.key === 'Enter' || e.key === ' ') && chip.matches('code.cv')) {
    e.preventDefault()
    copyText(chipText(chip), chip)
  }
}

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  // looked for once per flush; without one, nothing about images is done for the message
  const named = useMemo(() => mentionsImage(text), [text])
  const html = useMemo(() => {
    const out = (streaming ? markedLive : marked).parse(named ? guardImagePaths(imagePaths(plainDashes(text))) : imagePaths(plainDashes(text)), { async: false }) as string
    return DOMPurify.sanitize(out.includes('<table>') ? out.replace(/<table>/g, tableOpen()).replace(/<\/table>/g, '</table></div></div>') : out)
  }, [text, streaming])
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => loadImages(ref.current), [html])
  useEffect(() => (streaming ? undefined : markMentionSizes(ref.current)), [html, streaming])
  const pics = usePathPics(ref, html, named, streaming)
  return (
    <>
      <div ref={ref} className="md" onClick={onMdClick} onKeyDown={onMdKey} dangerouslySetInnerHTML={{ __html: html }} />
      {pics}
    </>
  )
})

const EXT_LANG: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  py: 'python',
  rs: 'rust',
  go: 'go',
  cs: 'csharp',
  cpp: 'cpp',
  c: 'c',
  h: 'cpp',
  java: 'java',
  kt: 'kotlin',
  rb: 'ruby',
  php: 'php',
  css: 'css',
  scss: 'scss',
  html: 'xml',
  xml: 'xml',
  json: 'json',
  md: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  sh: 'bash',
  ps1: 'powershell',
  sql: 'sql',
  lua: 'lua',
  gd: 'python'
}

export function langOf(path?: string): string | undefined {
  const ext = path?.split('.').pop()?.toLowerCase()
  return ext ? EXT_LANG[ext] : undefined
}

/** Comments written on the lines of a diff: the panel that reviews it keeps them and sends them together. */
export interface DiffReview {
  comments: ReviewComment[]
  add: (comment: Omit<ReviewComment, 'id'>) => void
  remove: (id: string) => void
}

export function DiffView({ diffs, review }: { diffs: FileDiff[]; review?: DiffReview }) {
  const [editing, setEditing] = useState<string>()
  const [draft, setDraft] = useState('')
  const [all, setAll] = useState(false)
  // a phone does not lay out thousands of lines for the few that are read
  const fold = !review && !all && document.documentElement.classList.contains('remote')
  return (
    <div className="diff">
      {diffs.map((d, i) => {
        const numbers = review ? lineNumbers(d.diff) : []
        const lines = d.diff.split('\n')
        const folded = fold && lines.length > 300
        return (
          <div key={i}>
            <div className="diff-file">
              {d.kind === 'add' ? tr("fișier nou · ") : d.kind === 'delete' ? tr("șters · ") : ''}
              {d.path}
            </div>
            {(folded ? lines.slice(0, 200) : lines).map((line, j) => {
              const cls = line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : ''
              const at = `${i}:${j}`
              const canComment = Boolean(review) && cls !== 'hunk'
              return (
                <Fragment key={j}>
                  <div className={`diff-line ${cls}${canComment ? ' reviewable' : ''}`}>
                    {canComment && (
                      <button className="diff-add" aria-label={tr("Comentează această linie")} title={tr("Comentează această linie")} onClick={() => { setEditing(at); setDraft('') }}>
                        <Plus size={11} strokeWidth={2.2} />
                      </button>
                    )}
                    {line || ' '}
                  </div>
                  {review?.comments.filter((c) => c.path === d.path && c.at === at).map((c) => (
                    <div className="diff-note" key={c.id}>
                      <span>{c.text}</span>
                      <button aria-label={tr("Șterge comentariul")} title={tr("Șterge comentariul")} onClick={() => review.remove(c.id)}>
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                  {review && editing === at && (
                    <textarea
                      className="diff-note-input"
                      autoFocus
                      rows={2}
                      value={draft}
                      placeholder={tr("Scrie un comentariu...")}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          setEditing(undefined)
                        } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          if (draft.trim()) review.add({ at, path: d.path, line: numbers[j], mark: markOf(line), code: line, text: draft.trim() })
                          setEditing(undefined)
                        }
                      }}
                    />
                  )}
                </Fragment>
              )
            })}
            {folded && (
              <button type="button" className="fold-btn" onClick={() => setAll(true)}>
                {tr("Arată tot ({n} linii)", { n: lines.length })}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
