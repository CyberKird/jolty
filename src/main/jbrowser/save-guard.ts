// Where browser_download and browser_save may write. A page can put any words in front of a model, so nothing the model passes is trusted:
// a file lands only in the conversation's project folder, Jolty's own download folder in the temp directory or a folder the user approved in
// the PC's folder dialog. Every link on the way is followed before anything is opened, a file that exists is never replaced, and what runs
// when it is opened, or tells an agent what to do when it starts, is not written at all.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { follow, isServer, realpath } from '../path-images'

/** The most one download may write. */
export const MAX_DOWNLOAD = 2 * 1024 * 1024 * 1024
/** The most browser_save may write: it travels through the browser's debugging connection. */
export const MAX_PAGE_DATA = 100 * 1024 * 1024

export interface SaveRules {
  /** the conversation's folder: a relative path starts here */
  project?: string
  /** folders the user approved, and the worktree of the conversation */
  folders: string[]
  /** Jolty's own download folder; made when it is first needed */
  temp: string
  /** Jolty's data (settings, keys, conversations): off limits, apart from the folders in it that hold projects */
  dataDir: string
  /** programs and scripts too: the user's switch in Settings */
  executables: boolean
}

/** What runs, installs or changes the system when it is opened, and disk images and Office files that carry such things past Windows' own warning. */
const RUNS = new Set(
  (
    'exe dll com scr pif cpl msi msp mst msc sys drv ocx efi bat cmd ps1 psm1 psd1 ps1xml psc1 psc2 msh msh1 msh2 mshxml vb vbs vbe js jse mjs cjs jsx ts mts cts tsx ' +
    'wsf wsh wsc ws sct shb shs hta lnk url website scf inf ins isp reg jar jnlp jnl class appx appxbundle msix msixbundle appinstaller application appref-ms gadget ' +
    'settingcontent-ms library-ms search-ms searchconnector-ms diagcab diagcfg diagpkg theme themepack deskthemepack rdp chm hlp grp job xbap xll xla xlam xlsm xltm xlsb docm dotm pptm potm ppam ppsm sldm ' +
    'ade adp accde accda accdr mda mdb mde iqy slk osd iso img vhd vhdx wim sh bash zsh fish csh ksh command run py pyw pyc pyo pyz pyzw pyd pl pm rb php lua tcl awk ahk au3 ' +
    'node asar vsix crx xpi app dmg pkg deb rpm appimage apk ipa so dylib desktop service gradle kts csproj vbproj fsproj vcxproj proj props targets sln slnx'
  ).split(' ')
)
/** Files a build tool runs by their name. */
const RUNS_BY_NAME = /^(makefile|gnumakefile|justfile|rakefile|gemfile|vagrantfile|jenkinsfile|dockerfile|package\.json|cmakelists\.txt|binding\.gyp|build\.rs|(docker-)?compose(\.[\w-]+)*\.ya?ml)$/i
/** Files that agents and Windows read by themselves as instructions: never from a page, whatever the switch says. */
const INSTRUCTS = /^((claude|agents?|gemini|skill|soul|hermes)(\.[\w-]+)*\.md|opencode\.jsonc?|desktop\.ini|autorun\.inf)$/i
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$|clock\$)$/i
/** control characters, and the ones that hide or turn around what a name says */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/
const WIN = process.platform === 'win32'

export class SaveRefused extends Error {}
const no = (why: string): never => {
  throw new SaveRefused(why)
}

const fold = (p: string): string => (WIN || process.platform === 'darwin' ? p.toLowerCase() : p)
/** The way from a folder down to a path, or undefined when the path is not in it. */
function below(dir: string, p: string): string[] | undefined {
  const rel = path.relative(fold(dir), fold(p))
  return !rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? undefined : rel.split(path.sep)
}

/** The rules for the names alone: the disk is not touched. Returns the absolute path. */
function plainPath(raw: unknown, rules: SaveRules): string {
  if (typeof raw !== 'string' || !raw.trim()) return no('"path" is required: the file to write, absolute or relative to the project folder.')
  const given = raw.trim()
  if (given.length > 1000) return no('The path is too long.')
  if (HIDDEN.test(given)) return no('The path has invisible or control characters in it.')
  if (isServer(given)) return no('Network and device paths (\\\\server\\share, \\\\?\\) are not allowed.')
  const drive = WIN && /^[a-z]:[\\/]/i.test(given)
  if (WIN && !drive && path.isAbsolute(given)) return no('Start the path with a drive letter, or make it relative to the project folder.')
  // `C:x` is relative to a folder nobody sees, `x:y` is a hidden stream of the file x
  if (WIN && given.slice(drive ? 2 : 0).includes(':')) return no('The path may have ":" only after the drive letter.')
  if (WIN && /[<>"|?*]/.test(given)) return no('The path has characters Windows does not allow in names.')
  if (/[\\/]$/.test(given)) return no('The path has to end with a file name.')
  const file = path.resolve(rules.project || rules.temp, given)
  if (isServer(file)) return no('Network and device paths are not allowed.')
  for (const part of given.split(/[\\/]+/)) {
    if (part === '.' || part === '..' || !part || /^[a-z]:$/i.test(part)) continue
    // Windows drops these at the end, so the name on the disk would be another one than the one checked here
    if (/[. ]$/.test(part)) return no('A name in the path ends with a dot or a space.')
    if (DEVICE.test(part.split('.')[0].trim())) return no(`"${part}" is a name Windows keeps for devices.`)
    // a name that ends in a class id opens as a part of Windows, not as a file
    if (/\.\{[0-9a-f-]+\}$/i.test(part)) return no(`"${part}" is not a plain file name.`)
  }
  const name = path.basename(file)
  if (INSTRUCTS.test(name)) return no(`${name} is read by agents or by Windows as instructions, so page data never goes there. Choose another name.`)
  if (!rules.executables && (RUNS.has(path.extname(name).slice(1).toLowerCase()) || RUNS_BY_NAME.test(name))) {
    return no(`${name} is a kind of file that runs as a program or a script, so it is not saved. Only the user can allow this: Settings, Browser and computer, Files saved from the browser. Do not get around it with another extension.`)
  }
  return file
}

interface Place {
  /** where the file really goes, links followed */
  file: string
  exists: boolean
}

/** Follows a path that may not exist yet, link by link (a link to a server is refused before Windows would open it). */
async function realPlace(file: string): Promise<Place> {
  let at = path.parse(file).root
  const parts = file.slice(at.length).split(path.sep).filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(at, parts[i])
    let st: fs.Stats
    try {
      st = await fs.promises.lstat(next)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') throw e
      const real = await realpath(at)
      if (isServer(real)) return no('This folder is on a network drive.')
      return { file: path.join(real, ...parts.slice(i)), exists: false }
    }
    if (st.isSymbolicLink()) at = await follow(next).catch(() => no('A link in this path leads nowhere, or to another computer.'))
    else at = next
  }
  return { file: await realpath(at), exists: true }
}

const allowedText = (rules: SaveRules): string =>
  [rules.project && `the project folder (${rules.project})`, `Jolty's download folder (${rules.temp})`, ...rules.folders].filter(Boolean).join(', ')

/** Where a file may really be written, or a SaveRefused with the reason. */
export async function saveTarget(raw: unknown, rules: SaveRules): Promise<string> {
  const file = plainPath(raw, rules)
  await fs.promises.mkdir(rules.temp, { recursive: true })
  const dirs = [rules.project, ...rules.folders, rules.temp].filter((d): d is string => Boolean(d) && path.isAbsolute(d!) && !isServer(d!))
  const roots: { dir: string; real: string }[] = []
  for (const dir of dirs) {
    const real = await follow(path.normalize(dir)).catch(() => undefined)
    if (real) roots.push({ dir: path.normalize(dir), real })
  }
  const outside = (): never => no(`This path is outside the folders files may be saved to: ${allowedText(rules)}. The user can add a folder in Settings, Browser and computer.`)
  // outside by its own name: refused without looking at the disk, so nothing is learned about what is there
  if (!roots.some((r) => below(r.dir, file) || below(r.real, file))) return outside()
  const place = await realPlace(file)
  const data = await follow(path.normalize(rules.dataDir)).catch(() => path.normalize(rules.dataDir))
  let hidden = false
  const ok = roots.some((r) => {
    const parts = below(r.real, place.file)
    if (!parts) return false
    // in Jolty's own data only what holds projects: the copies of a repository and the general folder
    const inData = below(data, place.file)
    if (inData && !(below(data, r.real) && ['worktrees', 'projects'].includes(inData[0]))) return false
    // .git, .claude, .vscode, .env: settings, hooks and keys that programs read by themselves
    if (parts.some((p) => p.startsWith('.'))) {
      hidden = true
      return false
    }
    return true
  })
  if (hidden && !ok) return no('Folders and files whose name starts with a dot hold settings, hooks and keys: page data is not saved there.')
  if (!ok) return outside()
  // Windows starts these by itself, also when somebody works in a folder above them
  if (/[\\/]start menu[\\/]programs[\\/]/i.test(place.file) || below(process.env.SystemRoot || 'C:\\Windows', place.file)) return no('Page data is never saved in the Startup folder or in Windows.')
  if (place.exists) return no(`${file} exists already and is never replaced. Choose another name.`)
  // a link can have changed the name's meaning, not its ending: the file does not exist, so its name is the one given
  return place.file
}

/** One file being written: next to its place under a passing name, and moved there only when it is whole. */
export class SafeFile {
  size = 0
  private hash = crypto.createHash('sha256')
  private closed = false

  private constructor(
    readonly file: string,
    private temp: string,
    private handle: fs.promises.FileHandle,
    private made: string[],
    private cap: number
  ) {}

  static async create(raw: unknown, rules: SaveRules, cap: number): Promise<SafeFile> {
    const file = await saveTarget(raw, rules)
    const dir = path.dirname(file)
    const made: string[] = []
    try {
      const missing: string[] = []
      for (let d = dir; !fs.existsSync(d) && path.dirname(d) !== d; d = path.dirname(d)) missing.unshift(d)
      for (const d of missing) {
        await fs.promises.mkdir(d)
        made.push(d)
      }
      await SafeFile.still(dir)
      const temp = path.join(dir, `.jolty-${crypto.randomBytes(8).toString('hex')}.part`)
      return new SafeFile(file, temp, await fs.promises.open(temp, 'wx'), made, cap)
    } catch (e) {
      await SafeFile.unmake(made)
      throw e
    }
  }

  /** The folder is still the one that was checked, not a link put in its place meanwhile. */
  private static async still(dir: string): Promise<void> {
    if (fold(await realpath(dir)) !== fold(dir)) no('The folder changed while the file was being written.')
  }

  private static async unmake(made: string[]): Promise<void> {
    // only empty ones go
    for (const d of made.reverse()) await fs.promises.rmdir(d).catch(() => undefined)
  }

  async write(bytes: Uint8Array): Promise<void> {
    this.size += bytes.length
    if (this.size > this.cap) no(`The file is larger than the limit of ${Math.round(this.cap / 1024 / 1024)} MB.`)
    this.hash.update(bytes)
    await this.handle.writeFile(bytes)
  }

  /** Puts the whole file in its place and returns its sha256. Never over another file, also not one that came up meanwhile. */
  async finish(): Promise<string> {
    await this.close()
    // the mark a browser leaves on what it downloads: Windows warns before it opens such a file
    if (WIN) await fs.promises.writeFile(`${this.temp}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined)
    await SafeFile.still(path.dirname(this.file))
    try {
      // a second name for the same file fails when the name is taken; a rename would replace
      await fs.promises.link(this.temp, this.file).catch(async (e: NodeJS.ErrnoException) => {
        if (e.code === 'EEXIST') throw e
        // no hard links on this disk (exFAT)
        await fs.promises.copyFile(this.temp, this.file, fs.constants.COPYFILE_EXCL)
      })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') no(`${this.file} exists already and is never replaced. Choose another name.`)
      throw e
    }
    await fs.promises.rm(this.temp, { force: true })
    return this.hash.digest('hex')
  }

  /** Nothing stays behind. */
  async abort(): Promise<void> {
    await this.close().catch(() => undefined)
    await fs.promises.rm(this.temp, { force: true }).catch(() => undefined)
    await SafeFile.unmake(this.made)
  }

  private async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.handle.close()
  }
}
