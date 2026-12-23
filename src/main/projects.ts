// The general Jolty folder: a chat started without choosing a project works there, and its model puts the work in one project
// folder inside it: one that fits, or a new one (the project_folder tool, jolty-tools.ts). The chat then shows and is grouped
// under that project (SessionMeta.cwd), while its engine keeps running in the general folder (SessionMeta.engineCwd): Claude
// Code files its history under the folder it started in, so moving a running conversation would lose it.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { app } from 'electron'
import { tr } from '@shared/i18n'
import { dataDir, loadSettings } from './store'

const same = (a: string, b: string): boolean => {
  const fold = (p: string): string => (process.platform === 'linux' ? path.resolve(p) : path.resolve(p).toLowerCase())
  return fold(a) === fold(b)
}
/** The key two names share when Windows would open the same folder for both. */
const nameKey = (n: string): string => n.normalize('NFC').toLowerCase()

/** Real folders only: a link or a junction could lead out of the general folder. */
function foldersIn(root: string): string[] {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.')).map((e) => e.name)
  } catch {
    return []
  }
}

/** Where the setup helper of earlier versions worked (~/Jolty). */
export const oldHelperDir = (): string => path.join(os.homedir(), 'Jolty')

/**
 * Documents\Jolty, unless ~/Jolty already holds projects (made in a setup helper chat) and Documents\Jolty does not exist:
 * then that one stays the general folder, so nothing is split in two and nothing is moved.
 */
function defaultRoot(): string {
  // a development or test run with its own data folder stays out of the user's Documents
  if (process.env.JOLTY_DATA_DIR) return path.join(dataDir(), 'projects')
  let documents: string
  try {
    documents = app.getPath('documents')
  } catch {
    documents = path.join(os.homedir(), 'Documents')
  }
  const inDocuments = path.join(documents, 'Jolty')
  return !fs.existsSync(inDocuments) && foldersIn(oldHelperDir()).length ? oldHelperDir() : inDocuments
}

/** The general folder as the settings have it (it may not exist yet). */
export function projectsRoot(): string {
  const own = loadSettings().projectsDir
  return own && path.isAbsolute(own) ? path.resolve(own) : defaultRoot()
}

export const autoProjectOn = (): boolean => loadSettings().autoProject !== false

/** Made when the first chat needs it, never at start. */
export function ensureProjectsRoot(): string {
  const root = projectsRoot()
  try {
    fs.mkdirSync(root, { recursive: true })
    return root
  } catch (err) {
    throw new Error(tr("Nu pot folosi folderul Jolty {path}: {v0}. Alege alt folder în Setări.", { path: root, v0: err instanceof Error ? err.message : String(err) }))
  }
}

/** Why a folder cannot be the general one: a model may edit everything under it, so a whole drive or the user's home is too much. */
export function refuseRoot(dir: string): string | undefined {
  const full = path.resolve(dir)
  const holds = (inner: string): boolean => {
    const rel = path.relative(full, path.resolve(inner))
    return !rel.startsWith('..') && !path.isAbsolute(rel)
  }
  if (full === path.parse(full).root || holds(os.homedir()) || holds(dataDir())) return tr("Alege un folder mai mic: modelul poate modifica tot ce e în folderul general, deci nu poate fi un disc întreg sau folderul tău de utilizator.")
  return undefined
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** A name for one folder directly under the root, or undefined when nothing usable is left of it. */
export function folderName(raw: unknown): string | undefined {
  const name = String(raw ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/^[.\s]+|[.\s]+$/g, '')
  return name && !RESERVED.test(name) ? name : undefined
}

export interface ProjectFolder {
  name: string
  /** last change of the folder itself */
  at: number
}

/** The projects under the root, the last changed first. */
export function listProjects(root: string): ProjectFolder[] {
  return foldersIn(root)
    .map((name) => {
      try {
        return { name, at: fs.statSync(path.join(root, name)).mtimeMs }
      } catch {
        return { name, at: 0 }
      }
    })
    .sort((a, b) => b.at - a.at)
}

export type Picked = { dir: string; created: boolean } | { error: string }

/** The folder a model asked for: an existing one, or a new one. Two chats that make the same name get one maker, the other is told. */
export function pickProject(root: string, raw: unknown, create: boolean): Picked {
  const name = folderName(raw)
  // a path is not a name: "..\\x" or "C:\\x" would be turned into something the model did not mean
  if (!name || /[\\/]|^\.\.?$/.test(String(raw).trim())) return { error: 'name must be the name of one folder directly in the general folder, without a path (and not a name Windows reserves).' }
  const there = foldersIn(root).find((n) => nameKey(n) === nameKey(name))
  if (!create) {
    if (there) return { dir: path.join(root, there), created: false }
    const names = listProjects(root).slice(0, 40).map((p) => JSON.stringify(p.name))
    return { error: `There is no project folder ${JSON.stringify(name)}. ${names.length ? `Existing ones: ${names.join(', ')}.` : 'There are none yet.'} Pass create: true to make it.` }
  }
  const taken = { error: `A folder named ${JSON.stringify(there ?? name)} exists already. If the work belongs there, call again without create; if it is another project, choose a more specific name.` }
  if (there) return taken
  try {
    // not recursive: it fails when something of that name appeared meanwhile (a file, a link, the folder another chat just made)
    fs.mkdirSync(path.join(root, name))
    return { dir: path.join(root, name), created: true }
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EEXIST' ? taken : { error: `The folder could not be made: ${err instanceof Error ? err.message : String(err)}` }
  }
}

const GUIDES = ['CLAUDE.md', 'AGENTS.md', 'README.md']

/** What the model hears once the project is set. */
export function projectReply(dir: string, created: boolean): string {
  const guides = created ? [] : GUIDES.filter((f) => fs.existsSync(path.join(dir, f)))
  return [
    `The project of this chat is now ${dir} (${created ? 'new, empty' : 'existing'}).`,
    'Your working directory is still the general folder: use absolute paths, or change into the project folder at the start of each command. Keep every file inside the project folder and leave the other projects alone.',
    guides.length ? `It has ${guides.join(', ')}: read ${guides.length > 1 ? 'them' : 'it'} first and follow the project's rules.` : ''
  ].filter(Boolean).join(' ')
}

/** Goes with the message that starts the engine's conversation, for the model only. */
export function projectInstruction(root: string, projects: ProjectFolder[], cwd: string): string {
  if (!same(root, cwd)) return `[Jolty: the project folder of this chat is ${cwd}. Your working directory is the general folder above it: work with absolute paths, only inside the project folder.]`
  const shown = projects.slice(0, 40).map((p) => JSON.stringify(p.name))
  const list = shown.length ? `Project folders there now, last changed first: ${shown.join(', ')}${projects.length > shown.length ? ` and ${projects.length - shown.length} older ones (list the folder to see them)` : ''}.` : 'It has no project folders yet.'
  return `[Jolty: the user chose no project, so this chat works in the general folder ${root}. ${list} Before you create or edit files, or start sessions, call the project_folder tool of the "jolty" server once: with the name of an existing folder when the request clearly belongs to it (look inside when the name is not enough), or with create: true and a short descriptive name for a new project. Never put files directly in the general folder, and do not ask the user which folder to use. If the request needs no files, just answer and skip this. Do not mention this note.]`
}

/** The one project folder the edited files are in, for a model that never called the tool; undefined when it is not clear. */
export function projectOfEdits(root: string, files: string[]): string | undefined {
  const names = new Set<string>()
  for (const f of files) {
    const rel = path.relative(root, path.resolve(root, f))
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    const parts = rel.split(path.sep)
    if (parts.length > 1) names.add(nameKey(parts[0]))
  }
  if (names.size !== 1) return undefined
  const [key] = names
  const name = foldersIn(root).find((n) => nameKey(n) === key)
  return name ? path.join(root, name) : undefined
}
