import { type ReactNode, useRef, useState } from "react"
import { AiChat02Icon, ArrowLeft01Icon, BookOpen01Icon, Camera01Icon, ComputerTerminal01Icon, Copy01Icon, Delete02Icon, GitForkIcon, Globe02Icon, Key01Icon, PackageIcon, TransactionHistoryIcon, UndoIcon, Upload01Icon } from "@hugeicons/core-free-icons"
import { upload, useDrop } from "@/lib/dnd"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SandboxIps, useNet } from "@/components/ips"
import { OpenCode } from "@/components/opencode"
import { Into, Loading, Meter, None, Problem, Section, Status, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { Spark } from "@/components/spark"
import { PolicyEditor } from "@/components/policy-editor"
import { MainOp, MoreMenu, useActions } from "@/components/sandbox-actions"
import { ScopeEditor } from "@/components/scope-editor"
import { Terminal } from "@/components/terminal"
import { act, ago, api, exact, type Policy, type Sandbox, type State, until, usePoll } from "@/lib/api"
import { useMe } from "@/lib/me"
import { cn } from "@/lib/utils"
import { Entries } from "./knowledge"

export type Ev = { id: number; at: number; actor: string; action: string; detail: Record<string, unknown>; sandbox_id: string | null; sandbox_name: string | null }
const say = (v: unknown) => (typeof v === "object" ? JSON.stringify(v) : String(v))
/** The part of an event worth reading first. */
const gist = (e: Ev) => { const d = e.detail; return d.resource ? String(d.resource) : d.text ? String(d.text) : Object.entries(d).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k.replaceAll("_", " ")} ${say(v)}`).join(", ") }

/** What happened, newest first. A line opens to show everything. */
export function Events({ sandbox, state, bar }: { sandbox?: string; state?: State; bar?: HTMLElement | null }) {
  const { data, error } = usePoll<Ev[]>(`/events?${new URLSearchParams({ limit: "500", ...(sandbox ? { sandbox_id: sandbox } : {}) })}`, 4000)
  const [q, setQ] = useState("")
  const [who, setWho] = useState("")
  const [open, setOpen] = useState(0), me = useMe()
  if (!data) return error ? <Problem>{error}</Problem> : <Loading />
  const actors = [...new Set(data.map((e) => e.actor))].sort(), w = q.toLowerCase()
  const rows = data.filter((e) => (!who || (who === "-classifier" ? e.actor !== "classifier" : e.actor === who)) && (!w || `${e.action} ${e.sandbox_name ?? ""} ${JSON.stringify(e.detail)}`.toLowerCase().includes(w)))
  return (
    <div className="flex flex-col gap-2">
      <Into to={bar}><div className="flex items-center gap-1.5"><Input data-search aria-label="Search events" className="w-48" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <NativeSelect aria-label="By" value={who} onChange={(e) => setWho(e.target.value)}><O value="">By anyone</O>{actors.includes("classifier") && <O value="-classifier">All but the classifier</O>}{actors.map((a) => <O key={a} value={a}>{a === me.name ? "You" : a}</O>)}</NativeSelect></div></Into>
      {error && <Problem>{error}</Problem>}
      {rows.length === 0 ? <None>{q || who ? "Nothing matches." : "Nothing has happened yet."}</None> : <div className="divide-y overflow-hidden rounded-lg border text-xs">{rows.map((e) => (
        <div key={e.id}><button type="button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? 0 : e.id)} className="flex h-7 w-full items-center gap-3 px-2.5 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted">
          <span className="w-16 shrink-0 text-[11px] text-muted-foreground tabular-nums" title={exact(e.at)}>{ago(e.at)}</span>{!sandbox && <span className="w-32 shrink-0 truncate font-medium">{e.sandbox_name ?? (e.sandbox_id ? <span className="font-normal text-muted-foreground">Deleted</span> : "")}</span>}
          <span className="w-20 shrink-0 truncate text-muted-foreground max-sm:hidden">{e.actor === me.name ? "You" : e.actor}</span><span className={cn("shrink-0", (e.action.includes("failed") || e.action === "deny") && "text-destructive")}>{e.action}</span><span className={cn("truncate text-muted-foreground", !!e.detail.resource && "font-mono text-[11px]")}>{gist(e)}</span></button>
          {open === e.id && <div className="flex items-start gap-2 bg-muted/50 px-2.5 py-2"><dl className="grid min-w-0 flex-1 grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1"><dt className="text-muted-foreground">When</dt><dd>{exact(e.at)}</dd>{e.sandbox_id && !sandbox && <><dt className="text-muted-foreground">Sandbox</dt><dd>{state?.sandboxes.some((s) => s.id === e.sandbox_id) ? <a className="underline underline-offset-2" href={`#/sandbox/${e.sandbox_id}`}>{e.sandbox_name}</a> : `${e.sandbox_id}, deleted`}</dd></>}
            {Object.entries(e.detail).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k[0].toUpperCase() + k.slice(1).replaceAll("_", " ")}</dt><dd className={cn("max-h-60 overflow-auto break-words whitespace-pre-wrap", k === "resource" && "font-mono text-[11px]")}>{say(v)}</dd></div>)}</dl>
            <IconButton icon={Copy01Icon} label="Copy" onClick={() => act("Copy", () => navigator.clipboard.writeText(e.detail.resource ? String(e.detail.resource) : JSON.stringify(e.detail, null, 1)))} /></div>}</div>))}</div>}
      {data.length === 500 && <p className="meta">Only the last 500 are shown.</p>}
    </div>
  )
}

function Network({ s }: { s: State["sandboxes"][0] }) {
  const net = useNet().data
  const seen = usePoll<{ host: string; port: number; verdict: string; hits: number; last: number }[]>(`/network/${s.id}/seen`, 4000).data
  const save = (p: Policy) => act("Save rules", () => api("PUT", `/network/policy/${s.id}`, p))
  return (
    <div className="flex flex-col gap-5">
      <Section title="Outbound rules" info={<>Blocks win over allows. The server, other sandboxes and private networks are always blocked.{net && net.global_policy.rules.length > 0 && ` ${net.global_policy.rules.length} global rules also apply.`}</>}><PolicyEditor value={s.policy} onSave={save} /></Section>
      <SandboxIps s={s} />
      <Section title="Recently contacted" info="Port 53 is a name lookup.">
        {seen?.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet. Sites are listed while domain rules are in use.</p>}
        {seen && seen.length > 0 && <div className="w-fit max-w-full overflow-hidden rounded-lg border"><Table><TableHeader><TableRow><TableHead>Site</TableHead><TableHead>Port</TableHead><TableHead>Result</TableHead><TableHead>Times</TableHead><TableHead>Last</TableHead><TableHead /></TableRow></TableHeader><TableBody>
          {seen.map((x) => <TableRow key={x.host + x.port + x.verdict}><TableCell className="font-mono">{x.host}</TableCell><TableCell>{x.port}</TableCell><TableCell>{x.verdict === "blocked" ? <Badge variant="destructive">Blocked</Badge> : <Badge variant="secondary">Allowed</Badge>}</TableCell><TableCell>{x.hits}</TableCell><TableCell>{ago(x.last)}</TableCell>
            <TableCell>{x.verdict === "blocked" && s.policy.default === "deny" && x.host.includes(".") && <Button size="xs" variant="outline" onClick={() => save({ ...s.policy, rules: [...s.policy.rules, { action: "allow", type: "domain", value: x.host, ports: x.port === 53 ? "80,443" : String(x.port), proto: "any", note: "" }] })}>Allow</Button>}</TableCell></TableRow>)}
        </TableBody></Table></div>}</Section>
    </div>
  )
}

const stamp = () => { const d = new Date(); return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` }
function Snapshots({ s }: { s: Sandbox }) {
  const { data, error } = usePoll<{ id: string; name: string; has_memory: number; created_at: number }[]>(`/snapshots/${s.id}`, 5000)
  const [name, setName] = useState(stamp)
  const { fork } = useActions()
  const [confirm, ask] = useConfirm()
  const save = (template: boolean) => act(template ? "Save template" : "Take snapshot", () => api("POST", `/snapshots/${s.id}`, { name, template })).then((ok) => ok && setName(stamp()))
  return (
    <div className="flex max-w-3xl flex-col gap-2">
      <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); save(false) }}><Input aria-label="Name" className="w-56" required value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} /><Button type="submit" disabled={!name.trim()}><Icon of={Camera01Icon} />Take snapshot</Button><Button type="button" variant="outline" disabled={!name.trim()} onClick={() => save(true)}><Icon of={PackageIcon} />Save as template</Button></form>
      <p className="meta">A snapshot of a running sandbox includes its memory. A template is the disk only, to start new sandboxes from.</p>
      {error && <Problem>{error}</Problem>}{!data && !error && <Loading />}
      {data && data.length > 0 && <div className="divide-y rounded-lg border">{data.map((x) => <div key={x.id} className="group flex h-8 items-center gap-2 pr-1 pl-2.5 text-xs"><span className="truncate font-medium">{x.name}</span><span className="text-muted-foreground">{x.has_memory ? "Disk and memory" : "Disk"}</span><span className="flex-1 truncate text-muted-foreground" title={exact(x.created_at)}>{ago(x.created_at)}</span>
        <Button size="sm" variant="ghost" onClick={() => fork(s, x)}><Icon of={GitForkIcon} />Fork</Button>
        <Button size="sm" variant="ghost" onClick={() => ask({ title: `Restore “${x.name}”?`, text: "The sandbox's current disk and memory are replaced.", label: "Restore", go: () => act("Restore", () => api("POST", `/restore/${s.id}/${x.id}`)) })}><Icon of={UndoIcon} />Restore</Button>
        <IconButton icon={Delete02Icon} label={`Delete ${x.name}`} onClick={() => ask({ title: `Delete “${x.name}”?`, text: "You cannot restore from it afterwards.", label: "Delete", go: () => act("Delete snapshot", () => api("DELETE", `/snapshots/${x.id}`)) })} /></div>)}</div>}{confirm}
    </div>
  )
}

const TABS = [["agent", "Agent", AiChat02Icon], ["terminal", "Terminal", ComputerTerminal01Icon], ["prompt", "Prompt and keys", Key01Icon], ["network", "Network", Globe02Icon], ["snapshots", "Snapshots", Camera01Icon], ["knowledge", "Knowledge", BookOpen01Icon], ["history", "History", TransactionHistoryIcon]] as const

/** The tab is part of the address, so a reload or a link comes back to it. */
export function SandboxPage({ id, tab: at, state }: { id: string; tab: string; state: State }) {
  const s = state.sandboxes.find((x) => x.id === id), tab = TABS.some(([v]) => v === at) ? at : "agent"
  const seen = useRef(new Set<string>()); seen.current.add(tab)       // opened tabs stay alive, so the agent, the terminal and drafts keep their place
  const [bar, setBar] = useState<HTMLElement | null>(null), [events, setEvents] = useState<HTMLElement | null>(null)
  const { fork } = useActions()
  const file = useRef<HTMLInputElement>(null)
  const { can, over, props } = useDrop((d) => d.kind === "files" && s?.role === "sandbox" && s.status === "running", (_, f) => { if (s) upload(s, f) })
  if (!s) return <div className="grid h-full place-items-center p-4"><None action={<Button variant="outline" nativeButton={false} render={<a href="#/" />}><Icon of={ArrowLeft01Icon} />Back to sandboxes</Button>}>This sandbox no longer exists.</None></div>
  const parent = state.sandboxes.find((x) => x.id === s.parent_id), on = s.status === "running", box = s.role === "sandbox"
  const off = <div className="grid h-full place-items-center"><None action={<MainOp s={s} />}>{s.name} is {s.status === "error" ? "not running" : s.status}.</None></div>
  const pane = (v: string, body: ReactNode, cls = "overflow-auto") => <TabsContent keepMounted value={v} className={cn("min-h-0", cls)}>{seen.current.has(v) && body}</TabsContent>
  const num = "flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums"
  return (
    <div {...props} data-drop="page" className="relative flex h-full min-h-0 flex-col gap-2 px-3 py-2">{can && <div className={cn("pointer-events-none absolute inset-1 z-40 rounded-lg border-2 border-dashed border-foreground/40", over && "border-solid border-foreground")}><span className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">Drop to upload to {s.name}</span></div>}
      <header className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2"><IconButton icon={ArrowLeft01Icon} label={box ? "All sandboxes" : "Orchestrators"} className="-mr-1" nativeButton={false} render={<a href={box ? "#/" : "#/orchestrator"} />} /><h1 className="truncate font-heading text-sm font-medium">{s.name}</h1><Status value={s.status} /></div>
        {on && s.cpu_percent != null && <span className={num}>CPU<Spark data={s.cpu_history} label={`CPU of ${s.name}`} />{s.cpu_percent}% of {s.vcpus}</span>}
        <span className={cn(num, "max-md:hidden")}>Memory<Meter s={s} of="memory" /></span><span className={cn(num, "max-md:hidden")}>Disk<Meter s={s} of="disk" /></span>
        {(parent || s.expires_at) && <span className="meta max-lg:hidden">{parent && <>Fork of <a className="underline-offset-2 hover:underline" href={`#/sandbox/${parent.id}`}>{parent.name}</a></>}{parent && s.expires_at && ", "}{s.expires_at && <span title={exact(s.expires_at)}>{parent ? "h" : "H"}ibernates in {until(s.expires_at)}</span>}</span>}
        <div className="ml-auto flex items-center gap-1.5">{box && on && <><input ref={file} type="file" multiple hidden onChange={(e) => { if (e.target.files) upload(s, e.target.files); e.target.value = "" }} /><Button variant="outline" onClick={() => file.current?.click()}><Icon of={Upload01Icon} />Upload</Button></>}<MainOp s={s} />{box && <Button disabled={s.status === "creating" || s.status === "starting"} onClick={() => fork(s)}><Icon of={GitForkIcon} />Fork</Button>}<MoreMenu s={s} state={state} size="icon" /></div>
      </header>
      {s.error && <Problem>{s.error}</Problem>}
      <Tabs className="min-h-0 flex-1" value={tab} onValueChange={(v) => { history.replaceState(null, "", `#/sandbox/${id}${v === "agent" ? "" : `/${v}`}`); window.dispatchEvent(new HashChangeEvent("hashchange")) }}>
        <div className="flex flex-wrap items-center gap-2"><TabsList>{TABS.map(([v, l, i]) => <TabsTrigger key={v} value={v} aria-label={l}><Icon of={i} /><span className="max-lg:hidden">{l}</span></TabsTrigger>)}</TabsList><div ref={setBar} hidden={tab !== "agent"} className="flex min-w-0 flex-1 justify-end" /><div ref={setEvents} hidden={tab !== "history"} /></div>
        {pane("agent", on ? <OpenCode id={s.id} base={box ? undefined : "orchestrator"} ready={s.model_ready} bar={bar} boss={state.sandboxes.find((o) => o.id === s.owner)} /> : off, "flex flex-col")}
        {pane("terminal", on ? <Terminal key={s.started_at} id={s.id} /> : off, "flex flex-col")}
        {pane("prompt", <ScopeEditor scope={`sandbox:${s.id}`} />)}{pane("network", <Network s={s} />)}{pane("snapshots", <Snapshots s={s} />)}{pane("knowledge", <Entries sandbox={s.id} />)}{pane("history", <Events sandbox={s.id} bar={events} />)}
      </Tabs>
    </div>
  )
}
