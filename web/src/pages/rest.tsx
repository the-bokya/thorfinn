import { type DragEvent, type FormEvent, useState } from "react"
import { Add01Icon, AiChat02Icon, CancelCircleIcon, CheckmarkCircle02Icon, DashboardSquare01Icon, Delete02Icon, LinkSquare02Icon, Notification03Icon, Shield01Icon, StopCircleIcon, TransactionHistoryIcon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Popover } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { OpenCode } from "@/components/opencode"
import { Dot, Loading, None, Notice, Page, Problem, Row, SaveBar, Section, Status, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { PolicyEditor } from "@/components/policy-editor"
import { ScopeEditor } from "@/components/scope-editor"
import { ModelSelect } from "@/components/model-select"
import { act, ago, api, type Approval, type Sandbox, type State, useDraft, usePoll } from "@/lib/api"
import { AutoApprove, LiveView, Request, requestsOf } from "@/components/live"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { drag, useDrop } from "@/lib/dnd"
import { PublicIps, useNet } from "@/components/ips"
import { Alerts, TelegramBot } from "@/components/alerts"
import { GithubToken } from "@/components/github"
import { MainOp, MoreMenu } from "@/components/sandbox-actions"
import { useAdmin } from "@/lib/me"
import { cn } from "@/lib/utils"
import { Events } from "./sandbox"

/** What was decided lately. The command comes first, without the change of folder that most start with. */
function Decided({ list, state }: { list: Approval[]; state: State }) {
  return <div className="flex flex-col divide-y">{list.map((a) => {
    const x = a.args as Record<string, unknown>, ok = a.status === "approved" || a.status === "done", cmd = x.command ?? (x.resources as string[] | undefined)?.join(" ")
    return <div key={a.id} className="flex h-7 items-center gap-2" title={[cmd, a.result].filter(Boolean).join("\n\n") || undefined}><Icon of={ok ? CheckmarkCircle02Icon : CancelCircleIcon} className={cn("size-3.5 shrink-0", !ok && "text-destructive")} /><span className="sr-only">{a.status}</span>
      <span className={cn("min-w-0 flex-1 truncate", !!cmd && "font-mono text-[11px]")}>{cmd ? String(cmd).replace(/^cd \S+ *(&&|;) */, "") : a.action.replaceAll("_", " ")}</span><span className="meta max-w-24 shrink-0 truncate">{state.sandboxes.find((s) => s.id === x.sandbox_id)?.name}</span><span className="meta shrink-0">{ago(a.created_at)}</span></div> })}</div>
}

function OrchestratorPane({ o, state }: { o: Sandbox; state: State }) {
  const [tab, setTab] = useState("chat")
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const mine = requestsOf(state, o.id), waiting = mine.filter((a) => a.status === "pending"), past = mine.filter((a) => a.status !== "pending").slice(0, 12)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="min-h-0 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><TabsList>{([["chat", "Agent", AiChat02Icon], ["live", "Live", DashboardSquare01Icon], ["alerts", "Alerts", Notification03Icon]] as const).map(([v, l, i]) => <TabsTrigger key={v} value={v}><Icon of={i} />{l}</TabsTrigger>)}</TabsList>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-0.5"><div ref={setBar} hidden={tab === "alerts"} className="flex min-w-0 flex-1 justify-end" />
            <Popover label="Auto-approve" trigger={<Button variant="ghost" className="text-muted-foreground"><Icon of={Shield01Icon} />{state.auto.calls && state.auto.requests ? "Approves all" : state.auto.calls || state.auto.requests ? "Approves some" : "Asks you"}</Button>}><AutoApprove state={state} /></Popover>
            {past.length > 0 && <Popover label="Decided requests" trigger={<Button size="icon" variant="ghost" className="text-muted-foreground" aria-label="Decided requests" title="Decided requests"><Icon of={TransactionHistoryIcon} /></Button>}><p className="font-medium">Decided</p><Decided list={past} state={state} /></Popover>}</div></div>
        <TabsContent keepMounted value="chat" className="flex min-h-0 flex-col">{o.status === "running" ? <OpenCode id={o.id} base="orchestrator" ready={o.model_ready} bar={tab === "chat" ? bar : null} />
          : <div className="grid h-full place-items-center"><None action={<MainOp s={o} />}>{o.name} is {o.status === "error" ? "not running" : o.status}.</None></div>}</TabsContent>
        <TabsContent value="live" className="min-h-0 overflow-auto"><LiveView id={o.id} state={state} bar={bar} /></TabsContent>
        <TabsContent value="alerts" className="min-h-0 overflow-auto"><Alerts id={o.id} /></TabsContent>
      </Tabs>
      {waiting.length > 0 && <aside className="flex shrink-0 flex-col gap-2 overflow-auto text-xs max-lg:order-first max-lg:max-h-[40svh] lg:w-72"><h2 className="flex h-8 items-center font-medium">Waiting for you</h2>{waiting.map((a) => <Request key={a.id} a={a} state={state} />)}</aside>}
    </div>
  )
}

/** Drag a tab to move it, or press Shift and an arrow key. Sandboxes and files are not dropped here. */
function OrchTab({ o, on, waiting, open, place, shift }: { o: Sandbox; on: boolean; waiting: number; open: () => void; place: (id: string, after: boolean) => void; shift: (n: number) => void }) {
  const [after, setAfter] = useState(false)
  const { over, props } = useDrop((d) => d.kind === "tab" && d.id !== o.id, (d) => { if (d.kind === "tab") place(d.id, after) })
  const side = (e: DragEvent<HTMLElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAfter(e.clientX > b.left + b.width / 2) }
  return (
    <div {...drag(() => ({ kind: "tab", id: o.id }), () => o.name)} {...props} onDragOver={(e) => { side(e); props.onDragOver(e) }} className={cn("relative shrink-0 cursor-grab", over && "before:absolute before:inset-y-0 before:w-0.5 before:rounded-full before:bg-foreground", over && (after ? "before:-right-[3px]" : "before:-left-[3px]"))}>
      <Button role="tab" aria-selected={on} variant={on ? "secondary" : "ghost"} className={cn("gap-1.5", !on && "text-muted-foreground")} onClick={open} onKeyDown={(e) => { if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); shift(e.key === "ArrowLeft" ? -1 : 1) } }}>
        <Dot s={o} />{o.name}{waiting > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] leading-4 text-primary-foreground">{waiting}</span>}</Button>
    </div>
  )
}

/** A bar with one tab per orchestrator. Opened ones stay alive, so switching does not reload them. */
export function Orchestrator({ state, stopAll }: { state: State; stopAll: () => void }) {
  const [order, setOrder] = useState<string[]>(() => { try { return JSON.parse(localStorage.orchestrators ?? "[]") } catch { return [] } })
  const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i }     // new ones come last
  const all = state.sandboxes.filter((s) => s.role === "orchestrator").sort((a, b) => at(a.id) - at(b.id) || a.created_at - b.created_at)
  const put = (id: string, to: number) => { const l = all.map((o) => o.id).filter((x) => x !== id); l.splice(Math.max(0, to), 0, id); setOrder(l); localStorage.orchestrators = JSON.stringify(l) }
  const [pick, setPick] = useState<string | null>(null)
  const [seen, setSeen] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const cur = all.find((o) => o.id === pick) ?? all[0]
  const open = (id: string) => { if (cur) setSeen((s) => [...new Set([...s, cur.id, id])]); setPick(id); setAdding(false) }
  const waiting = (id: string) => requestsOf(state, id).filter((a) => a.status === "pending").length
  const create = async (e: FormEvent) => { e.preventDefault(); setBusy(true); let id = ""; const ok = await act("Create orchestrator", async () => { id = (await api<{ id: string }>("POST", "/orchestrator", { name })).id }); setBusy(false); if (ok) { setName(""); open(id) } }
  const own = cur ? state.sandboxes.filter((s) => s.owner === cur.id) : []
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-3 py-2">
      <h1 className="sr-only">Orchestrators</h1>
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5 border-b pb-2">
        <div role="tablist" aria-label="Orchestrators" className="flex min-w-0 items-center gap-1 overflow-x-auto p-0.5 -m-0.5">
          {all.map((o, i) => <OrchTab key={o.id} o={o} on={o === cur} waiting={waiting(o.id)} open={() => open(o.id)} place={(id, after) => { const from = all.findIndex((x) => x.id === id), to = i + (after ? 1 : 0); put(id, from >= 0 && from < to ? to - 1 : to) }} shift={(n) => put(o.id, i + n)} />)}
          {adding ? <form className="flex shrink-0 gap-1.5" onSubmit={create} onKeyDown={(e) => e.key === "Escape" && setAdding(false)}><Input autoFocus aria-label="Name" className="w-40" maxLength={40} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" disabled={busy}>{busy ? "Starting…" : "Create"}</Button><Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></form>
            : all.length > 0 && <IconButton icon={Add01Icon} size="icon" label="New orchestrator" onClick={() => setAdding(true)} />}
        </div>
        <div className="ml-auto flex items-center gap-1.5 text-xs">{cur && <><Status value={cur.status} /><a href="#/" className="text-muted-foreground underline-offset-2 hover:underline">{own.length} {own.length === 1 ? "sandbox" : "sandboxes"}</a><span className="w-1" /><IconButton icon={LinkSquare02Icon} size="icon" label="Terminal, prompt, network and history" nativeButton={false} render={<a href={`#/sandbox/${cur.id}/terminal`} />} /><MoreMenu s={cur} state={state} size="icon" /><MainOp s={cur} /></>}
          <Button variant="destructive" onClick={stopAll}><Icon of={StopCircleIcon} />Stop all agents</Button></div>
      </div>
      {/* Always in the same order: moving an iframe in the page would reload it. */}
      {all.filter((o) => o === cur || seen.includes(o.id)).sort((a, b) => a.id.localeCompare(b.id)).map((o) => <div key={o.id} role="tabpanel" hidden={o !== cur} className="flex min-h-0 flex-1 flex-col"><OrchestratorPane o={o} state={state} /></div>)}
      {!cur && !adding && <None action={state.model_ready ? <Button onClick={() => setAdding(true)}><Icon of={Add01Icon} />New orchestrator</Button> : <Button nativeButton={false} render={<a href="#/settings" />}>Add a model provider</Button>}>An agent that creates and runs sandboxes for you.</None>}
    </div>
  )
}

export function Network({ state }: { state: State }) {
  const { data, error } = useNet(), admin = useAdmin()
  const asked = state.approvals.filter((a) => a.whose && a.status === "pending")      // what users' agents want and only an admin can allow
  const save = (which: string) => (p: unknown) => act("Save rules", () => api("PUT", `/network/policy/${which}`, p))
  return (
    <Page title="Network">
      {error && <Problem>{error}</Problem>}
      {!data ? !error && <Loading /> : <div className="flex flex-col gap-5">{asked.length > 0 && <Section title="Users ask for"><div className="grid max-w-3xl grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-2">{asked.map((a) => <Request key={a.id} a={a} state={state} />)}</div></Section>}
        {admin && <PublicIps net={data} sandboxes={state.sandboxes} />}
        {admin && <Section title="Rules for the whole server" info="They hold for the sandboxes of every user. A block here cannot be overridden by a sandbox's own rules."><PolicyEditor noDefault value={data.global_policy} onSave={save("global")} /></Section>}
        <Section title="Starting rules for your new sandboxes"><PolicyEditor value={data.default_policy} onSave={save("default")} /></Section></div>}
    </Page>
  )
}

export function Activity({ state }: { state: State }) {
  const [bar, setBar] = useState<HTMLElement | null>(null)
  return <Page title="Activity" actions={<div ref={setBar} />}>{bar && <Events state={state} bar={bar} />}</Page>
}

type Learn = { state: string; done: number; total: number; error: string | null; stats: { examples: number; table: Record<string, Record<string, number>> } | null }
/** How far Laya has learned the saved prompt, and how well it does on examples it was not taught. */
function LayaStatus() {
  const { data: d, reload } = usePoll<Learn>("/classifier/laya", 3000)
  const [t, setT] = useState({ task: "", command: "" })
  const [out, setOut] = useState<{ decision: string; reason: string; seconds: number } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!d) return <Loading rows={1} />
  const working = d.state === "labelling" || d.state === "fitting", rows = ["allow", "ask", "deny"], say: Record<string, string> = { allow: "Allowed", ask: "Asks you", deny: "Denied" }
  const relearn = <Button size="sm" variant="outline" disabled={working} onClick={() => act("Teach Laya", () => api("POST", "/classifier/laya/learn")).then(reload)}>{d.stats ? "Teach again" : "Teach Laya"}</Button>
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg bg-muted/60 p-2.5">
      <div className="flex items-center gap-2"><span className="flex-1">{working ? (d.state === "fitting" ? "Learning…" : `A model is reading the examples: ${Math.round(d.done)} of ${d.total}`) : d.state === "ready" ? `Laya has learned this prompt from ${d.stats?.examples} made-up commands.` : d.error ?? "Laya has not learned this prompt yet."} {d.state !== "ready" && "Until it has, you are asked."}</span>{relearn}</div>
      {d.stats && <table className="w-full max-w-md"><caption className="pb-1 text-left text-muted-foreground">Checked on examples it had not seen</caption><thead><tr className="text-left"><th className="font-normal text-muted-foreground">The model said</th>{rows.map((c) => <th key={c} className="font-normal text-muted-foreground">{say[c]}</th>)}</tr></thead>
        <tbody>{rows.map((a) => <tr key={a} className="border-t"><td className="py-0.5">{{ allow: "Allow", ask: "Ask", deny: "Deny" }[a]}</td>{rows.map((c) => <td key={c} className="tabular-nums">{d.stats?.table[a][c]}</td>)}</tr>)}</tbody></table>}
      {d.state === "ready" && <form className="flex flex-col gap-1.5" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setOut(null); await act("Try command", async () => setOut(await api("POST", "/classifier/try", t))); setBusy(false) }}>
        <div className="flex gap-1.5"><Input aria-label="Task" className="w-40 bg-background" placeholder="Task (optional)" value={t.task} onChange={(e) => setT({ ...t, task: e.target.value })} /><Input aria-label="Command" required className="bg-background" placeholder="Command to check (not run)" value={t.command} onChange={(e) => setT({ ...t, command: e.target.value })} /><Button type="submit" variant="outline" disabled={busy}>{busy ? "Checking…" : "Try"}</Button></div>
        {out && <p><span className="font-medium">{say[out.decision]}</span> <span className="text-muted-foreground">{out.reason}, {out.seconds} s</span></p>}</form>}
    </div>
  )
}

type C = { mode: string; actions: string[]; url: string; key: string; model: string; prompt: string; second?: boolean }
const ACTIONS: Record<string, string> = { shell: "Shell commands", edit: "File edits", webfetch: "Web pages", external_directory: "Files outside the work folder" }
function Classifier({ value, all }: { value: C; all: string[] }) {
  const d = useDraft(value), c = d.v ?? value, set = (x: Partial<C>) => d.set({ ...c, ...x })
  return (
    <>
      <Row label="Agent actions" info="If the classifier fails or is unsure, you are asked. An agent with root can get around this, so use network rules for hard limits."><NativeSelect aria-label="Classifier" className="w-full max-w-72" value={c.mode} onChange={(e) => set({ mode: e.target.value })}><O value="off">Not checked</O><O value="user">Always ask me</O><O value="laya">Laya, on this server</O><O value="model">Let a model decide</O><O value="http">Use my own classifier</O></NativeSelect>
        {c.mode !== "off" && <div className="flex flex-wrap gap-x-4 gap-y-1.5">{all.map((a) => <label key={a} className="flex items-center gap-1.5"><Checkbox checked={c.actions.includes(a)} onCheckedChange={(on) => set({ actions: on ? [...c.actions, a] : c.actions.filter((x) => x !== a) })} />{ACTIONS[a] ?? a}</label>)}</div>}</Row>
      {c.mode === "model" && <><Row label="Model"><ModelSelect scope="global" inherit value={c.model} onPick={(model) => set({ model })} /></Row><Row label="Rules"><Textarea aria-label="Rules" value={c.prompt} onChange={(e) => set({ prompt: e.target.value })} /></Row></>}
      {c.mode === "laya" && <><Row label="Laya's rules" info="After you save, Laya learns them in about a minute. It then judges shell commands on this server. For other actions you are asked."><Textarea aria-label="Laya's rules" className="max-h-60" value={c.prompt} onChange={(e) => set({ prompt: e.target.value })} />{value.mode === "laya" && <LayaStatus />}</Row>
        <Row label="Laya's teacher"><ModelSelect scope="global" inherit value={c.model} onPick={(model) => set({ model })} /><label className="flex items-center gap-1.5"><Checkbox checked={c.second ?? false} onCheckedChange={(on) => set({ second: on === true })} />When Laya is unsure, ask this model before me</label></Row></>}
      {c.mode === "http" && <><Row label="Address" info={'Gets the action as JSON by POST. Answers {"decision": "allow", "deny" or "ask", "reason": "…"}.'}><Input aria-label="Address" value={c.url} placeholder="https://…" onChange={(e) => set({ url: e.target.value })} /></Row><Row label="Key" info="Sent as a bearer token."><Input aria-label="Key" value={c.key} autoComplete="off" onFocus={(e) => e.target.select()} onChange={(e) => set({ key: e.target.value })} /></Row></>}
      {d.dirty && <Row label=""><SaveBar dirty label="Save checks" save={() => act("Save checks", () => api("PUT", "/classifier", c))} undo={d.undo} /></Row>}
    </>
  )
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="flex flex-col gap-2.5 border-t pt-3 first:border-t-0 first:pt-0"><h2 className="text-xs font-medium">{title}</h2>{children}</section>

export function Settings({ state }: { state: State }) {
  const { data, error } = usePoll<{ orchestrator_max: number; classifier: C; classifier_actions: string[] }>("/settings", 3_600_000)
  const max = useDraft(data ? String(data.orchestrator_max) : undefined)
  const [confirm, ask] = useConfirm()
  return (
    <Page title="Settings">
      {!state.model_ready && <Notice>Add a provider and choose a model.</Notice>}{error && <Problem>{error}</Problem>}
      <div className="flex max-w-3xl flex-col gap-4">
        <Group title="Models, prompt and keys"><ScopeEditor scope="global" /></Group>
        <Group title="Approvals">{data ? <Classifier value={data.classifier} all={data.classifier_actions} /> : !error && <Loading />}<Row label="Auto-approve" info="For all your sandboxes. All of it is listed in Activity."><AutoApprove bare state={state} /></Row></Group>
        <Group title="Telegram"><TelegramBot /></Group>
        <Group title="GitHub"><GithubToken /></Group>
        <Group title="Limits"><Row label="Sandboxes in total" info="Your orchestrators cannot add one beyond this. You can."><div className="flex items-center gap-1.5"><Input aria-label="Sandboxes in total" type="number" min={0} max={200} className="w-20" value={max.v ?? ""} onChange={(e) => max.set(e.target.value)} /><SaveBar dirty={max.dirty && !!max.v} save={() => act("Save limit", () => api("PUT", "/settings", { orchestrator_max: +max.v! }))} undo={max.undo} /></div></Row></Group>
        {state.templates.length > 0 && <Group title="Templates"><div className="divide-y rounded-lg border text-xs">{state.templates.map((t) => <div key={t.id} className="flex h-8 items-center gap-2 pr-1 pl-2.5"><span className="flex-1 truncate">{t.name}</span><span className="text-muted-foreground">{t.disk_gib} GB</span><IconButton icon={Delete02Icon} label={`Delete ${t.name}`} onClick={() => ask({ title: `Delete the template “${t.name}”?`, text: "Sandboxes made from it stay.", label: "Delete", go: () => act("Delete template", () => api("DELETE", `/snapshots/${t.id}`)) })} /></div>)}</div></Group>}
      </div>{confirm}
    </Page>
  )
}
