// Electron main for test/activity-shots.mjs: one window, reused for every job, closed at the end.
// JOBS (env, JSON): [{ url, w, h, out, wait }] screenshots; PERF (env, JSON): { url, w, h, seconds } measures CPU per process,
// GPU 3D engine use of this app's processes (Windows counter) and the page's frame rate, printed as one JSON line.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

process.on('uncaughtException', (e) => {
  console.error('MAIN ERROR', e)
  app.exit(1)
})
app.commandLine.appendSwitch('force-device-scale-factor', process.env.DSF || '1')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function gpu3d(pids, samples) {
  // the Windows counter for the 3D engine, summed over this app's processes, averaged over a few samples
  const ps = path.join(__dirname, 'gpu.ps1')
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, pids.join(','), String(samples)], { encoding: 'utf8', timeout: 60000 })
    return Number(out.trim())
  } catch (e) {
    return -1
  }
}

app.whenReady().then(async () => {
  const jobs = JSON.parse(process.env.JOBS || '[]')
  const perf = process.env.PERF ? JSON.parse(process.env.PERF) : null
  const film = process.env.FILM ? JSON.parse(process.env.FILM) : null
  const win = new BrowserWindow({ show: false, x: -6000, y: 100, width: 600, height: 900, paintWhenInitiallyHidden: true, webPreferences: { backgroundThrottling: false } })
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('RENDERER GONE', d)
    app.exit(1)
  })
  win.webContents.on('console-message', (_e, level, msg) => level >= 2 && console.error('PAGE', msg))
  for (const j of jobs) {
    win.setContentSize(j.w, j.h)
    await win.loadURL(j.url)
    await sleep(j.wait || 1600)
    const img = await win.webContents.capturePage()
    fs.writeFileSync(j.out, img.toPNG())
    if (j.js) console.log('JS', JSON.stringify(await win.webContents.executeJavaScript(j.js)))
    console.log('shot', j.out)
  }
  if (film) {
    // the window's own pictures as they come, about 30 a second; steps: [second, level]
    win.setContentSize(film.w, film.h)
    win.showInactive()
    await win.loadURL(film.url)
    await sleep(1500)
    const steps = [...film.steps]
    const shots = []
    const t0 = Date.now()
    while (Date.now() - t0 < film.seconds * 1000) {
      const at = Date.now() - t0
      if (steps[0] && at >= steps[0][0] * 1000) await win.webContents.executeJavaScript(`window.level(${steps.shift()[1]})`)
      shots.push([at, await win.webContents.capturePage()])
      await sleep(Math.max(1, 33 - (Date.now() - t0 - at)))
    }
    shots.forEach(([at, img], i) => fs.writeFileSync(path.join(film.out, `${String(i).padStart(4, '0')}-${at}.png`), img.toPNG()))
    console.log('film', shots.length)
  }
  if (perf) {
    win.setContentSize(perf.w, perf.h)
    win.showInactive()
    await win.loadURL(perf.url)
    await sleep(3000)
    // CPU: app.getAppMetrics percentCPUUsage is since the previous call
    app.getAppMetrics()
    const pids = app.getAppMetrics().map((m) => m.pid)
    const g = gpu3d(pids, Math.max(3, Math.round(perf.seconds / 2)))
    const m = app.getAppMetrics().map((x) => ({ type: x.type, cpu: Math.round(x.cpu.percentCPUUsage * 10) / 10 }))
    const total = Math.round(m.reduce((a, x) => a + x.cpu, 0) * 10) / 10
    console.log('PERF', JSON.stringify({ label: perf.label, gpu3d: g, cpuTotal: total, cpu: m }))
  }
  win.destroy()
  app.quit()
})
