import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Loading } from "@/components/bits"
import { cn } from "@/lib/utils"

/* Steps in time order, one lane per system, lines for how one step led to the next. All values are shown as plain text. */

export type Step = { id: string; time: string; lane: string; title: string; detail: string; about: string; certainty: string; entry: boolean; by: string }
export type Link = { from: string; to: string; how: string; certainty: string; by: string }
type Pt = [number, number]
/** Draws a new view for a question. Only the page with views offers it. */
export const AskCtx = createContext<((question: string) => void) | null>(null)
/** True where steps are known to exist, so that an empty chain means it is still loading. */
export const Expect = createContext(false)
type Box = { x: number; y: number; w: number; h: number; b: number }

const ISO = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/
const stamp = (t: string) => (ISO.test(t) ? new Date(t).getTime() : NaN)
const day = (t: string) => (ISO.test(t) ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "")
const clock = (t: string) => (ISO.test(t) ? new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: /:\d\d:(?!00)\d\d/.test(t) ? "2-digit" : undefined, hour12: false }) : t)
const sure = (c: string) => !c || c === "confirmed"
const Info = () => <svg viewBox="0 0 20 20" aria-hidden className="size-4"><circle cx="10" cy="10" r="9" fill="var(--card)" stroke="currentColor" strokeWidth="1.6" /><path d="M10 9.4V14M10 6v.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>

/** Rows follow time. Steps share a row only at the same time, in different lanes, and when no line joins them. */
function layout(given: Step[], links: Link[]) {
  const order = new Map(given.map((s, i) => [s.id, i])), from = new Map<string, string[]>()
  links.forEach((l) => from.set(l.to, [...(from.get(l.to) ?? []), l.from]))
  // A step without a usable time goes just after what led to it.
  const at = new Map<string, number>()
  const time = (id: string, seen: Set<string>): number => {
    if (at.has(id)) return at.get(id)!
    if (seen.has(id)) return 0
    seen.add(id)
    const s = given[order.get(id)!], t = stamp(s.time), v = Number.isNaN(t) ? Math.max(0, ...(from.get(id) ?? []).map((f) => time(f, seen))) + 1 : t
    at.set(id, v)
    return v
  }
  given.forEach((s) => time(s.id, new Set()))
  const depth = (id: string, seen: Set<string>): number => seen.has(id) ? 0 : (seen.add(id), 1 + Math.max(0, ...(from.get(id) ?? []).filter((f) => at.get(f) === at.get(id)).map((f) => depth(f, new Set(seen)))))
  const steps = [...given].sort((a, b) => at.get(a.id)! - at.get(b.id)! || depth(a.id, new Set()) - depth(b.id, new Set()) || order.get(a.id)! - order.get(b.id)!)
  const lanes = [...new Set(steps.map((s) => s.lane))], row = new Map<string, number>()
  let r = 0, now: Step[] = []
  for (const s of steps) {
    if (!now.length || at.get(now[0].id) !== at.get(s.id) || now.some((o) => o.lane === s.lane || links.some((l) => l.from === o.id && l.to === s.id))) { r++; now = [] }
    now.push(s); row.set(s.id, r)
  }
  return { steps, lanes, row }
}

function round(p: Pt[]) {
  let d = `M${p[0]}`
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b] = p[i - 1], [x, y] = p[i], [u, v] = p[i + 1], m = Math.hypot(x - a, y - b) || 1, k = Math.hypot(u - x, v - y) || 1, r = Math.min(8, m / 2, k / 2)
    d += `L${x - ((x - a) / m) * r} ${y - ((y - b) / m) * r}Q${x} ${y} ${x + ((u - x) / k) * r} ${y + ((v - y) / k) * r}`
  }
  return d + `L${p[p.length - 1]}`
}

/** Lines leave the bottom of a box, run in the gaps between rows and lanes, and enter the top of the next. */
function route(box: Map<string, Box>, steps: Step[], links: Link[], lanes: string[], row: Map<string, number>) {
  const lane = new Map(steps.map((s) => [s.id, lanes.indexOf(s.lane)])), span: Pt[] = []
  steps.forEach((s) => { const b = box.get(s.id)!; span[lane.get(s.id)!] = [b.x, b.x + b.w] })
  const used: Record<string, Pt[][]> = {}
  const slot = (k: string, a: number, z: number) => { const u = (used[k] ??= []); let i = 0; while (u[i]?.some((s) => s[0] < z + 6 && s[1] > a - 6)) i++; (u[i] ??= []).push([a, z]); return i }
  const share = (id: string, i: number, end: "from" | "to") => { const l = links.map((x, j) => (x[end] === id ? j : -1)).filter((j) => j >= 0), b = box.get(id)!; return { x: b.x + (b.w * (l.indexOf(i) + 1)) / (l.length + 1), n: l.length } }
  return links.map((e, i): Pt[] => {
    const A = box.get(e.from)!, Z = box.get(e.to)!, ar = row.get(e.from)!, zr = row.get(e.to)!, al = lane.get(e.from)!, zl = lane.get(e.to)!
    const o = share(e.from, i, "from"), t = share(e.to, i, "to"), x1 = o.x, x2 = t.x
    if (al === zl && zr > ar && !steps.some((s) => lane.get(s.id) === al && row.get(s.id)! > ar && row.get(s.id)! < zr)) { const x = t.n > 1 ? x2 : x1; return [[x, A.b], [x, Z.y - 2]] }
    const lo = Math.min, hi = Math.max
    if (zr === ar + 1) { const y = A.b + 9 + (slot("h" + ar, lo(x1, x2), hi(x1, x2)) % 4) * 6; return [[x1, A.b], [x1, y], [x2, y], [x2, Z.y - 2]] }
    const left = zl === al ? zl < lanes.length / 2 && zl > 0 : zl > al, g = left ? zl : zl + 1
    const gx = (left ? span[zl][0] - 10 : span[zl][1] + 10) + (left ? -1 : 1) * (slot("v" + g, lo(A.b, Z.y), hi(A.b, Z.y)) % 5) * 7
    const y1 = A.b + 9 + (slot("h" + ar, lo(x1, gx), hi(x1, gx)) % 4) * 6, y2 = Z.y - 13 - (slot("t" + zr, lo(gx, x2), hi(gx, x2)) % 3) * 6
    return [[x1, A.b], [x1, y1], [gx, y1], [gx, y2], [x2, y2], [x2, Z.y - 2]]
  })
}

/** The point on a line that is clearest of boxes and of the other marks. */
function mark(p: Pt[], boxes: Box[], done: Pt[]): Pt {
  const all: Pt[] = []
  for (let i = 1; i < p.length; i++) { const [a, b] = p[i - 1], [c, d] = p[i], n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b) / 6)); for (let k = 0; k <= n; k++) all.push([a + ((c - a) * k) / n, b + ((d - b) * k) / n]) }
  let best = all[0], top = -Infinity
  all.forEach((q, i) => {
    const gap = Math.min(...boxes.map((b) => Math.hypot(Math.max(b.x - q[0], 0, q[0] - b.x - b.w), Math.max(b.y - q[1], 0, q[1] - b.b)))), other = Math.min(30, ...done.map((d) => Math.hypot(d[0] - q[0], d[1] - q[1])))
    const v = Math.min(gap, 14) * 3 + other * 4 - Math.abs(i / all.length - 0.5) * 8
    if (v > top) { top = v; best = q }
  })
  done.push(best)
  return best
}

/** With `graph`, the lanes are groups and there is no time. Unnamed lanes get no heading. */
export function Chain({ steps: raw, links: rawLinks, graph = false }: { steps: Step[]; links: Link[]; graph?: boolean }) {
  const ask = useContext(AskCtx), expect = useContext(Expect)
  const key = JSON.stringify([raw, rawLinks])
  const { steps, links, lanes, row } = useMemo(() => {
    const ids = new Set(raw.map((s) => s.id)), links = rawLinks.filter((l) => l.from !== l.to && ids.has(l.from) && ids.has(l.to))
    return { links, ...layout([...new Map(raw.map((s) => [s.id, s])).values()], links) }
  }, [key])
  const grid = useRef<HTMLDivElement>(null)
  const [geo, setGeo] = useState<{ w: number; h: number; paths: string[]; marks: Pt[] } | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [tip, setTip] = useState<{ step?: string; link?: number; x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const g = grid.current
    if (!g) return
    const draw = () => {
      const G = g.getBoundingClientRect()
      if (!G.width) return
      const box = new Map<string, Box>()
      g.querySelectorAll<HTMLElement>("[data-step]").forEach((n) => { const b = n.getBoundingClientRect(); box.set(n.dataset.step!, { x: b.left - G.left, y: b.top - G.top, w: b.width, h: b.height, b: b.bottom - G.top }) })
      if (box.size !== steps.length) return
      const pts = route(box, steps, links, lanes, row), done: Pt[] = [], bs = [...box.values()]
      setGeo({ w: G.width, h: G.height, paths: pts.map(round), marks: pts.map((p) => mark(p, bs, done)) })
    }
    const ro = new ResizeObserver(draw)
    ro.observe(g); draw()
    return () => ro.disconnect()
  }, [key])
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && (setTip(null), setSel(null)); addEventListener("keydown", k); return () => removeEventListener("keydown", k) }, [])

  // Everything that led to the chosen step, and everything that followed from it.
  const on = useMemo(() => {
    if (!sel) return null
    const n = new Set([sel]), e = new Set<number>()
    const walk = (id: string, a: "from" | "to", b: "from" | "to") => links.forEach((l, i) => { if (l[a] === id && !e.has(i)) { e.add(i); n.add(l[b]); walk(l[b], a, b) } })
    walk(sel, "from", "to"); walk(sel, "to", "from")
    return { n, e }
  }, [sel, key])
  const show = (t: { step?: string; link?: number }, el: Element) => {
    const r = el.getBoundingClientRect(), right = r.right + 8 + 320 < innerWidth
    setTip({ ...t, x: right ? r.right + 8 : Math.max(12, r.left - 328), y: Math.max(12, Math.min(r.top, innerHeight - 220)) })
  }
  const name = (id: string) => steps.find((s) => s.id === id)?.title ?? id
  const ts = tip?.step != null ? steps.find((s) => s.id === tip.step) : null, tl = tip?.link != null ? links[tip.link] : null
  const rows = new Map<number, Step>(); steps.forEach((s) => rows.has(row.get(s.id)!) || rows.set(row.get(s.id)!, s))
  if (!steps.length && expect) return <Loading />
  if (!steps.length) return <p className="p-4 text-center text-xs text-muted-foreground">No steps recorded yet.</p>
  let last = ""
  const at = sel ? steps.findIndex((s) => s.id === sel) : -1, cur = at < 0 ? null : steps[at]
  const go = (i: number) => { setTip(null); setSel(steps[i].id); grid.current?.querySelectorAll<HTMLElement>("[data-step]")[i]?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }) }
  const heads = lanes.some(Boolean) && !lanes.every((l) => l.startsWith(" "))
  const side = (dir: "from" | "to") => links.filter((l) => l[dir === "from" ? "to" : "from"] === sel)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {(!graph || links.some((l) => !sure(l.certainty))) && <><span className="flex items-center gap-2"><span className="w-8 border-t-2 border-foreground" />Confirmed</span>
        <span className="flex items-center gap-2"><span className="w-8 border-t-[3px] border-dotted border-foreground" />Probable</span></>}
        {steps.some((s) => s.entry) && <span className="flex items-center gap-2"><span className="h-3 w-4 rounded-sm bg-foreground" />{graph ? "Start" : "Way in"}</span>}
        <span className="flex-1">Select a box to trace its path</span>
        {steps.length > 1 && (cur ? <span className="flex items-center gap-1.5"><Button size="xs" variant="outline" disabled={at === 0} onClick={() => go(at - 1)}>Back</Button><span className="tabular-nums">{at + 1} of {steps.length}</span><Button size="xs" disabled={at === steps.length - 1} onClick={() => go(at + 1)}>Next</Button><Button size="xs" variant="ghost" onClick={() => setSel(null)}>Show all</Button></span>
          : <Button size="xs" variant="outline" onClick={() => go(0)}>Step through</Button>)}
      </div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Chain of steps" onScroll={() => setTip(null)}>
        <div ref={grid} className="relative grid gap-x-11 gap-y-9 pr-10 pb-4" style={{ gridTemplateColumns: `${graph ? "0.5rem" : "4.5rem"} repeat(${lanes.length}, minmax(9.5rem, 1fr))`, minWidth: `${(graph ? 1 : 5) + lanes.length * 12.5}rem` }} onClick={(e) => { if (!(e.target as Element).closest("button")) { setSel(null); setTip(null) } }}>
          {geo && <svg aria-hidden className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${geo.w} ${geo.h}`}>
            <defs><marker id="chain-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8Z" fill="var(--foreground)" /></marker></defs>
            {geo.paths.map((d, i) => links[i] && <path key={i} d={d} fill="none" stroke="var(--foreground)" strokeWidth={tip?.link === i ? 3.5 : sure(links[i].certainty) ? 1.8 : 2.6} strokeDasharray={sure(links[i].certainty) ? undefined : "0 6"} strokeLinecap="round" opacity={on && !on.e.has(i) ? 0.12 : 1} markerEnd="url(#chain-arrow)" />)}
          </svg>}
          <div className="self-end pb-1 text-[0.7rem] text-muted-foreground" style={{ gridArea: "1 / 1" }}>{steps.some((s) => ISO.test(s.time)) && new Date().toLocaleTimeString(undefined, { timeZoneName: "short" }).split(" ").pop()}</div>
          {heads && lanes.map((l, i) => <div key={l} className="self-end border-b-2 border-foreground pb-1 text-xs font-medium" style={{ gridArea: `1 / ${i + 2}` }}>{l || "Other"}</div>)}
          {[...rows].map(([r, s]) => { const d = day(s.time), first = d !== last; last = d; return <div key={r} className="pt-1.5 text-[0.7rem] leading-tight text-muted-foreground tabular-nums" style={{ gridArea: `${r + 1} / 1` }}>{first && d && <b className="block font-medium text-foreground">{d}</b>}{!graph && clock(s.time)}</div> })}
          {steps.map((s) => (
            <button key={s.id} data-step={s.id} aria-pressed={sel === s.id} style={{ gridArea: `${row.get(s.id)! + 1} / ${lanes.indexOf(s.lane) + 2}` }}
              onClick={(e) => { setSel(sel === s.id ? null : s.id); show({ step: s.id }, e.currentTarget) }} onPointerEnter={(e) => e.pointerType !== "touch" && show({ step: s.id }, e.currentTarget)} onPointerLeave={() => setTip(null)} onFocus={(e) => show({ step: s.id }, e.currentTarget)} onBlur={() => setTip(null)}
              className={cn("relative z-10 min-w-0 self-start rounded-lg border border-foreground/60 bg-card px-2.5 py-2 text-left text-xs leading-snug transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-ring", s.entry && "bg-foreground text-background", !sure(s.certainty) && "border-dashed", sel === s.id && "ring-2 ring-ring", on && !on.n.has(s.id) && "opacity-15")}>
              <span className="block font-medium break-words">{s.title}</span>{s.detail && <span className={cn("mt-0.5 block text-[0.7rem] break-words", s.entry ? "text-background/75" : "text-muted-foreground")}>{s.detail}</span>}
            </button>))}
          {geo?.marks.map((m, i) => links[i] && <button key={i} aria-label={`How ${name(links[i].from)} led to ${name(links[i].to)}`} style={{ left: m[0], top: m[1] }} className={cn("absolute z-20 -mt-2.5 -ml-2.5 grid size-5 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring", on && !on.e.has(i) && "pointer-events-none opacity-10")}
            onClick={(e) => show({ link: i }, e.currentTarget)} onPointerEnter={(e) => e.pointerType !== "touch" && show({ link: i }, e.currentTarget)} onPointerLeave={() => setTip(null)} onFocus={(e) => show({ link: i }, e.currentTarget)} onBlur={() => setTip(null)}><Info /></button>)}
        </div>
      </div>
      {cur && <section aria-live="polite" aria-label="Selected" className="sticky bottom-3 z-30 flex max-h-72 flex-col gap-2 overflow-auto rounded-lg border bg-popover p-3 text-xs shadow-lg">
        <div className="flex items-start gap-2"><p className="flex-1 text-sm font-medium break-words">{cur.title}</p>{ask && <Button size="xs" variant="outline" onClick={() => ask(`Look closer at "${cur.title}"${cur.lane.trim() && ` in ${cur.lane.trim()}`}: draw how it works inside, step by step.`)}>Look closer</Button>}</div>
        {(cur.about || cur.detail) && <p className="max-w-prose break-words whitespace-pre-wrap">{cur.about || cur.detail}</p>}
        {(["from", "to"] as const).map((d) => side(d).length > 0 && <div key={d} className="flex flex-col gap-1"><p className="text-muted-foreground">{d === "from" ? "Comes from" : "Leads to"}</p>{side(d).map((l, i) => <p key={i}><button className="font-medium underline underline-offset-2" onClick={() => go(steps.findIndex((s) => s.id === l[d]))}>{name(l[d])}</button>{l.how && <span className="text-muted-foreground"> {l.how}</span>}</p>)}</div>)}
        {cur.by && <p className="text-muted-foreground">Reported by {cur.by}</p>}</section>}
      {tip && (ts || tl) && !(ts && ts.id === sel) && <div role="tooltip" className="pointer-events-none fixed z-50 flex w-80 flex-col gap-1.5 rounded-lg border bg-popover p-3 text-xs shadow-lg" style={{ left: tip.x, top: tip.y }}>
        {ts ? <><b className="font-medium">{ts.title}{ts.time && `, ${clock(ts.time)}`}</b><span className="break-words whitespace-pre-wrap">{ts.about || ts.detail}</span></> : <><b className="font-medium">{name(tl!.from)} → {name(tl!.to)}</b><span className="break-words whitespace-pre-wrap">{tl!.how || "How is not recorded."}</span></>}
        {(!graph || (ts ?? tl)!.certainty) && <span className="text-muted-foreground">{{ probable: "Probable", unknown: "Not known" }[(ts ?? tl)!.certainty] ?? "Confirmed"}{(ts ?? tl)!.by && `, reported by ${(ts ?? tl)!.by}`}</span>}</div>}
    </div>
  )
}
