import { type ReactNode, useEffect, useMemo, useState } from "react"
import { Activity01Icon, Add01Icon, BookOpen01Icon, ComputerIcon, CpuIcon, GitForkIcon, Globe02Icon, HardDriveIcon, Logout01Icon, RamMemoryIcon, Search01Icon, Settings01Icon, StopCircleIcon, UserCircleIcon, UserMultiple02Icon, ViewIcon, WorkflowSquare01Icon } from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { Bar, Dot, Loading, Problem, useConfirm } from "@/components/bits"
import { Dock } from "@/components/dock"
import { Icon } from "@/components/icon"
import { Logo } from "@/components/logo"
import { Spark } from "@/components/spark"
import { type Command, Palette } from "@/components/palette"
import { ActionsProvider, OP_ICON, OPS, useActions } from "@/components/sandbox-actions"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { act, api, type Sandbox, Shown, type State, usePoll } from "@/lib/api"
import { Me, type User, useAdmin, useMe } from "@/lib/me"
import { cn } from "@/lib/utils"
import { Knowledge } from "@/pages/knowledge"
import { Account, FirstPassword, SignIn, Users } from "@/pages/people"
import { Activity, Network, Orchestrator, Settings } from "@/pages/rest"
import { SandboxPage } from "@/pages/sandbox"
import { Sandboxes } from "@/pages/sandboxes"

const NAV: [string, string, IconSvgElement][] = [["", "Sandboxes", ComputerIcon], ["orchestrator", "Orchestrators", WorkflowSquare01Icon], ["knowledge", "Knowledge", BookOpen01Icon], ["network", "Network", Globe02Icon], ["activity", "Activity", Activity01Icon], ["users", "Users", UserMultiple02Icon], ["settings", "Settings", Settings01Icon]]
const ADMIN = ["users"]
const useNav = () => { const admin = useAdmin(); return useMemo(() => NAV.filter(([p]) => admin || !ADMIN.includes(p)), [admin]) }
const signOut = () => api("POST", "/logout").finally(() => window.dispatchEvent(new Event("signed-out")))

const Tip = ({ label, children, side = "right" }: { label: ReactNode; children: React.ReactElement; side?: "right" | "bottom" }) => <Tooltip><TooltipTrigger delay={150} render={children} /><TooltipContent side={side}>{label}</TooltipContent></Tooltip>

/** Every sandbox at a glance, from any page. Click one to open it. */
/** Every orchestrator with its sandboxes below it, then the others. */
function Fleet({ cur, state }: { cur?: string; state: State }) {
  const waits = (s: Sandbox) => state.approvals.some((a) => a.status === "pending" && (a.by_id === s.id || a.args.sandbox_id === s.id))
  const orchs = state.sandboxes.filter((s) => s.role === "orchestrator"), boxes = state.sandboxes.filter((s) => s.role !== "orchestrator")
  const row = (s: Sandbox, inside = false) => <a key={s.id} href={`#/sandbox/${s.id}`} title={s.name} aria-current={cur === s.id ? "page" : undefined} className={cn("flex h-6 shrink-0 items-center gap-2 rounded-md pr-2 pl-3 text-xs text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground", inside && "pl-7")}>
    <Dot s={s} /><span className="truncate">{s.name}</span><span className="sr-only">{s.status}</span>{waits(s) && <span className="ml-auto shrink-0 text-[11px] font-medium text-foreground">Waiting</span>}</a>
  return <>{orchs.map((o) => <div key={o.id} className="contents">{row(o)}{boxes.filter((s) => s.owner === o.id).map((s) => row(s, true))}</div>)}{boxes.filter((s) => !orchs.some((o) => o.id === s.owner)).map((s) => row(s))}</>
}

function Host({ h }: { h: State["host"] }) {
  const row = (icon: IconSvgElement, name: string, text: string, bar: ReactNode) => <Tip label={`${name}: ${text}`}><div className="flex flex-col gap-0.5"><div className="flex items-center gap-1.5 max-xl:justify-center"><Icon of={icon} className="size-3.5" /><span className="tabular-nums max-xl:hidden">{text}</span></div>{bar}</div></Tip>
  const mem = h.mem_total - h.mem_free, disk = h.disk_total - h.disk_free
  return <div className="meta flex flex-col gap-2 px-1 py-1 max-md:hidden xl:px-2">
    {h.cpu != null && row(CpuIcon, "CPU", `${h.cpu}% of ${h.cpus} threads`, <Spark data={h.cpu_history} label="CPU of the server" className="h-5 w-full" />)}
    {row(RamMemoryIcon, "Memory", `${Math.round(mem / 1024)} of ${Math.round(h.mem_total / 1024)} GB`, <Bar alarm value={(100 * mem) / h.mem_total} />)}
    {row(HardDriveIcon, "Disk", `${disk} of ${h.disk_total} GB`, <Bar alarm value={(100 * disk) / h.disk_total} />)}</div>
}

function useCommands(state: State, stop: () => void): Command[] {
  const a = useActions(), nav = useNav()
  return useMemo(() => {
    const go = (h: string) => () => { location.hash = h }, l = state.sandboxes
    return [
      ...l.map((s): Command => ({ id: "open" + s.id, label: s.name, hint: s.status, icon: <span className="grid size-4 place-items-center"><Dot s={s} /></span>, words: `${s.id} ${s.tags.join(" ")} open`, go: go(`#/sandbox/${s.id}`) })),
      ...[...nav, ["account", "Account", UserCircleIcon] as (typeof nav)[0]].map(([p, label, icon]): Command => ({ id: "page" + p, label, hint: "page", icon: <Icon of={icon} />, words: "go to", go: go(`#/${p}`) })),
      { id: "new", label: "New sandbox", icon: <Icon of={Add01Icon} />, words: "create add", go: a.create },
      ...l.filter((s) => s.role === "sandbox" && OPS[s.status]).map((s): Command => ({ id: "fork" + s.id, label: `Fork ${s.name}`, icon: <Icon of={GitForkIcon} />, words: "copy", go: () => a.fork(s) })),
      ...l.flatMap((s) => (OPS[s.status] ?? []).map(([op, label]): Command => ({ id: op + s.id, label: `${label} ${s.name}`, icon: <Icon of={OP_ICON[op]} />, go: () => a.op([s], op, label) }))),
      { id: "stop", label: "Stop all agents", icon: <Icon of={StopCircleIcon} />, go: stop },
      { id: "out", label: "Sign out", icon: <Icon of={Logout01Icon} />, go: signOut },
    ]
  }, [state, a, stop, nav])
}

/** Pages with a chat or a terminal stay alive after you leave them, so nothing reloads when you come back. */
type Kept = { id: string; tab: string; at: number }
const visit = (l: Kept[], route: string): Kept[] => {
  const [page, id, tab = "agent"] = route.split("/")
  if (page !== "sandbox" || !id) return l
  const next = l.some((k) => k.id === id) ? l.map((k) => (k.id === id ? { id, tab, at: Date.now() } : k)) : [...l, { id, tab, at: Date.now() }]
  const old = next.length > 4 ? next.reduce((a, b) => (b.at < a.at ? b : a)) : null
  return next.filter((k) => k !== old)
}

function Shell({ state, error }: { state: State; error: string | null }) {
  const [route, setRoute] = useState(location.hash.slice(2))
  const [kept, setKept] = useState(() => visit([], location.hash.slice(2)))
  const [orch, setOrch] = useState(location.hash.startsWith("#/orchestrator"))
  const [palette, setPalette] = useState(false)
  const [confirm, ask] = useConfirm()
  const me = useMe(), admin = useAdmin(), nav = useNav()
  useEffect(() => { const f = () => { const r = location.hash.slice(2); setRoute(r); setKept((l) => visit(l, r)); if (r.startsWith("orchestrator")) setOrch(true) }; window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f) }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && !(e.target as Element).closest?.(".xterm")) { e.preventDefault(); setPalette((o) => !o) }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !(e.target as Element).closest?.("input,textarea,select,[contenteditable],.xterm,[role=dialog]")) { const q = [...document.querySelectorAll<HTMLElement>("[data-search]")].find((x) => x.offsetParent); if (q) { e.preventDefault(); q.focus() } }
    }
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f)
  }, [])
  const [page = "", id] = route.split("/")
  const waiting = state.approvals.filter((a) => a.status === "pending" && a.mine && !a.whose).length, asked = state.approvals.filter((a) => a.status === "pending" && a.whose).length
  useEffect(() => { const n = waiting + asked; document.title = n ? `(${n}) Thorfinn` : "Thorfinn" }, [waiting, asked])
  const stop = useMemo(() => () => ask({ title: "Stop all agents?", text: "Each of your running agents is interrupted and its goal is paused. The sandboxes keep running.", label: "Stop all", go: () => act("Stop all agents", () => api("POST", "/stop-all")) }), [ask])
  const commands = useCommands(state, stop)
  const cur = state.sandboxes.find((s) => s.id === id), at = page === "sandbox" ? (cur?.role === "orchestrator" ? "orchestrator" : "") : page
  const plain = page === "knowledge" ? <Knowledge ready={state.model_ready} /> : page === "account" ? <Account /> : page === "users" && admin ? <Users /> : page === "network" ? <Network state={state} /> : page === "activity" ? <Activity state={state} /> : page === "settings" ? <Settings state={state} /> : page === "sandbox" || page === "orchestrator" ? null : <Sandboxes state={state} />
  return (
    <>
      <nav className="flex shrink-0 gap-1 border-b bg-sidebar p-1 max-md:items-center md:w-12 md:flex-col md:border-r md:border-b-0 md:p-1.5 xl:w-44">
        <a href="#/" className="flex h-7 items-center gap-2 px-1.5 text-xs font-medium outline-none focus-visible:underline max-xl:justify-center max-xl:px-0 max-md:px-1"><Logo /><span className="max-xl:hidden">Thorfinn</span></a>
        <Tip label="Find anything, Ctrl K"><button aria-label="Find anything" onClick={() => setPalette(true)} className="flex h-7 items-center gap-2 rounded-md border bg-background px-2 text-xs text-muted-foreground outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring max-xl:justify-center max-xl:px-0 max-md:w-8 md:mb-1"><Icon of={Search01Icon} className="size-3.5" /><span className="max-xl:hidden">Find</span><kbd className="ml-auto font-sans text-[11px] max-xl:hidden">Ctrl K</kbd></button></Tip>
        {nav.map(([p, l, icon]) => { const link = <a href={`#/${p}`} aria-label={l} aria-current={at === p ? "page" : undefined} className="relative flex h-7 items-center gap-2 rounded-md px-2 text-xs text-foreground/75 outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground max-xl:justify-center max-xl:px-0 max-md:flex-1"><Icon of={icon} className="size-4" /><span className="max-xl:hidden">{l}</span>
          {(p === "orchestrator" ? waiting : p === "network" ? asked : 0) > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] leading-4 text-primary-foreground max-xl:absolute max-xl:top-0 max-xl:right-0 max-xl:px-1 xl:ml-auto">{p === "network" ? asked : waiting}</span>}</a>; return <div key={p} className="max-md:flex-1">{link}</div> })}
        {state.sandboxes.length > 0 && <div className="mt-1 flex min-h-0 flex-col gap-px overflow-y-auto border-t p-0.5 pt-2 max-xl:hidden"><Fleet cur={id} state={state} /></div>}
        <div className="mt-auto flex flex-col gap-1 max-md:hidden"><Host h={state.host} />
          <div className="flex items-center gap-0.5 border-t pt-1 max-xl:flex-col"><Tip label={`Account of ${me.name}`}><a href="#/account" aria-label="Account" aria-current={page === "account" ? "page" : undefined} className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-xs text-foreground/75 outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground max-xl:w-full max-xl:flex-none max-xl:justify-center max-xl:px-0"><Icon of={UserCircleIcon} className="size-4" /><span className="truncate max-xl:hidden">{me.name}</span></a></Tip>
            <Tip label="Sign out"><button aria-label="Sign out" onClick={signOut} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><Icon of={Logout01Icon} className="size-3.5" /></button></Tip></div></div>
      </nav>
      <Dock state={state} page={page} />
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {error && <div className="p-2 pb-0"><Problem>Cannot reach the panel: {error}</Problem></div>}
        <div className="min-h-0 flex-1 overflow-auto" hidden={plain == null}>{plain}</div>
        {orch && <Shown.Provider value={page === "orchestrator"}><div className="min-h-0 flex-1 overflow-auto" hidden={page !== "orchestrator"}><Orchestrator state={state} stopAll={stop} /></div></Shown.Provider>}
        {kept.filter((k) => k.id === id || state.sandboxes.some((s) => s.id === k.id)).map((k) => { const on = page === "sandbox" && k.id === id; return <Shown.Provider key={k.id} value={on}><div className="min-h-0 flex-1 overflow-auto" hidden={!on}><SandboxPage id={k.id} tab={k.tab} state={state} /></div></Shown.Provider> })}
      </main>
      <Palette open={palette} onOpenChange={setPalette} commands={commands} />{confirm}
    </>
  )
}

/** Always in sight while an admin looks at the panel as somebody else, because all they do is done as that user. */
function LookingAs({ me }: { me: User }) {
  return <div role="status" className="flex h-8 shrink-0 items-center gap-2 bg-primary px-3 text-xs text-primary-foreground"><Icon of={ViewIcon} className="size-3.5" /><span className="min-w-0 flex-1 truncate">You see and change everything as <span className="font-medium">{me.name}</span>.</span><Button size="sm" variant="secondary" onClick={() => act("Go back", () => api("POST", "/me/back")).then((ok) => { if (ok) { location.hash = "#/users"; location.reload() } })}>Back to {me.seen_by}</Button></div>
}

function Main() {
  const { data: state, error } = usePoll<State>("/state", 2000)
  if (!state) return <div className="m-auto w-64">{error ? <Problem>Cannot reach the panel: {error}</Problem> : <Loading />}</div>
  return <ActionsProvider state={state}><Shell state={state} error={error} /></ActionsProvider>
}

export default function App() {
  const [me, setMe] = useState<User | null | undefined>(undefined)
  const load = () => api<User>("GET", "/me").then(setMe, () => setMe(null))
  useEffect(() => {
    load()
    const f = () => setMe(null), t = setInterval(() => { if (!document.hidden) api<User>("GET", "/me").then(setMe, () => {}) }, 15_000)      // a changed role or limit shows up by itself
    window.addEventListener("signed-out", f)
    return () => { window.removeEventListener("signed-out", f); clearInterval(t) }
  }, [])
  return <div className="flex h-svh flex-col text-foreground">{me?.seen_by && <LookingAs me={me} />}<div className="flex min-h-0 flex-1 flex-col md:flex-row">{me === undefined ? null : !me ? <SignIn done={load} /> : me.must_change ? <FirstPassword name={me.name} done={load} /> : <Me.Provider value={me}><Main key={me.id} /></Me.Provider>}</div><Toaster position="bottom-right" /></div>
}
