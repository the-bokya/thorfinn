import { useMemo, useState } from "react"
import { Add01Icon, ArrowLeft01Icon, Copy01Icon, Delete02Icon, FloppyDiskIcon, FolderTransferIcon, HierarchyIcon, ListViewIcon, ReloadIcon, ChartHistogramIcon, Tag01Icon } from "@hugeicons/core-free-icons"
import { Renderer } from "@openuidev/react-lang"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AskCtx, Expect } from "@/components/chain"
import { library, problems, systemPrompt, tools, toolsFor } from "@/components/openui"
import { drag, useDrop } from "@/lib/dnd"
import { Grip, Into, Loading, None, NoModel, Page, Problem, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { Popover } from "@/components/ui/popover"
import { TagEditor, TagFilter } from "@/components/tags"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useMe } from "@/lib/me"
import { act, ago, api, type Boxes, type Entry, type Filters, exact, show, usePoll, useSettled } from "@/lib/api"

const where = (box: number | null, tags: string[] = []) => [...(box == null ? [] : [["box", String(box)]]), ...tags.map((t) => ["tag", t])]
const NONE: Filters = { tags: [], sandboxes: [] }

/** One line of an entry. Chain steps and links are objects, so show their words. */
const brief = (e: Entry) => { const v = e.value as Record<string, unknown> | null; return v && typeof v === "object" ? String(v.title ?? v.how ?? show(v)) : show(v) }

/** Entries of one sandbox, or of one box. Select some to tag them or move them to another box. The filters go into `bar`. */
export function Entries({ sandbox, box = null, boxes, bar, page }: { sandbox?: string; box?: number | null; boxes?: Boxes; bar?: HTMLElement | null; page?: { filters: Filters; tags: string[]; setTags: (t: string[]) => void } }) {
  const [own, setOwn] = useState<string[]>([])
  const { data: ownFilters } = usePoll<Filters>(sandbox ? `/knowledge/filters?sandbox_id=${sandbox}` : null, 6000)
  const { filters, tags, setTags } = page ?? { filters: ownFilters ?? NONE, tags: own, setTags: setOwn }
  const [from, setFrom] = useState("")
  const [since, setSince] = useState("")
  const [full, setFull] = useState(0)
  const [q, setQ] = useState("")
  const [kind, setKind] = useState("")
  const [picked, setPicked] = useState<number[]>([])
  const [confirm, ask] = useConfirm()
  const asked = useSettled(q)
  const { data, error } = usePoll<Entry[]>(`/knowledge?${new URLSearchParams([["q", asked], ["kind", kind], ["sandbox_id", sandbox ?? from], ["since", since], ["limit", "500"], ...where(box, tags)])}`, 4000)
  const chosen = (data ?? []).filter((e) => picked.includes(e.id)), on = chosen.map((e) => e.id), narrowed = !!(q || kind || from || since || tags.length)
  const clear = () => { setQ(""); setKind(""); setFrom(""); setSince(""); setTags([]) }
  const move = async (to: number, name: string) => { if (await act(`Move ${on.length} to ${name}`, () => api("POST", "/knowledge/move", { ids: on, box: to }))) setPicked([]) }
  return (
    <div className="flex flex-col gap-2">
      <Into to={bar}><div className="flex flex-wrap items-center gap-1.5"><Input data-search aria-label="Search knowledge" className="w-44" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <NativeSelect aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><O value="">All kinds</O><O value="state">State</O><O value="fact">Facts</O><O value="note">Notes</O><O value="step">Chain steps</O><O value="link">Chain links</O></NativeSelect>
        {!sandbox && <NativeSelect aria-label="Sandbox" className="max-w-44" value={from} onChange={(e) => setFrom(e.target.value)}><O value="">All sandboxes</O>{(from && !filters.sandboxes.some((s) => s.id === from) ? [...filters.sandboxes, { id: from, name: from, entries: 0 }] : filters.sandboxes).map((s) => <O key={s.id} value={s.id}>{`${s.name} (${s.entries})`}</O>)}</NativeSelect>}
        <NativeSelect aria-label="Changed" value={since} onChange={(e) => setSince(e.target.value)}><O value="">Any time</O><O value="1h">Last hour</O><O value="24h">Last 24 hours</O><O value="7d">Last 7 days</O><O value="30d">Last 30 days</O></NativeSelect>
        {!page && <TagFilter all={filters.tags} tags={tags} set={setTags} />}
        {narrowed && <Button variant="ghost" className="text-muted-foreground" onClick={clear}>Clear</Button>}
        {on.length > 0 && <Popover align="start" label="Tags of the selected entries" className="w-64 p-1.5" trigger={<Button variant="outline"><Icon of={Tag01Icon} />Tag {on.length}</Button>}><TagEditor entries={chosen} all={filters.tags} /></Popover>}
        {boxes && on.length > 0 && <DropdownMenu><DropdownMenuTrigger render={<Button variant="outline" />}><Icon of={FolderTransferIcon} />Move {on.length}</DropdownMenuTrigger><DropdownMenuContent align="start">{boxes.boxes.filter((b) => b.id !== box).map((b) => <DropdownMenuItem key={b.id} onClick={() => move(b.id, b.name)}>{b.name}</DropdownMenuItem>)}{box !== 0 && <DropdownMenuItem onClick={() => move(0, "Unsorted")}>Unsorted</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}</div></Into>
      {error && <Problem>{error}</Problem>}{!data && !error && <Loading rows={6} />}
      {data?.length === 0 && <None>{narrowed ? "Nothing matches." : sandbox ? "This sandbox has not recorded anything yet." : "Nothing here yet. Agents add what they learn with kb."}</None>}
      {data && data.length > 0 && <div className="divide-y overflow-hidden rounded-lg border text-xs">
        {boxes && <div className="meta flex h-7 items-center gap-2 px-2"><Checkbox aria-label="Select all" className="ml-4" indeterminate={on.length > 0 && on.length < data.length} checked={on.length === data.length} onCheckedChange={(v) => setPicked(v ? data.map((e) => e.id) : [])} />{on.length > 0 ? `${on.length} of ${data.length} selected` : `${data.length === 500 ? "First 500 entries" : `${data.length} ${data.length === 1 ? "entry" : "entries"}`}`}</div>}
        {data.map((e) => (
        <div key={e.id} {...(boxes ? drag(() => ({ kind: "entries", ids: picked.includes(e.id) ? on : [e.id], box }), () => (picked.includes(e.id) && on.length > 1 ? `${on.length} entries` : e.key)) : {})} className={cn("group", picked.includes(e.id) && "bg-muted")}>
          <div className="flex h-8 items-center gap-2 pr-1 pl-2 hover:bg-muted/50">{boxes && <><Grip className="row-actions -mx-1" /><Checkbox aria-label={`Select ${e.key}`} checked={picked.includes(e.id)} onCheckedChange={(v) => setPicked(v === true ? [...picked, e.id] : picked.filter((x) => x !== e.id))} /></>}
            <button type="button" aria-expanded={full === e.id} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:underline" onClick={() => setFull(full === e.id ? 0 : e.id)}><span className="w-7 shrink-0 text-[11px] text-muted-foreground">{e.kind}</span><span className="max-w-[45%] shrink-0 truncate font-medium">{e.key}</span><span className="truncate text-muted-foreground">{full === e.id ? "" : brief(e)}</span></button>
            {e.tags.slice(0, 3).map((t) => <button key={t} type="button" title={`Filter by ${t}`} onClick={() => !tags.includes(t) && setTags([...tags, t])} className="meta max-w-28 shrink-0 truncate outline-none hover:text-foreground hover:underline focus-visible:underline max-lg:hidden">#{t}</button>)}{e.tags.length > 3 && <span className="meta max-lg:hidden" title={e.tags.join(", ")}>+{e.tags.length - 3}</span>}
            {box == null && e.box_name && <Badge variant="outline" className="max-md:hidden">{e.box_name}</Badge>}<span className="meta shrink-0 max-md:hidden" title={exact(e.updated_at)}>{!sandbox && `${e.sandbox_name}, `}{ago(e.updated_at)}</span>
            <IconButton icon={Delete02Icon} label="Delete" className="row-actions" onClick={() => ask({ title: `Delete “${e.key}”?`, text: "Agents can no longer read it.", label: "Delete", go: () => act("Delete entry", () => api("DELETE", `/knowledge/${e.id}`)) })} /></div>
          {full === e.id && <div className="flex items-start gap-1 bg-muted/50 py-2 pr-1 pl-11"><pre className="max-h-96 min-w-0 flex-1 overflow-auto font-sans break-words whitespace-pre-wrap">{show(e.value)}{e.tags.length > 0 && <span className="mt-2 block text-muted-foreground">{e.tags.map((t) => `#${t}`).join("  ")}</span>}</pre><Popover label={`Tags of ${e.key}`} className="w-64 p-1.5" trigger={<Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="Edit tags" title="Edit tags"><Icon of={Tag01Icon} /></Button>}><TagEditor entries={[e]} all={filters.tags} /></Popover><IconButton icon={Copy01Icon} label="Copy" onClick={() => act("Copy", () => navigator.clipboard.writeText(show(e.value)))} /></div>}</div>))}</div>}{confirm}
    </div>
  )
}

/** A box takes entries that are dropped on it. */
function Chip({ id, name, n, about, box, pick }: { id: number | null; name: string; n: number; about: string; box: number | null; pick: (b: number | null) => void }) {
  const { can, over, props } = useDrop((d) => d.kind === "entries" && id != null && d.box !== id, (d) => { if (d.kind === "entries") act(`Move ${d.ids.length} to ${name}`, () => api("POST", "/knowledge/move", { ids: d.ids, box: id })) })
  return <button type="button" {...props} title={about || undefined} aria-pressed={box === id} onClick={() => pick(id)} className={cn("flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-transparent aria-pressed:bg-primary aria-pressed:text-primary-foreground", can && "border-dashed border-foreground/60", over && "border-solid ring-2 ring-foreground")}><span className="font-medium">{name}</span><span className="tabular-nums opacity-60">{n}</span></button>
}

/** One chip per box. Everything below shows only what is in the chosen one. */
function BoxBar({ d, box, pick }: { d: Boxes; box: number | null; pick: (b: number | null) => void }) {
  const me = useMe()
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState({ name: "", about: "" })
  const [confirm, ask] = useConfirm()
  const chip = (id: number | null, name: string, n: number, about: string) => <Chip key={String(id)} {...{ id, name, n, about, box, pick }} />
  const cur = d.boxes.find((b) => b.id === box)
  return (
    <div className="flex flex-wrap items-center gap-1.5">{chip(null, "Everything", d.all, "")}{d.boxes.map((b) => chip(b.id, b.user_id === me.id ? b.name : `${b.name}, ${b.user_name}`, b.entries, b.about))}{(d.unsorted > 0 || box === 0) && chip(0, "Unsorted", d.unsorted, "")}
      {adding ? <form className="flex flex-wrap gap-1.5" onKeyDown={(e) => e.key === "Escape" && setAdding(false)} onSubmit={async (e) => { e.preventDefault(); if (await act("Add box", async () => pick((await api<{ id: number }>("POST", "/boxes", f)).id))) { setF({ name: "", about: "" }); setAdding(false) } }}>
        <Input autoFocus required aria-label="Name of the box" className="w-36" maxLength={40} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><Input aria-label="What belongs in it" className="w-72" maxLength={300} placeholder="What belongs in it" value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /><Button type="submit">Add</Button><Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></form>
        : <IconButton icon={Add01Icon} size="icon" label="New box" onClick={() => setAdding(true)} />}
      {cur && !adding && <><span className="min-w-0 truncate text-xs text-muted-foreground">{cur.about}</span><IconButton icon={Delete02Icon} size="icon" label={`Delete the box ${cur.name}`} onClick={() => ask({ title: `Delete the box “${cur.name}”?`, text: `Its ${cur.entries} entries are kept, and become unsorted.`, label: "Delete box", go: () => act("Delete box", () => api("DELETE", `/boxes/${cur.id}`)).then((ok) => ok && pick(null)) })} /></>}{confirm}
    </div>
  )
}

const EXAMPLES = ["What was learned today, by sandbox", "Everything still open or uncertain", "The main parts and how they connect"]
function Views({ ready, box, tags }: { ready: boolean; box: number | null; tags: string[] }) {
  const [confirm, sure] = useConfirm()
  const { data: every, reload } = usePoll<{ id: number; title: string; question: string; body: string; box: number | null }[]>("/views", 15000)
  const saved = every?.filter((v) => box == null || (v.box ?? 0) === box), tools = useMemo(() => toolsFor(box, tags), [box, tags])
  const [q, setQ] = useState("")
  const [cur, setCur] = useState<{ id?: number; question: string; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [past, setPast] = useState<{ id?: number; question: string; body: string }[]>([])
  const [note, setNote] = useState("")
  const [change, setChange] = useState("")
  const run = async (question: string, extra: { previous?: string; request?: string }, onBody: (b: string) => void) => {
    let body = ""
    const clean = () => body.replace(/^\s*```[\w-]*\n?|```\s*$/g, "")
    const r = await fetch("/api/views/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, ...extra, box, tags, system: `${systemPrompt()}\n\nIn Text, give times in the viewer's zone, ${Intl.DateTimeFormat().resolvedOptions().timeZone}. Keep times inside Step as they are.` }) })
    if (!r.ok) throw new Error((await r.json()).detail ?? `Request failed (${r.status})`)
    const rd = r.body!.pipeThrough(new TextDecoderStream()).getReader()
    let buf = ""
    for (;;) {
      const { done, value } = await rd.read()
      if (done) break
      buf += value
      const lines = buf.split("\n"); buf = lines.pop()!
      for (const l of lines) { const d = JSON.parse(l); if (d.error) throw new Error(d.error); body += d.t }
      onBody(clean())
    }
    if (!body.trim()) throw new Error("The model sent an empty answer. Try again.")
    return clean()
  }
  /** Draws a view, checks it, and has it corrected up to twice if the picture is missing or broken. */
  const ask = async (question: string, edit?: string) => {
    if (busy) return
    const before = cur
    setBusy(true); setErr(""); setNote(""); if (!edit) setQ(question)
    try {
      if (!edit) setCur({ question, body: "" })
      let body = await run(question, edit ? { previous: cur!.body, request: edit } : {}, (b) => !edit && setCur({ question, body: b }))
      for (let i = 0, p = problems(question, body); p && i < 2; i++, p = problems(question, body)) {
        setNote("The view was incomplete, so it is being corrected…")
        body = await run(question, { previous: body, request: `Correct this view. What is wrong:\n${p}` }, () => {})
      }
      setCur({ question, body }); setChange("")
      if (before?.body) setPast((x) => [...x.slice(-19), before])
    } catch (e) { setErr((e as Error).message); if (before?.body) setCur(before) }
    setNote(""); setBusy(false)
  }
  const back = () => { const p = past[past.length - 1]; setPast(past.slice(0, -1)); setCur(p); setQ(p.question); setErr("") }
  return (
    <div className="flex flex-col gap-3">
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); ask(q) }}><Input aria-label="Question" className="max-w-xl" placeholder="What do you want to see?" value={q} onChange={(e) => setQ(e.target.value)} /><Button type="submit" disabled={!q.trim() || busy || !ready}>{busy ? "Drawing…" : "Draw"}</Button></form>
      {!ready && <NoModel />}
      {saved && saved.length > 0 && <div className="flex flex-wrap gap-1.5">{saved.map((v) => <Button key={v.id} size="sm" disabled={busy} variant={cur?.id === v.id ? "secondary" : "outline"} onClick={() => { setErr(""); setCur(v); setQ(v.question) }}>{v.title}</Button>)}</div>}
      {ready && saved?.length === 0 && !cur && !busy && <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">For example{EXAMPLES.map((x) => <Button key={x} size="sm" variant="outline" onClick={() => { setQ(x); ask(x) }}>{x}</Button>)}</div>}
      {busy && !cur?.body && <Loading rows={5} />}
      {err && <Problem>{err}</Problem>}
      {cur && cur.body && <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">{past.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={back}><Icon of={ArrowLeft01Icon} />Back</Button>}
          {!cur.id ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act("Save view", () => api("POST", "/views", { title: cur.question.slice(0, 60), question: cur.question, body: cur.body, box })).then(() => reload())}><Icon of={FloppyDiskIcon} />Save view</Button>
          : <IconButton icon={Delete02Icon} label="Delete this view" onClick={() => sure({ title: "Delete this view?", text: "The knowledge it shows stays.", label: "Delete", go: () => act("Delete view", () => api("DELETE", `/views/${cur.id}`)).then(() => { setCur(null); reload() }) })} />}
          <Button size="sm" variant="outline" disabled={busy || !ready} onClick={() => ask(cur.question)}><Icon of={ReloadIcon} />Draw again</Button>
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); ask(cur.question, change) }}><Input aria-label="Change this view" className="h-7 w-72" placeholder="Change this view" value={change} onChange={(e) => setChange(e.target.value)} /><Button size="sm" type="submit" variant="outline" disabled={busy || !ready || !change.trim()}>{busy && change ? "Changing…" : "Change"}</Button></form>
          {note && <span className="text-xs text-muted-foreground">{note}</span>}</div>
        <AskCtx.Provider value={ready ? ask : null}><Renderer queryLoader={null} key={cur.id ?? cur.question} response={cur.body} library={library} isStreaming={busy} toolProvider={tools} onAction={() => {}} /></AskCtx.Provider></div>}{confirm}
    </div>
  )
}

/** Recorded chains, drawn through OpenUI without asking a model. */
function Chains({ box, tags }: { box: number | null; tags: string[] }) {
  const { data, error } = usePoll<{ name: string; steps: number; links: number; tags: string[]; updated_at: number }[]>(`/chains?${new URLSearchParams(where(box, tags))}`, 5000)
  const [pick, setPick] = useState<string | null>(null)
  const cur = data?.find((c) => c.name === pick) ?? data?.[0]
  if (error) return <Problem>{error}</Problem>
  if (!data) return <Loading />
  if (!cur) return <None>{tags.length ? "No chain has these tags." : "No chains yet. Agents record them step by step, for example while they trace a problem."}</None>
  const q = JSON.stringify(cur.name)
  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap gap-1.5">{data.map((c) => <Button key={c.name} size="sm" variant={c === cur ? "secondary" : "outline"} title={c.tags.map((t) => `#${t}`).join(" ") || undefined} onClick={() => setPick(c.name)}>{c.name}<span className="text-muted-foreground">{c.steps} steps</span></Button>)}</div>
    <Expect.Provider value={cur.steps > 0}><Renderer queryLoader={null} key={`${cur.name} ${cur.updated_at} ${cur.steps} ${cur.links}`} library={library} isStreaming={false} toolProvider={tools} onAction={() => {}} response={`root = Stack([graph])\nc = Query("query_chain", {chain: ${q}}, {steps: [], links: []})\ngraph = ChainGraph(${q}, c.steps, c.links)`} /></Expect.Provider></div>
}

export function Knowledge({ ready }: { ready: boolean }) {
  const [tab, setTab] = useState("list")
  const [box, setBox] = useState<number | null>(null)
  const { data: boxes } = usePoll<Boxes>("/boxes", 4000)
  const [tags, setTags] = useState<string[]>([])
  const { data: filters } = usePoll<Filters>(`/knowledge/filters?${new URLSearchParams(where(box))}`, 5000)
  const [bar, setBar] = useState<HTMLElement | null>(null)
  return <Page title="Knowledge">
    {boxes ? <BoxBar d={boxes} box={box} pick={setBox} /> : <Loading rows={1} />}
    <Tabs value={tab} onValueChange={(v) => setTab(String(v))}><div className="flex flex-wrap items-center gap-2"><TabsList>{([["list", "List", ListViewIcon], ["chains", "Chains", HierarchyIcon], ["views", "Views", ChartHistogramIcon]] as const).map(([v, l, i]) => <TabsTrigger key={v} value={v}><Icon of={i} />{l}</TabsTrigger>)}</TabsList><TagFilter all={filters?.tags ?? []} tags={tags} set={setTags} /><div ref={setBar} /></div>
      <TabsContent value="list">{bar && <Entries box={box} page={{ filters: filters ?? NONE, tags, setTags }} boxes={boxes ?? undefined} bar={bar} />}</TabsContent><TabsContent value="chains"><Chains box={box} tags={tags} /></TabsContent><TabsContent keepMounted value="views"><Views key={String(box)} ready={ready} box={box} tags={tags} /></TabsContent></Tabs></Page>
}
