import { createContext, type ReactNode, useContext, useState } from "react"
import { createLibrary, createParser, defineComponent } from "@openuidev/react-lang"
import { z } from "zod"
import { AskCtx, Chain } from "@/components/chain"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type Entry, show, type State } from "@/lib/api"

/* The only components a model may use. All output is text through React: no HTML, images or links. The live page adds a few with actions, in live.tsx. */

z.config({ jitless: true })     // the page forbids eval
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v])
const text = (v: unknown) => (v == null ? "" : show(v))
const num = (v: unknown) => { const n = typeof v === "number" ? v : parseFloat(String(v)); return Number.isFinite(n) ? n : 0 }
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"]
const DASH = ["", "6 3", "2 3"]
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })

/** Long values are folded until you select them. */
function Cell({ t }: { t: string }) {
  const [open, setOpen] = useState(false)
  return t.length < 160 ? t : <button type="button" aria-expanded={open} title={open ? "Fold" : "Show all"} className={`cursor-pointer text-left whitespace-pre-wrap ${open ? "" : "line-clamp-2"}`} onClick={() => setOpen(!open)}>{t}</button>
}

function Grid({ cols, rows }: { cols: string[]; rows: unknown[][] }) {
  const [by, setBy] = useState<[number, number] | null>(null)
  const [q, setQ] = useState("")
  const found = q ? rows.filter((r) => r.some((c) => text(c).toLowerCase().includes(q.toLowerCase()))) : rows
  const cmp = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? a - b : text(a).localeCompare(text(b), undefined, { numeric: true }))
  const shown = by ? [...found].sort((a, b) => cmp(a[by[0]], b[by[0]]) * by[1]) : found
  return <div className="flex flex-col gap-1.5">{rows.length > 6 && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Input aria-label="Filter" className="h-7 w-52" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />{q && `${found.length} of ${rows.length}`}</div>}
    <div className="max-h-96 overflow-auto rounded-lg border"><Table><TableHeader><TableRow>{cols.map((c, i) => <TableHead key={i} aria-sort={by?.[0] === i ? (by[1] > 0 ? "ascending" : "descending") : "none"}><button type="button" className="cursor-pointer hover:underline" onClick={() => setBy(by?.[0] === i ? (by[1] > 0 ? [i, -1] : null) : [i, 1])}>{c}{by?.[0] === i && (by[1] > 0 ? " ↑" : " ↓")}</button></TableHead>)}</TableRow></TableHeader>
    <TableBody>{shown.slice(0, 300).map((r, i) => <TableRow key={i}>{r.map((c, j) => <TableCell key={j} className="max-w-96 break-words whitespace-pre-wrap"><Cell t={text(c)} /></TableCell>)}</TableRow>)}</TableBody></Table></div></div>
}

/** Every chart can be read as a table too. */
function Frame({ title, table, children }: { title: string; table: ReactNode; children: ReactNode }) {
  const [t, setT] = useState(false)
  return <figure className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3"><figcaption className="flex items-center justify-between text-xs font-medium">{title}<Button size="xs" variant="ghost" onClick={() => setT(!t)}>{t ? "Show chart" : "Show table"}</Button></figcaption>{t ? table : children}</figure>
}

function Bars({ title, labels, values, unit }: { title: string; labels: string[]; values: number[]; unit: string }) {
  const max = Math.max(...values, 0) || 1
  return <Frame title={title} table={<Grid cols={["Name", unit || "Value"]} rows={labels.map((l, i) => [l, values[i]])} />}>
    <div className="grid grid-cols-[minmax(4rem,max-content)_1fr] items-center gap-x-2 gap-y-0.5 text-xs">{labels.slice(0, 40).map((l, i) => (
      <div key={i} tabIndex={0} title={`${fmt(values[i] ?? 0)} ${unit} · ${l}`} className="group col-span-2 grid grid-cols-subgrid items-center rounded outline-none focus-visible:ring-1 focus-visible:ring-ring"><span className="max-w-40 truncate text-muted-foreground">{l}</span>
        <span className="flex items-center gap-1.5"><span className="h-4 rounded-r bg-[var(--series-1)] group-hover:brightness-110" style={{ width: `${(Math.max(values[i] ?? 0, 0) / max) * 80}%`, minWidth: 1 }} /><span className="tabular-nums">{fmt(values[i] ?? 0)}{unit && ` ${unit}`}</span></span></div>))}</div></Frame>
}

function Lines({ title, labels, series }: { title: string; labels: string[]; series: { name: string; values: number[] }[] }) {
  const [at, setAt] = useState<number | null>(null)
  const W = 560, H = 180, L = 40, B = 20
  const all = series.flatMap((s) => s.values), hi = Math.max(...all, 0) || 1, lo = Math.min(...all, 0)
  const n = Math.max(labels.length, 2), x = (i: number) => L + (i * (W - L - 10)) / (n - 1), y = (v: number) => 8 + (1 - (v - lo) / (hi - lo || 1)) * (H - B - 8)
  const every = Math.ceil(labels.length / 6)
  return <Frame title={title} table={<Grid cols={["", ...series.map((s) => s.name)]} rows={labels.map((l, i) => [l, ...series.map((s) => s.values[i])])} />}>
    {series.length > 1 && <div className="flex gap-3 text-xs text-muted-foreground">{series.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span className="h-0.5 w-3" style={{ background: COLORS[i] }} />{s.name}</span>)}</div>}
    <div className="relative max-w-2xl"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="w-full" onPointerLeave={() => setAt(null)}
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(labels.length - 1, Math.round(((px - L) / (W - L - 10)) * (n - 1))))) }}>
      {[lo, (lo + hi) / 2, hi].map((v, i) => <g key={i}><line x1={L} x2={W - 10} y1={y(v)} y2={y(v)} stroke="var(--border)" /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="9" fill="var(--muted-foreground)">{fmt(v)}</text></g>)}
      {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 4} textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">{l.slice(0, 14)}</text>)}
      {at != null && <line x1={x(at)} x2={x(at)} y1={8} y2={H - B} stroke="var(--muted-foreground)" />}
      {series.map((s, i) => <polyline key={i} fill="none" stroke={COLORS[i]} strokeWidth="2" strokeDasharray={DASH[i]} strokeLinejoin="round" points={s.values.map((v, j) => `${x(j)},${y(v)}`).join(" ")} />)}
      {at != null && series.map((s, i) => s.values[at] != null && <circle key={i} cx={x(at)} cy={y(s.values[at])} r="4" fill={COLORS[i]} stroke="var(--card)" strokeWidth="2" />)}</svg>
      {at != null && <div className="pointer-events-none absolute top-0 rounded-md border bg-popover px-2 py-1 text-xs shadow" style={x(at) > W / 2 ? { right: `${100 - (x(at) / W) * 100 + 2}%` } : { left: `${(x(at) / W) * 100 + 2}%` }}><p className="text-muted-foreground">{labels[at]}</p>{series.map((s, i) => <p key={i} className="flex items-center gap-1.5"><span className="h-0.5 w-2.5" style={{ background: COLORS[i] }} /><b>{fmt(s.values[at] ?? 0)}</b><span className="text-muted-foreground">{s.name}</span></p>)}</div>}</div></Frame>
}

type GN = { id: string; label: string; group: string; detail: string; about: string }
type GE = { from: string; to: string; label: string }
/** Boxes and arrows, from top to bottom in the direction of the arrows. One column per group, or free columns if there are no useful groups. */
function Graph({ title, nodes: given, edges }: { title: string; nodes: GN[]; edges: GE[] }) {
  const byId = new Map(given.map((n) => [n.id, n]))
  for (const e of edges) for (const id of [e.from, e.to]) if (id && !byId.has(id)) byId.set(id, { id, label: id, group: "", detail: "", about: "" })
  const nodes = [...byId.values()], count = new Map<string, number>()
  nodes.forEach((n) => count.set(n.group, (count.get(n.group) ?? 0) + 1))
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0])
  // Groups make good columns only if they are few and share the work. Otherwise one column would hold nearly everything.
  const grouped = count.size > 1 && nodes.every((n) => n.group) && Math.max(...count.values()) <= Math.max(4, nodes.length * 0.7)
  const depth = new Map<string, number>()
  const deep = (id: string, seen: string[]): number => { if (depth.has(id)) return depth.get(id)!; if (seen.includes(id)) return 0; const d = Math.max(0, ...edges.filter((e) => e.to === id && e.from !== id).map((e) => deep(e.from, [...seen, id]) + 1)); depth.set(id, d); return d }
  const inRow = new Map<number, number>()
  const lane = (n: GN) => { if (grouped) return count.size > 6 && !top.includes(n.group) ? "Other" : n.group; const d = deep(n.id, []), i = inRow.get(d) ?? 0; inRow.set(d, i + 1); return " " + (i % 4) }
  const starts = new Set(edges.map((e) => e.to))
  const steps = nodes.map((n) => ({ id: n.id, time: "", lane: lane(n), title: n.label, detail: n.detail, about: n.about, certainty: "", entry: edges.length > 0 && !starts.has(n.id) && nodes.filter((x) => !starts.has(x.id)).length <= 3, by: "" }))
  const name = (id: string) => byId.get(id)?.label ?? id
  return <Frame title={title} table={<div className="flex flex-col gap-3"><Grid cols={["Name", "Group", "What it is"]} rows={nodes.map((n) => [n.label, n.group, n.about || n.detail])} /><Grid cols={["From", "Relation", "To"]} rows={edges.map((e) => [name(e.from), e.label, name(e.to)])} /></div>}>
    <Chain graph steps={steps} links={edges.map((e) => ({ from: e.from, to: e.to, how: e.label, certainty: "", by: "" }))} /></Frame>
}

/** Open tabs and drafts, kept while a page is redrawn. */
export const Kept = createContext<Map<string, unknown> | null>(null)
export function useKept<T>(key: string, first: T) {
  const kept = useContext(Kept)
  const [v, setV] = useState<T>((kept?.get(key) as T) ?? first)
  return [v, (x: T) => { kept?.set(key, x); setV(x) }] as const
}
function ViewTabs({ items, render }: { items: any[]; render: (v: any) => any }) {
  const t = items.map(el).filter((x) => x.title), key = "tab " + text(t[0]?.title)
  const [at, setAt] = useKept<string>(key, text(t[0]?.title)), now = t.some((x) => text(x.title) === at) ? at : text(t[0]?.title)
  return <Tabs value={now} onValueChange={(v) => setAt(String(v))} className="min-w-0"><TabsList>{t.map((x, i) => <TabsTrigger key={i} value={text(x.title)}>{text(x.title)}</TabsTrigger>)}</TabsList>
    {t.map((x, i) => <TabsContent key={i} value={text(x.title)} className="flex min-w-0 flex-col gap-3 pt-2">{render(x.children)}</TabsContent>)}</Tabs>
}
function Details({ title, children }: { title: string; children: any }) {
  const [open, setOpen] = useKept("details " + title, false)
  return <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-lg border p-3 text-xs"><summary className="cursor-pointer font-medium">{title}</summary><div className="flex flex-col gap-3 pt-3">{children}</div></details>
}
function Words({ t }: { t: string }) {
  const [all, setAll] = useState(false), w = t.split(/\s+/), long = w.length > 60
  return <p className="max-w-prose text-xs whitespace-pre-wrap">{long && !all ? w.slice(0, 40).join(" ") + "… " : t + " "}{long && <button className="underline underline-offset-2" onClick={() => setAll(!all)}>{all ? "Show less" : "Read all"}</button>}</p>
}
function FollowUp({ question }: { question: string }) {
  const ask = useContext(AskCtx)
  return ask && question ? <Button size="sm" variant="outline" className="h-auto min-h-7 self-start py-1 text-left whitespace-normal" onClick={() => ask(question)}>{question}</Button> : null
}

const kids = z.array(z.any())
const strs = z.array(z.any())
const el = (v: unknown): any => (v && typeof v === "object" && "props" in (v as object) ? (v as any).props : (v ?? {}))
const empty = () => null
const Column = defineComponent({ name: "Column", description: "One table column", props: z.object({ title: z.string(), values: strs }), component: empty })
const Tab = defineComponent({ name: "Tab", description: "One tab of Tabs", props: z.object({ title: z.string(), children: kids }), component: empty })
const Series = defineComponent({ name: "Series", description: "One line, numbers in label order", props: z.object({ name: z.string(), values: strs }), component: empty })
const Event = defineComponent({ name: "Event", description: "One timeline entry", props: z.object({ when: z.any(), title: z.any(), text: z.any().optional() }), component: empty })
const Node = defineComponent({ name: "Node", description: "One box of a Graph. label: under 6 words. group: the system it belongs to, at most 5 groups, each a column. detail: under 10 words, shown in the box. about: 1 to 3 sentences, shown when the box is selected", props: z.object({ id: z.string(), label: z.string(), group: z.string().optional(), detail: z.any().optional(), about: z.any().optional() }), component: empty })
const Edge = defineComponent({ name: "Edge", description: "An arrow between two node ids. label: how one leads to the other", props: z.object({ from: z.string(), to: z.string(), label: z.string().optional() }), component: empty })
const Step = defineComponent({ name: "Step", description: "One step of a ChainGraph. time: ISO 8601 with zone. lane: the system it happened on. detail: under 12 words. about: what it is and what was gained. certainty: confirmed, probable or unknown. entry: true if it is a way in from outside", props: z.object({ id: z.string(), time: z.any(), lane: z.string(), title: z.string(), detail: z.any().optional(), certainty: z.string().optional(), about: z.any().optional(), entry: z.any().optional(), by: z.any().optional() }), component: empty })
const Link = defineComponent({ name: "Link", description: "How one Step led to a later one. certainty: confirmed or probable", props: z.object({ from: z.string(), to: z.string(), how: z.any().optional(), certainty: z.string().optional(), by: z.any().optional() }), component: empty })
const when = (v: unknown) => (typeof v === "number" && v > 1e9 ? new Date(v * (v > 1e12 ? 1 : 1000)).toLocaleString() : text(v))

const parts = [
    defineComponent({ name: "Stack", description: "Vertical list of any components", props: z.object({ children: kids }), component: ({ props, renderNode }) => <div className="flex min-w-0 flex-col gap-3">{renderNode(props.children)}</div> }),
    defineComponent({ name: "Row", description: "2 to 4 components side by side", props: z.object({ children: kids }), component: ({ props, renderNode }) => <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">{renderNode(props.children)}</div> }),
    defineComponent({ name: "Section", description: "Heading with components below", props: z.object({ title: z.string(), children: kids }), component: ({ props, renderNode }) => <section className="flex flex-col gap-2"><h3 className="font-heading text-sm font-medium">{text(props.title)}</h3>{renderNode(props.children)}</section> }),
    defineComponent({ name: "Text", description: "One or two plain sentences, at most 30 words", props: z.object({ text: z.any() }), component: ({ props }) => <Words t={text(props.text)} /> }),
  defineComponent({ name: "Tabs", description: "Switch between parts of the page, such as different angles on the answer", props: z.object({ tabs: z.array(Tab.ref) }), component: ({ props, renderNode }) => <ViewTabs items={list(props.tabs)} render={renderNode} /> }),
  defineComponent({ name: "Details", description: "A part that opens on click, for longer content", props: z.object({ title: z.string(), children: kids }), component: ({ props, renderNode }) => <Details title={text(props.title)}>{renderNode(props.children)}</Details> }),
    defineComponent({ name: "Stat", description: "One headline number", props: z.object({ label: z.string(), value: z.any(), note: z.string().optional() }), component: ({ props }) => <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">{text(props.label)}</p><p className="text-xl font-medium">{text(props.value)}</p>{props.note && <p className="text-xs text-muted-foreground">{text(props.note)}</p>}</div> }),
    defineComponent({ name: "DataTable", description: "Table built from columns of equal length", props: z.object({ columns: z.array(Column.ref) }), component: ({ props }) => { const c = list(props.columns).map(el); const n = Math.max(0, ...c.map((x) => list(x.values).length)); return <Grid cols={c.map((x) => text(x.title))} rows={Array.from({ length: n }, (_, i) => c.map((x) => list(x.values)[i]))} /> } }),
    defineComponent({ name: "BarChart", description: "Compare amounts across names", props: z.object({ title: z.string(), labels: strs, values: strs, unit: z.string().optional() }), component: ({ props }) => <Bars title={text(props.title)} labels={list(props.labels).map(text)} values={list(props.values).map(num)} unit={text(props.unit)} /> }),
    defineComponent({ name: "LineChart", description: "Change over time, 1 to 3 series with the same unit", props: z.object({ title: z.string(), labels: strs, series: z.array(Series.ref) }), component: ({ props }) => <Lines title={text(props.title)} labels={list(props.labels).map(text)} series={list(props.series).slice(0, 3).map(el).map((s) => ({ name: text(s.name), values: list(s.values).map(num) }))} /> }),
    defineComponent({ name: "Timeline", description: "Events in time order", props: z.object({ events: z.array(Event.ref) }), component: ({ props }) => <ol className="flex flex-col gap-3 border-l pl-4 text-xs">{list(props.events).slice(0, 100).map(el).map((e, i) => <li key={i} className="relative"><span className="absolute top-1 -left-[1.28rem] size-2 rounded-full bg-[var(--series-1)]" /><span className="text-muted-foreground">{when(e.when)}</span><p className="font-medium">{text(e.title)}</p>{e.text != null && <p className="whitespace-pre-wrap text-muted-foreground">{text(e.text)}</p>}</li>)}</ol> }),
    defineComponent({ name: "Graph", description: "Boxes and arrows: how something flows, works or depends on something else. Arrows give the order from top to bottom. Up to 40 boxes, best 5 to 15", props: z.object({ title: z.string(), nodes: z.array(Node.ref), edges: z.array(Edge.ref) }), component: ({ props }) => <Graph title={text(props.title)} nodes={list(props.nodes).slice(0, 40).map(el).map((n) => ({ id: text(n.id), label: text(n.label), group: text(n.group), detail: text(n.detail), about: text(n.about) }))} edges={list(props.edges).slice(0, 120).map(el).map((e) => ({ from: text(e.from), to: text(e.to), label: text(e.label) }))} /> }),
    defineComponent({ name: "ChainGraph", description: "What led to what, in time order: an attack path, an incident or a root cause. One lane per system, up to 6 lanes and 60 steps. Takes steps and links from query_chain, or Step and Link items", props: z.object({ title: z.string(), steps: z.array(z.any()), links: z.array(z.any()) }), component: ({ props }) => {
      const steps = list(props.steps).slice(0, 60).map(el).map((s) => ({ id: text(s.id), time: text(s.time), lane: text(s.lane), title: text(s.title), detail: text(s.detail), about: text(s.about), certainty: text(s.certainty).toLowerCase(), entry: s.entry === true || s.entry === "true", by: text(s.by) })).filter((s) => s.id)
      const links = list(props.links).slice(0, 150).map(el).map((l) => ({ from: text(l.from), to: text(l.to), how: text(l.how), certainty: text(l.certainty).toLowerCase(), by: text(l.by) }))
      const name = (id: string) => steps.find((s) => s.id === id)?.title ?? id
      return <Frame title={text(props.title)} table={<div className="flex flex-col gap-3"><Grid cols={["Time", "System", "Step", "Detail", "Certainty"]} rows={steps.map((s) => [when(s.time), s.lane, s.title, s.about || s.detail, s.certainty || "confirmed"])} /><Grid cols={["From", "To", "How", "Certainty"]} rows={links.map((l) => [name(l.from), name(l.to), l.how, l.certainty || "confirmed"])} /></div>}><Chain steps={steps} links={links} /></Frame> } }),
    Column, Series, Event, Node, Edge, Step, Link, Tab,
]
const Follow = defineComponent({ name: "FollowUp", description: "A button that draws a new view for a further question. question: under 14 words", props: z.object({ question: z.string() }), component: ({ props }) => <FollowUp question={text(props.question)} /> })
export const library = createLibrary({ root: "Stack", components: [...parts, Follow] })

const VISUAL = /\b(Graph|ChainGraph|BarChart|LineChart|Timeline|DataTable)\(/
/** What is wrong with a finished view, in words for the model, or null if it is fine. */
export function problems(question: string, body: string): string | null {
  const out: string[] = []
  const r = createParser(library.toJSONSchema()).parse(body)
  if (!r.root) out.push("It has no valid root = Stack([...]).")
  for (const e of (r.meta.errors ?? []).slice(0, 8)) out.push(`${"statementId" in e && e.statementId ? e.statementId + ": " : ""}${e.message}`)
  if (r.meta.unresolved?.length) out.push(`These names are used but never defined: ${r.meta.unresolved.slice(0, 12).join(", ")}.`)
  if (!VISUAL.test(body)) out.push("It has no visual at all. Show the answer with Graph, ChainGraph, a chart or a table.")
  else if (/\b(graph|diagram|trace|flow|path|map|chain|draw)\b/i.test(question) && !/\b(Chain)?Graph\(/.test(body)) out.push("The person asked for a graph, and there is none. Use Graph or ChainGraph.")
  if (/\bGraph\(/.test(body) && !/\bEdge\(/.test(body)) out.push("The Graph has no Edge, so nothing is connected.")
  return out.length ? out.join("\n") : null
}
export const libraryWith = (more: any[]) => createLibrary({ root: "Stack", components: [...parts, ...more] })

/** What a view may read, from one box or from everything. There are no write tools. */
export const toolsFor = (box: number | null, tags: string[] = []) => ({
  query_knowledge: async (a: Record<string, unknown>) => {
    const r = (await api<Entry[]>("GET", "/knowledge?" + new URLSearchParams([["q", text(a.q)], ["kind", ["state", "fact", "note", "step", "link"].includes(String(a.kind)) ? String(a.kind) : ""], ["sandbox", text(a.sandbox)], ["since", /^\d{1,5}[mhd]$/.test(text(a.since)) ? text(a.since) : ""], ["limit", "200"], ...(box == null ? [] : [["box", String(box)]]), ...[...tags, ...(text(a.tag) ? [text(a.tag)] : [])].map((t) => ["tag", t])]))).filter((e) => a.kind === e.kind || !["step", "link"].includes(e.kind))     // chains have query_chain
    return { count: r.length, sandboxes: [...new Set(r.map((e) => e.sandbox_name))], rows: r.map((e) => ({ kind: e.kind, key: e.key, value: e.value, tags: e.tags.join(", "), box: e.box_name ?? "", sandbox: e.sandbox_name, updated: e.updated_at })) }
  },
  query_sandboxes: async (a: Record<string, unknown>) => {
    const s = await api<State>("GET", "/state")
    return { rows: s.sandboxes.filter((x) => x.role === "sandbox" && (!a.orchestrator || !x.owner || x.owner === a.orchestrator)).map((x) => ({ name: x.name, status: x.status, task: x.task ?? "", agent: x.task_state ?? "no task yet", forked_from: s.sandboxes.find((p) => p.id === x.parent_id)?.name ?? "" })) }
  },
  query_chain: async (a: Record<string, unknown>) => api<{ steps: unknown[]; links: unknown[] }>("GET", "/chains/" + encodeURIComponent(text(a.chain))),
})
export const tools = toolsFor(null)

const READ_ONLY = "Do not use Mutation, forms, buttons or inputs. They do not exist here."
export const systemPrompt = (lib = library, live?: { rules: string[]; examples: string[] }) => lib.prompt({
  preamble: live ? "You lay out an interactive control panel page, written in OpenUI Lang. Output only OpenUI Lang, no prose and no code fences." : "You turn a question about a knowledge base into a small read-only view, written in OpenUI Lang. Output only OpenUI Lang, no prose and no code fences.",
  tools: [{ name: "query_knowledge", description: "Search entries pushed by sandboxes. q: words, kind: state, fact or note, tag: one tag, sandbox: its name, since: such as 24h or 7d. All optional.",
    inputSchema: { type: "object", properties: { q: { type: "string" }, kind: { type: "string" }, tag: { type: "string" }, sandbox: { type: "string" }, since: { type: "string" } } },
    outputSchema: { type: "object", properties: { count: { type: "number" }, sandboxes: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "object", properties: { kind: { type: "string" }, key: { type: "string" }, value: {}, tags: { type: "string" }, box: { type: "string" }, sandbox: { type: "string" }, updated: { type: "number" } } } } } } },
    { name: "query_sandboxes", description: "All sandboxes now, with their status, task and what the agent is doing.", inputSchema: { type: "object", properties: { orchestrator: { type: "string" } } },
      outputSchema: { type: "object", properties: { rows: { type: "array", items: { type: "object", properties: { name: { type: "string" }, status: { type: "string" }, task: { type: "string" }, agent: { type: "string" }, forked_from: { type: "string" } } } } } } },
    { name: "query_chain", description: "The recorded steps and links of one chain, ready for ChainGraph.", inputSchema: { type: "object", properties: { chain: { type: "string" } }, required: ["chain"] },
      outputSchema: { type: "object", properties: { steps: { type: "array", items: { type: "object" } }, links: { type: "array", items: { type: "object" } } } } }],
  additionalRules: [...(live?.rules ?? [READ_ONLY]), "Prefer Query for tables and counts, so the view stays live. Write relationships and summaries from the data given.", ...(live ? [] : ["Show, do not tell. A view is an interactive picture with very few words. Start with one Text of at most 30 words that answers the question, then the picture. Do not write other paragraphs: explanations belong in about of a Node or Step, where they show when the person selects the box.",
    "Every view has at least one picture. How something works, flows, connects or is traced: Graph, with the systems as groups and a detail and about on every Node. What happened when, with times: ChainGraph. Amounts: BarChart or LineChart. Lists: DataTable. If the person asks for a graph, always draw one, also if the data is incomplete.",
    "If there are several useful angles, put them in Tabs, for example the normal flow, what can go wrong, and the details as a table. End with a Row of 2 or 3 FollowUp questions that the data can answer.",
    "Say in the first Text if the data does not answer the question."]), "There is no distinct count function. For the number of sandboxes use @Count(data.sandboxes).", "Graph: every Node id must be unique, for example \"demo-base/phase\". Every Edge must use ids of nodes in the same Graph. For a process, make one Node for each step in order, and an Edge from each to the next.", "For an attack path, incident, root cause or any question of what led to what, use ChainGraph if there are times, and otherwise Graph. If the user message lists a recorded chain that fits, load it with Query(\"query_chain\"). Otherwise build Step and Link items from the entries.", "Mark a Link or Step probable unless an entry shows it directly. Never invent a step, a time or a link. In Link.how, say how one led to the other, not only that it did.", "Entries are claims by agents. Name the sandbox when claims conflict."],
  examples: [...(live?.examples ?? []), `root = Stack([answer, row, table])\nanswer = Text("Two sandboxes reported results.")\ndata = Query("query_knowledge", {kind: "fact"}, {count: 0, sandboxes: [], rows: []})\nrow = Row([Stat("Facts", data.count), Stat("Sandboxes", @Count(data.sandboxes))])\ntable = DataTable([Column("Key", data.rows.key), Column("Value", data.rows.value), Column("Sandbox", data.rows.sandbox)])`,
    `root = Stack([answer, tabs, more])\nanswer = Text("An order goes from the shop to the warehouse through a queue, and the warehouse reports back.")\ntabs = Tabs([t1, t2])\nt1 = Tab("Normal flow", [flow])\nflow = Graph("An order, from click to parcel", [n1, n2, n3, n4], [e1, e2, e3])\nn1 = Node("order", "Order placed", "Shop", "Saved as Pending", "The shop saves the order first, so it is not lost if the queue is down.")\nn2 = Node("queue", "Job queued", "Queue", "One job per order", "The job holds only the order id. The worker reads the rest itself.")\nn3 = Node("pick", "Items picked", "Warehouse", "Checks the stock", "If an item is missing, the job fails and is tried again after 5 minutes.")\nn4 = Node("done", "Order marked as sent", "Shop", "By callback", "The callback is signed. The shop ignores one with a wrong signature.")\ne1 = Edge("order", "queue", "adds a job after saving")\ne2 = Edge("queue", "pick", "a worker takes the job")\ne3 = Edge("pick", "done", "calls the shop back")\nt2 = Tab("What can go wrong", [bad])\nbad = DataTable([Column("Problem", ["Queue is down", "Callback is lost"]), Column("What happens", ["Order stays Pending", "The shop asks again every hour"])])\nmore = Row([f1, f2])\nf1 = FollowUp("How is the callback signed?")\nf2 = FollowUp("What happens when stock runs out?")`,
    `root = Stack([answer, graph])\nanswer = Text("The attacker came in through the test site and reached the database.")\nc = Query("query_chain", {chain: "shop-incident"}, {steps: [], links: []})\ngraph = ChainGraph("Path to the database", c.steps, c.links)`,
    `root = Stack([graph])\ngraph = ChainGraph("How the build broke", [s1, s2], [l1])\ns1 = Step("upgrade", "2026-03-04T10:02:00Z", "CI", "Node upgraded", "From 22 to 24", "confirmed")\ns2 = Step("fail", "2026-03-04T10:09:00Z", "App", "Build fails", "Native module missing", "confirmed")\nl1 = Link("upgrade", "fail", "The module has no build for the new version.", "probable")`],
})
