// pc_status: how loaded this PC is now, for a model deciding whether to start a heavy build, a render or more sessions. It only
// reads: what Node knows for free, and on Windows one short PowerShell process (no admin rights) that prints the essentials first
// and the performance counters after, because Windows can need several seconds to load those: when time runs out, what came is used.
import { execFile } from 'child_process'
import os from 'os'

export const PC_STATUS_TOOL = {
  name: 'pc_status',
  description:
    'Shows how loaded this PC is right now: RAM, committed memory (near its limit programs fail to get memory even with RAM free), CPU, disks (SSD, HDD or USB, free space, how busy), GPU and its memory, the programs using the most memory and CPU, and how many Jolty conversations are working. Read-only, takes a few seconds. Use it before heavy builds, renders or several sessions at once, or when the PC seems slow; not in a loop.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true }
}

/** The first line PowerShell prints. */
export interface WinBase {
  commitLimitKB: number
  commitFreeKB: number
  disks: { id: string; size: number; free: number }[]
  /** which drive (its number) holds each letter */
  parts: { l: string; d: number }[]
  drives: { d: string; m: number; b: number }[]
  /** display adapters, and the video memory the registry has for the real ones */
  gpus: string[]
  vram: { n: string; b: number }[]
  /** one per program name: processes, bytes in RAM, CPU ms spent during `ms` */
  procs: { n: string; c: number; ws: number; cpu: number }[]
  ms: number
}
export interface PerfSample {
  disks: { n: string; idle: number; ts: number }[]
  /** bytes of video memory in use, all adapters */
  vram: number
  gpuTs: number
  /** running time of each GPU engine (100 ns), all processes together */
  engines: Record<string, number>
}
/** The second line: raw counters, read twice. */
export interface WinPerf {
  a: PerfSample
  b: PerfSample
}

export type CpuTimes = { user: number; nice: number; sys: number; idle: number; irq: number }

export interface PcProbes {
  platform: NodeJS.Platform
  base(): { os: string; uptimeS: number; totalMem: number; freeMem: number; cpu: string; cores: number }
  /** the times of every core so far */
  cpuTimes(): CpuTimes[]
  sleep(ms: number): Promise<void>
  /** what PowerShell printed, whole or up to the moment it was stopped */
  windows(): Promise<string>
}

const GB = 1024 ** 3
const gb = (bytes: number): string => `${(bytes / GB).toFixed(bytes < 100 * GB ? 1 : 0)} GB`
const pct = (part: number, all: number): number => (all > 0 ? Math.max(0, Math.min(100, Math.round((part / all) * 100))) : 0)

/** The busy share of all cores between two samples, 0 to 100. */
export function cpuBusy(a: CpuTimes[], b: CpuTimes[]): number | undefined {
  let idle = 0
  let total = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of ['user', 'nice', 'sys', 'idle', 'irq'] as const) total += b[i][k] - a[i][k]
    idle += b[i].idle - a[i].idle
  }
  return total > 0 ? pct(total - idle, total) : undefined
}

export function diskBusy(p: WinPerf, letter: string): number | undefined {
  const at = (s: PerfSample): PerfSample['disks'][number] | undefined => s.disks.find((d) => d.n.toUpperCase() === letter.toUpperCase())
  const [a, b] = [at(p.a), at(p.b)]
  return a && b && b.ts > a.ts ? 100 - pct(b.idle - a.idle, b.ts - a.ts) : undefined
}

/** The busiest engine of the GPU, the way the Task Manager counts it. */
export function gpuBusy(p: WinPerf): { pct: number; engine: string } | undefined {
  const dt = p.b.gpuTs - p.a.gpuTs
  const list = Object.entries(p.b.engines)
  if (!(dt > 0) || !list.length) return undefined
  const [key, used] = list.map(([k, v]): [string, number] => [k, v - (p.a.engines[k] ?? v)]).sort((x, y) => y[1] - x[1])[0]
  return { pct: pct(used, dt), engine: /engtype_(.+)$/.exec(key)?.[1] ?? '' }
}

/** MSFT_PhysicalDisk: MediaType 3 HDD, 4 SSD; BusType 7 USB, 17 NVMe. */
export function mediaOf(media: number | undefined, bus: number | undefined): string {
  const kind = media === 3 ? 'HDD' : media === 4 || bus === 17 ? 'SSD' : ''
  return bus === 7 ? `USB${kind ? ` ${kind}` : ' drive'}` : kind || 'type unknown'
}

const VIRTUAL_GPU = /virtual|basic (display|render)|remote|spacedesk|\bidd\b|mirage|citrix|dameware/i

function windowsLines(w: WinBase, perf: WinPerf | undefined, cores: number): string[] {
  const L: string[] = []
  const limit = w.commitLimitKB * 1024
  const used = limit - w.commitFreeKB * 1024
  if (limit > 0) L.push(`Committed memory: ${gb(used)} of the ${gb(limit)} limit (${pct(used, limit)}%)`)
  L.push('Disks:')
  for (const d of w.disks) {
    const part = w.parts.find((p) => `${p.l}:`.toUpperCase() === d.id.toUpperCase())
    const drive = part && w.drives.find((x) => x.d === String(part.d))
    const busy = perf && diskBusy(perf, d.id)
    L.push(`  ${d.id} ${mediaOf(drive?.m, drive?.b)}, ${gb(d.free)} free of ${gb(d.size)}${busy === undefined ? '' : `, busy ${busy}%`}`)
  }
  const gpus = [...new Set(w.gpus)].filter((g) => g && !VIRTUAL_GPU.test(g))
  if (gpus.length) {
    const load = perf && gpuBusy(perf)
    const names = gpus.map((g) => {
      const v = w.vram.find((x) => x.n === g)
      return v ? `${g} (${gb(v.b)})` : g
    })
    L.push(`GPU: ${names.join(', ')}${load ? `, busy ${load.pct}%${load.pct && load.engine ? ` (${load.engine})` : ''}` : ''}${perf ? `, video memory in use ${gb(perf.b.vram)}` : ''}`)
  }
  const share = (p: WinBase['procs'][number]): number => pct(p.cpu, w.ms * cores)
  const row = (p: WinBase['procs'][number]): string => `  ${p.n}${p.c > 1 ? ` x${p.c}` : ''}: ${gb(p.ws)}, CPU ${share(p)}%`
  const byRam = [...w.procs].sort((a, b) => b.ws - a.ws).slice(0, 8)
  L.push('Programs using the most memory (all processes of a name together):', ...byRam.map(row))
  const byCpu = [...w.procs].sort((a, b) => b.cpu - a.cpu).slice(0, 5).filter((p) => share(p) > 0 && !byRam.includes(p))
  if (byCpu.length) L.push('Also using the CPU:', ...byCpu.map(row))
  return L
}

const upFor = (s: number): string => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 60)} min`)

function json(line: string): object | undefined {
  try {
    return JSON.parse(line) as object
  } catch {
    return undefined
  }
}

/** The whole report but the conversations: those are counted fresh each time. */
export async function readPc(p: PcProbes): Promise<string> {
  const b = p.base()
  const first = p.cpuTimes()
  const win = p.platform === 'win32' ? p.windows().catch(() => '') : undefined
  await p.sleep(1000)
  const cpu = cpuBusy(first, p.cpuTimes())
  const L = [
    `${b.os}, up ${upFor(b.uptimeS)}`,
    `CPU: ${b.cpu}, ${b.cores} threads, busy ${cpu ?? '?'}%`,
    `RAM: ${gb(b.freeMem)} free of ${gb(b.totalMem)} (${pct(b.totalMem - b.freeMem, b.totalMem)}% used)`
  ]
  if (!win) return [...L, 'Disks, GPU, committed memory and programs are read only on Windows.'].join('\n')
  const parsed = (await win).split(/\r?\n/).map(json)
  const base = parsed.find((x): x is WinBase => Boolean(x && 'procs' in x))
  const perf = parsed.find((x): x is WinPerf => Boolean(x && 'a' in x && 'b' in x))
  if (!base) return [...L, 'Windows did not answer in time about the disks, the GPU, committed memory and programs.'].join('\n')
  if (!perf) L.push('(Windows did not answer in time about how busy the disks and the GPU are.)')
  return [...L, ...windowsLines(base, perf, b.cores)].join('\n')
}

// No double quotes in here (it is one argument of the command line), and no module that needs scripts to be allowed: the Storage
// module's Get-PhysicalDisk fails where Windows forbids scripts, the classes behind it do not.
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch {}
$clock = [Diagnostics.Stopwatch]::StartNew()
$before = @{}
foreach ($p in Get-Process) { $before[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds }
$from = $clock.ElapsedMilliseconds
$os = Get-CimInstance Win32_OperatingSystem -Property TotalVirtualMemorySize, FreeVirtualMemory
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -Property DeviceID, Size, FreeSpace | ForEach-Object { @{ id = [string]$_.DeviceID; size = [double]$_.Size; free = [double]$_.FreeSpace } })
$ns = 'root/Microsoft/Windows/Storage'
$drives = @(Get-CimInstance -Namespace $ns MSFT_PhysicalDisk | ForEach-Object { @{ d = [string]$_.DeviceId; m = [int]$_.MediaType; b = [int]$_.BusType } })
$parts = @(Get-CimInstance -Namespace $ns MSFT_Partition | Where-Object { [int]$_.DriveLetter } | ForEach-Object { @{ l = [string]$_.DriveLetter; d = [int]$_.DiskNumber } })
$gpus = @(Get-CimInstance Win32_VideoController -Property Name | ForEach-Object { [string]$_.Name })
$vram = @(Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | Where-Object { $_.'HardwareInformation.qwMemorySize' } | ForEach-Object { @{ n = [string]$_.DriverDesc; b = [double]$_.'HardwareInformation.qwMemorySize' } })
$left = 1000 - ($clock.ElapsedMilliseconds - $from)
if ($left -gt 0) { Start-Sleep -Milliseconds $left }
$by = @{}
$ms = $clock.ElapsedMilliseconds - $from
foreach ($p in Get-Process) {
  if ($p.Id -eq 0 -or $p.Id -eq $PID) { continue }
  $r = $by[$p.ProcessName]
  if (-not $r) { $r = @{ n = $p.ProcessName; c = 0; ws = [double]0; cpu = [double]0 }; $by[$p.ProcessName] = $r }
  $r.c++
  $r.ws += $p.WorkingSet64
  if ($before.ContainsKey($p.Id)) { $r.cpu += [Math]::Max(0, $p.TotalProcessorTime.TotalMilliseconds - $before[$p.Id]) }
}
[Console]::Out.WriteLine((@{ commitLimitKB = [double]$os.TotalVirtualMemorySize; commitFreeKB = [double]$os.FreeVirtualMemory; disks = $disks; parts = $parts; drives = $drives; gpus = $gpus; vram = $vram; procs = @($by.Values); ms = $ms } | ConvertTo-Json -Depth 4 -Compress))
[Console]::Out.Flush()
function Sample {
  $d = @(Get-CimInstance Win32_PerfRawData_PerfDisk_LogicalDisk -Property Name, PercentIdleTime, Timestamp_Sys100NS | Where-Object { $_.Name -like '?:' } | ForEach-Object { @{ n = [string]$_.Name; idle = [double]$_.PercentIdleTime; ts = [double]$_.Timestamp_Sys100NS } })
  $m = [double](Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUAdapterMemory -Property DedicatedUsage | Measure-Object DedicatedUsage -Sum).Sum
  $e = @{}
  $ts = [double]0
  foreach ($x in Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine -Property Name, UtilizationPercentage, Timestamp_Sys100NS) {
    $ts = [double]$x.Timestamp_Sys100NS
    if ($x.UtilizationPercentage) { $k = $x.Name -replace '^pid_\\d+_', ''; $e[$k] = [double]$e[$k] + [double]$x.UtilizationPercentage }
  }
  @{ disks = $d; vram = $m; gpuTs = $ts; engines = $e }
}
$a = Sample
Start-Sleep -Milliseconds 700
$b = Sample
[Console]::Out.WriteLine((@{ a = $a; b = $b } | ConvertTo-Json -Depth 5 -Compress))
`

/** Answers with what was printed even when the time ran out; the process is ended then. */
const powershell = (ms: number): Promise<string> =>
  new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { timeout: ms, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_err, out) => resolve(String(out ?? ''))))

export const realProbes: PcProbes = {
  platform: process.platform,
  base: () => {
    const cpus = os.cpus()
    return { os: `${os.version()} ${os.release()}`, uptimeS: os.uptime(), totalMem: os.totalmem(), freeMem: os.freemem(), cpu: cpus[0]?.model.trim() || 'unknown', cores: cpus.length }
  },
  cpuTimes: () => os.cpus().map((c) => c.times),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  windows: () => powershell(15000)
}

const KEEP_MS = 5000
let last: { value: Promise<string>; until: number } | undefined

/** One reading at a time, kept for 5 seconds: several sessions asking together cost one process. */
export function pcStatus(probes: PcProbes = realProbes): Promise<string> {
  if (last && Date.now() < last.until) return last.value
  const mine = { value: readPc(probes), until: Infinity }
  last = mine
  mine.value.then(
    () => (mine.until = Date.now() + KEEP_MS),
    () => (mine.until = 0)
  )
  return mine.value
}
