// The work done through Jolty: how long agents worked, what they did, on which projects and with which models (main/work-stats counts it).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { dateLocale, tr } from '@shared/i18n'
import { prettyModelName } from '@shared/model-names'
import { addDays, dayOf, dayStart, sumTokens, TOOL_KINDS, WORK_RANGES, type ToolKind, type WorkCount, type WorkDay, type WorkRange, type WorkStats } from '@shared/work-stats'
import { AiLogo } from '../components/EngineMark'
import { useSavedTab } from '../components/PageTabs'
import { useLegacy } from '../components/theme-watch'
import { api, basename, ENGINE_LABEL, errMsg, fmtTokens, fmtUsd } from '../store'
import './work.css'

type Metric = 'time' | 'actions' | 'tokens'
const METRICS: readonly Metric[] = ['time', 'actions', 'tokens']
const RANGE_NAME: Record<WorkRange, () => string> = { today: () => tr("Azi"), '7d': () => tr("7 zile"), '30d': () => tr("30 de zile"), all: () => tr("Tot") }
const METRIC_NAME: Record<Metric, () => string> = { time: () => tr("Timp"), actions: () => tr("Acțiuni"), tokens: () => tr("Tokeni") }
const KIND_NAME: Record<ToolKind, () => string> = {
  command: () => tr("Comenzi rulate"),
  edit: () => tr("Editări de fișiere"),
  read: () => tr("Citiri și căutări în fișiere"),
  web: () => tr("Web și browser"),
  computer: () => tr("Control PC"),
  agent: () => tr("Alți agenți și alte modele"),
  connector: () => tr("Conectori"),
  other: () => tr("Altele")
}

const count = (n: number): string => n.toLocaleString(dateLocale())
const unit = (n: number, u: 'hour' | 'minute'): string => new Intl.NumberFormat(dateLocale(), { style: 'unit', unit: u, unitDisplay: 'short', maximumFractionDigits: 0 }).format(n)
export function duration(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 60) return unit(min, 'minute')
  if (min >= 100 * 60) return unit(Math.round(min / 60), 'hour')
  return `${unit(Math.floor(min / 60), 'hour')}${min % 60 ? ` ${unit(min % 60, 'minute')}` : ''}`
}
const valueOf = (d: WorkCount, m: Metric): number => (m === 'time' ? d.agentMs : m === 'actions' ? d.actions : sumTokens(d.tokens))
const show = (v: number, m: Metric): string => (m === 'time' ? duration(v) : m === 'actions' ? count(v) : fmtTokens(v))
const dateOf = (day: number, year?: boolean): string => new Date(dayStart(day)).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', ...(year && { year: 'numeric' }) })
/** old answers carry only the family the chat was set to */
const claudeName = (id: string): string => id.replace(/^claude-(\w+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?$/, (_m, family: string, major: string, minor?: string) => `Claude ${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}`)
const modelName = (id: string): string => (/^claude-\w+-\d/.test(id) ? claudeName(id) : /^(opus|sonnet|haiku|fable)$/i.test(id) ? tr("{name} (versiunea nu a fost notată)", { name: prettyModelName(`claude-${id}`) }) : !id || id === 'necunoscut' ? tr("Model necunoscut") : prettyModelName(id))

function Tip({ x, y, title, children }: { x: number; y: number; title: string; children: ReactNode }) {
  return (
    <div className="tooltip" style={{ left: x, top: y }}>
      <b>{title}</b>
      {children}
    </div>
  )
}

function DayFacts({ d }: { d: WorkDay | undefined }) {
  if (!d) return <div className="faint">{tr("Nicio activitate")}</div>
  return (
    <>
      <div>{tr("{time} de lucru al agenților", { time: duration(d.agentMs) })}</div>
      <div className="faint">{tr("Răspunsuri")}: {count(d.turns)} · {tr("Acțiuni")}: {count(d.actions)}</div>
      <div className="faint">{tr("Tokeni")}: {fmtTokens(sumTokens(d.tokens))}</div>
    </>
  )
}

const byWeek = (from: number, to: number): boolean => dayStart(to) - dayStart(from) > 120 * 86400_000

/** One bar a day; a long history is drawn by weeks. */
function Bars({ days, from, to, metric }: { days: WorkDay[]; from: number; to: number; metric: Metric }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [hover, setHover] = useState<number>()
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(180, Math.floor(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  const bars = useMemo(() => {
    const at = new Map(days.map((d) => [d.day, d]))
    const step = byWeek(from, to) ? 7 : 1
    const out: { from: number; to: number; sum: WorkDay | undefined }[] = []
    // weeks are laid out from today backwards, so the last bar is always a whole one
    for (let end = to; end >= from; end = addDays(end, -step)) {
      let sum: WorkDay | undefined
      for (let i = 0; i < step; i++) {
        const d = at.get(addDays(end, -i))
        if (!d) continue
        sum = sum
          ? { ...sum, agentMs: sum.agentMs + d.agentMs, actions: sum.actions + d.actions, turns: sum.turns + d.turns, tokens: { input: sum.tokens.input + d.tokens.input, output: sum.tokens.output + d.tokens.output, cacheRead: sum.tokens.cacheRead + d.tokens.cacheRead, cacheWrite: sum.tokens.cacheWrite + d.tokens.cacheWrite } }
          : d
      }
      out.unshift({ from: addDays(end, 1 - step), to: end, sum })
    }
    return out
  }, [days, from, to])
  const H = 180
  const pad = { l: 58, t: 10, b: 24 }
  const values = bars.map((b) => (b.sum ? valueOf(b.sum, metric) : 0))
  const top = niceTop(Math.max(...values, 1), metric)
  const slot = (w - pad.l) / bars.length
  const bw = Math.max(2, Math.min(24, slot - 2))
  const y = (v: number): number => pad.t + (H - pad.t - pad.b) * (1 - v / top)
  const every = Math.max(1, Math.ceil(64 / slot))
  const h = hover === undefined ? undefined : bars[hover]
  return (
    <div className="chart work-bars" ref={ref} onMouseLeave={() => setHover(undefined)}>
      <svg width={w} height={H} role="img" aria-label={`${METRIC_NAME[metric]()}, ${dateOf(from)} - ${dateOf(to)}`}>
        {[0, top / 2, top].map((t) => (
          <g key={t}>
            <line className="grid-line" x1={pad.l} x2={w} y1={y(t)} y2={y(t)} />
            <text className="axis" x={pad.l - 8} y={y(t) + 4} textAnchor="end">{t ? show(t, metric) : '0'}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = pad.l + i * slot + (slot - bw) / 2
          const v = values[i]
          const r = Math.min(4, bw / 2)
          const yt = Math.min(y(v), y(0) - 2)
          const back = bars.length - 1 - i
          return (
            <g key={b.to}>
              {v > 0 && <path className={`work-bar${hover === i ? ' on' : ''}`} d={`M${x} ${y(0)}V${yt + r}Q${x} ${yt} ${x + r} ${yt}H${x + bw - r}Q${x + bw} ${yt} ${x + bw} ${yt + r}V${y(0)}Z`} />}
              {back % every === 0 && (
                <text className="axis" x={Math.min(x + bw / 2, w - 18)} y={H - 6} textAnchor="middle">
                  {new Date(dayStart(b.to)).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })}
                </text>
              )}
              <rect className="bar-hit" x={pad.l + i * slot} y={pad.t} width={slot} height={H - pad.t - pad.b} onMouseEnter={() => setHover(i)} />
            </g>
          )
        })}
      </svg>
      {h && hover !== undefined && (
        <Tip x={Math.min(Math.max(pad.l + hover * slot + slot / 2, 120), w - 120)} y={Math.max(70, y(values[hover]))} title={h.from === h.to ? dateOf(h.to) : `${dateOf(h.from)} - ${dateOf(h.to)}`}>
          <DayFacts d={h.sum} />
        </Tip>
      )}
    </div>
  )
}

function niceTop(max: number, metric: Metric): number {
  const u = metric === 'time' ? (max > 7200_000 ? 3600_000 : 60_000) : 1
  const v = max / u
  const p = 10 ** Math.floor(Math.log10(v))
  return ([1, 2, 4, 6, 10].find((s) => v <= s * p) ?? 10) * p * u
}

/** The last year, a square for each day: the fuller the colour, the more work. */
function Calendar({ year, metric }: { year: WorkDay[]; metric: Metric }) {
  const [tip, setTip] = useState<{ day: number; x: number; y: number }>()
  const box = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const at = useMemo(() => new Map(year.map((d) => [d.day, d])), [year])
  const today = dayOf(Date.now())
  // Monday first
  const weekday = (new Date(dayStart(today)).getDay() + 6) % 7
  const first = addDays(today, -(52 * 7 + weekday))
  const cells = Array.from({ length: 53 * 7 }, (_, i) => addDays(first, i)).filter((d) => d <= today)
  // four levels by quarters of the days with work, so one huge day does not wash out the rest
  const sorted = year.map((d) => valueOf(d, metric)).filter((v) => v > 0).sort((a, b) => a - b)
  const cut = [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * sorted.length)] ?? 0)
  const level = (v: number): number => (v <= 0 ? 0 : 1 + cut.filter((c) => v >= c && c > 0).length)
  const months = cells.filter((d, i) => i % 7 === 0 && (d % 100 <= 7)).map((d) => ({ d, col: Math.floor(cells.indexOf(d) / 7) }))
  useEffect(() => {
    // the newest weeks are the ones to see when it does not fit
    const el = scroll.current
    if (!el) return
    const ro = new ResizeObserver(() => { el.scrollLeft = el.scrollWidth })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const over = (e: React.MouseEvent): void => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-day]')
    if (!cell || !box.current) return setTip(undefined)
    const b = box.current.getBoundingClientRect()
    const c = cell.getBoundingClientRect()
    setTip({ day: Number(cell.dataset.day), x: Math.min(Math.max(c.left - b.left + c.width / 2, 130), b.width - 130), y: c.top - b.top })
  }
  return (
    <div className="chart work-cal" ref={box} onMouseLeave={() => setTip(undefined)}>
      <div className="work-cal-scroll" ref={scroll}>
        <div className="work-cal-months" aria-hidden>
          {months.map((m) => (
            <span key={m.d} style={{ gridColumnStart: m.col + 1 }}>{new Date(dayStart(m.d)).toLocaleDateString(dateLocale(), { month: 'short' })}</span>
          ))}
        </div>
        <div className="work-cal-days" onMouseOver={over} role="img" aria-label={tr("Activitatea pe zile în ultimul an")}>
          {cells.map((d) => (
            <i key={d} data-day={d} data-level={level(at.has(d) ? valueOf(at.get(d)!, metric) : 0)} />
          ))}
        </div>
      </div>
      <div className="work-cal-key faint small">
        {tr("Mai puțin")} {[0, 1, 2, 3, 4].map((l) => <i key={l} data-level={l} />)} {tr("Mai mult")}
      </div>
      {tip && (
        <Tip x={tip.x} y={tip.y} title={dateOf(tip.day, true)}>
          <DayFacts d={at.get(tip.day)} />
        </Tip>
      )}
    </div>
  )
}

function Fact({ k, v, children, title }: { k: string; v: string; children?: ReactNode; title?: string }) {
  return (
    <div className="work-fact" title={title}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {children && <div className="sub">{children}</div>}
    </div>
  )
}

/** A quiet bar behind the first column: the row's share of the largest. */
const Share = ({ of, max }: { of: number; max: number }) => <span className="work-share" aria-hidden><i style={{ width: `${max > 0 ? Math.max(1, (100 * of) / max) : 0}%` }} /></span>

const SHOWN = 8

function Rows<T extends WorkCount>({ rows, first, name, extra }: { rows: T[]; first: string; name: (r: T) => ReactNode; extra?: { head: string; cell: (r: T) => string } }) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  const max = Math.max(...rows.map((r) => r.agentMs))
  return (
    <div className="work-table">
      <table className="table">
        <thead>
          <tr>
            <th>{first}</th>
            <th className="num">{tr("Timp")}</th>
            <th className="num">{tr("Răspunsuri")}</th>
            <th className="num">{tr("Acțiuni")}</th>
            <th className="num">{tr("Tokeni")}</th>
            {extra && <th className="num">{extra.head}</th>}
          </tr>
        </thead>
        <tbody>
          {(all ? rows : rows.slice(0, SHOWN)).map((r, i) => (
            <tr key={i}>
              <td>
                {name(r)}
                <Share of={r.agentMs} max={max} />
              </td>
              <td className="num">{duration(r.agentMs)}</td>
              <td className="num">{count(r.turns)}</td>
              <td className="num">{r.actions ? count(r.actions) : '-'}</td>
              <td className="num">{fmtTokens(sumTokens(r.tokens))}</td>
              {extra && <td className="num">{extra.cell(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > SHOWN && (
        <button className="btn small ghost" title={tr("Arată sau ascunde restul rândurilor")} onClick={() => setAll(!all)}>
          {all ? tr("Arată mai puține") : `${tr("Arată toate")} (${rows.length})`}
        </button>
      )}
    </div>
  )
}

export function WorkPanel() {
  const [range, setRange] = useSavedTab<WorkRange>('jolty.workRange', WORK_RANGES)
  const [metric, setMetric] = useSavedTab<Metric>('jolty.workMetric', METRICS)
  const [outside, setOutside] = useState(false)
  const [s, setS] = useState<WorkStats>()
  const [failed, setFailed] = useState('')
  const legacy = useLegacy()
  useEffect(() => {
    let off = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      // a hidden window asks for nothing
      const got = document.hidden ? Promise.resolve(undefined) : api.usage.work(range, outside)
      void got
        .then((x) => {
          if (off) return
          if (x) setS(x)
          setFailed('')
          // the first answer comes from what is known already; the files are looked at meanwhile
          timer = setTimeout(load, x && (x.progress || !x.updatedAt) ? 4000 : 25_000)
        })
        .catch((err) => {
          if (off) return
          setFailed(errMsg(err))
          timer = setTimeout(load, 25_000)
        })
    }
    load()
    return () => {
      off = true
      clearTimeout(timer)
    }
  }, [range, outside])

  const head = (
    <div className="work-filters">
      <div className="segmented" role="group" aria-label={tr("Perioada")}>
        {WORK_RANGES.map((r) => (
          <button key={r} className={range === r ? 'on' : ''} aria-pressed={range === r} title={tr("Arată munca din această perioadă")} onClick={() => setRange(r)}>{RANGE_NAME[r]()}</button>
        ))}
      </div>
      {s && (s.outside.chats > 0 || outside) && (
        <label className="check work-outside" title={tr("Conversații aduse în Jolty din Claude Code, Codex sau OpenCode, cu munca făcută acolo")}>
          <input type="checkbox" checked={outside} onChange={(e) => setOutside(e.target.checked)} />
          <span>{tr("Adaugă munca făcută în afara Jolty")} ({fmtTokens(s.outside.tokens)} {tr("tokeni")})</span>
        </label>
      )}
    </div>
  )
  if (!s) return <section className="work">{head}{failed ? <p className="faint">{failed}</p> : <div className="work-wait" aria-busy />}</section>

  const t = s.total
  const today = dayOf(Date.now())
  const from = range === 'today' ? today : range === '7d' ? addDays(today, -6) : range === '30d' ? addDays(today, -29) : (s.days[0]?.day ?? today)
  const kinds = TOOL_KINDS.map((k) => ({ k, n: s.kinds[k] ?? 0 })).filter((x) => x.n).sort((a, b) => b.n - a.n)
  const most = kinds[0]?.n ?? 0
  const single = Math.max(0, t.wallMs - t.parallelMs)
  return (
    <section className="work">
      {head}
      {s.progress && (
        <div className="work-progress">
          <span>{tr("Recalculez istoricul din conversațiile de pe disc: {done} din {total}. Cifrele cresc pe parcurs.", { done: count(s.progress.done), total: count(s.progress.total) })}</span>
          <div className="progress"><div style={{ width: `${s.progress.total ? (100 * s.progress.done) / s.progress.total : 0}%` }} /></div>
        </div>
      )}
      <div className="work-top">
        <div className="work-hero">
          <div className="k">{tr("Timp lucrat de agenți")}</div>
          <div className="v">{t.agentMs >= 10 * 3600_000 ? unit(Math.round(t.agentMs / 3600_000), 'hour') : duration(t.agentMs)}</div>
          <p>{tr("Adunat pe toți agenții. Timp pe ceas: {wall}", { wall: duration(t.wallMs) })}</p>
          {t.parallelMs > 0 && (
            <div className="work-split" role="img" aria-label={`${tr("Un singur agent")}: ${duration(single)}, ${tr("Mai mulți deodată")}: ${duration(t.parallelMs)}`}>
              <div className="bar">
                <i className="many" style={{ flexGrow: t.parallelMs }} />
                {single > 0 && <i style={{ flexGrow: single }} />}
              </div>
              <div className="key small">
                <span><i className="many" /> {tr("Mai mulți deodată")} {duration(t.parallelMs)}{t.peak > 1 ? ` (${tr("cel mult {n}", { n: t.peak })})` : ''}</span>
                <span><i /> {tr("Un singur agent")} {duration(single)}</span>
              </div>
            </div>
          )}
          {t.estimatedMs > 0 && <p className="faint small">{tr("Parte estimată: {time}. Conversațiile vechi nu au ore, doar momentul fiecărui răspuns.", { time: duration(t.estimatedMs) })}</p>}
        </div>
        <div className="work-facts">
          <Fact k={tr("Conversații")} v={count(t.chats)}>{t.children > 0 && `${tr("Pornite de alte conversații")}: ${count(t.children)}`}</Fact>
          <Fact k={tr("Răspunsuri")} v={count(t.turns)}>{t.subagents > 0 && `${tr("Subagenți")}: ${count(t.subagents)}`}</Fact>
          <Fact k={tr("Acțiuni")} v={count(t.actions)} title={tr("Fiecare folosire a unui instrument: o comandă, o citire, o editare, o pagină web")}>{tr("Comenzi rulate")}: {count(s.kinds.command ?? 0)}</Fact>
          <Fact k={tr("Fișiere modificate")} v={count(t.files)} title={tr("Doar editările făcute cu instrumentele de fișiere; ce scrie o comandă nu se vede aici")}>
            <span className="work-plus">+{count(t.added)}</span> <span className="work-minus">-{count(t.removed)}</span> {tr("linii")}
          </Fact>
          <Fact k={tr("Tokeni")} v={fmtTokens(sumTokens(t.tokens))} title={`${tr("Citiți din cache")}: ${count(t.tokens.cacheRead)}\n${tr("Scriși în cache")}: ${count(t.tokens.cacheWrite)}\n${tr("Trimiși")}: ${count(t.tokens.input)}\n${tr("Generați")}: ${count(t.tokens.output)}`}>
            <span className="work-nb">{tr("Generați")}: {fmtTokens(t.tokens.output)} ·</span>{' '}<span className="work-nb">{tr("Citiți din cache")}: {fmtTokens(t.tokens.cacheRead)}</span>
          </Fact>
          <Fact k={tr("Echivalent la prețuri API")} v={fmtUsd(t.costUsd)} title={tr("Estimare: la abonamente nu e o plată în plus, iar modelele fără preț cunoscut nu intră aici")}>{tr("Zile active")}: {count(t.activeDays)}</Fact>
        </div>
      </div>

      <div className="work-row">
        <h2>{range === 'today' ? tr("Ultimul an") : byWeek(from, today) ? tr("Pe săptămâni") : tr("Pe zile")}</h2>
        <div className="segmented" role="group" aria-label={tr("Ce arată graficul")}>
          {METRICS.map((m) => (
            <button key={m} className={metric === m ? 'on' : ''} aria-pressed={metric === m} title={tr("Schimbă ce arată graficele")} onClick={() => setMetric(m)}>{METRIC_NAME[m]()}</button>
          ))}
        </div>
      </div>
      {range !== 'today' && t.activeDays > 0 && <Bars days={s.days} from={from} to={today} metric={metric} />}
      <Calendar year={s.year} metric={metric} />

      {s.projects.length > 0 && <h2>{tr("Proiecte")}</h2>}
      <Rows
        rows={s.projects}
        first={tr("Proiect")}
        name={(p) => (p.path ? <span title={p.path}>{basename(p.path)}</span> : <span className="faint" title={tr("Numere notate de Jolty la vremea lor; conversația nu mai există sau nu se poate spune care a fost")}>{tr("Conversație neidentificată")}</span>)}
        extra={{ head: tr("Linii"), cell: (p) => (p.added || p.removed ? `+${count(p.added)} -${count(p.removed)}` : '-') }}
      />
      {s.models.length > 0 && <h2>{tr("Modele")}</h2>}
      <Rows
        rows={s.models}
        first={tr("Model")}
        name={(m) => (
          <span className="work-name" title={m.model}>
            {!legacy && <AiLogo engine={m.engine} model={m.model} size={16} />}
            <span>{modelName(m.model)} <span className="faint small">{ENGINE_LABEL[m.engine] ?? m.engine}</span></span>
          </span>
        )}
        extra={{ head: tr("≈ la prețuri API"), cell: (m) => (m.costUsd > 0 ? fmtUsd(m.costUsd) : '-') }}
      />
      {kinds.length > 0 && (
        <>
          <h2>{tr("Ce au făcut agenții")}</h2>
          <div className="work-kinds">
            {kinds.map(({ k, n }) => (
              <div key={k}>
                <span>{KIND_NAME[k]()}</span>
                <Share of={n} max={most} />
                <b>{count(n)}</b>
              </div>
            ))}
          </div>
        </>
      )}
      <details className="work-how">
        <summary>{tr("Cum se numără")}</summary>
        <ul className="faint small">
          <li>{tr("Numerele vin din fișierele conversațiilor (Claude Code, Codex, OpenCode și Jolty), cu tot cu sesiunile pornite de alte sesiuni și cu subagenții.")}</li>
          <li>{tr("Timpul se măsoară între mesajele unui răspuns. O pauză mai lungă de 10 minute nu se pune, nici când rulează o comandă.")}</li>
          <li>{tr("Istoricul vechi rămâne: unde fișierul conversației nu mai există, se arată ce a notat Jolty atunci. În perioada aleasă: {n} răspunsuri și {tokens} tokeni.", { n: count(t.recordedTurns), tokens: fmtTokens(t.recordedTokens) })}</li>
          {t.datedActions > 0 && <li>{tr("La {n} acțiuni vechi, ziua este dedusă din datele conversației, la fel și proiectul răspunsurilor notate.", { n: count(t.datedActions) })}</li>}
          <li>{tr("Nu intră: ce modifică o comandă în fișiere, conversațiile temporare (doar tokenii lor) și ce ai lucrat în alte aplicații fără să fie adus în Jolty.")}</li>
        </ul>
      </details>
    </section>
  )
}
