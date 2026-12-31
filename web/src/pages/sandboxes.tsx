import { type ReactNode, useMemo, useState } from "react"
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, Delete02Icon, GitForkIcon, HierarchyIcon, ListViewIcon } from "@hugeicons/core-free-icons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Grip, Meter, None, Page, Status } from "@/components/bits"
import { Icon } from "@/components/icon"
import { Spark } from "@/components/spark"
import { MainOp, MoreMenu, OP_ICON, useActions } from "@/components/sandbox-actions"
import { drag, upload, useDrop } from "@/lib/dnd"
import { ago, exact, type Sandbox, type State } from "@/lib/api"
import { useMe } from "@/lib/me"
import { cn } from "@/lib/utils"

/** Drag a row to fork, stop or hand over the sandbox. Drop files on it to upload them. */
function SandboxRow({ s, selected, picked, children }: { s: Sandbox; selected: boolean; picked: Sandbox[]; children: ReactNode }) {
  const { over, props } = useDrop((d) => d.kind === "files" && s.status === "running", (_, f) => { upload(s, f) })
  const list = () => (selected ? picked : [s])
  return <TableRow {...drag(() => ({ kind: "sandboxes", list: list() }), () => (list().length > 1 ? `${list().length} sandboxes` : s.name))} {...props} data-state={selected ? "selected" : undefined} className={cn("group h-9", over && "bg-muted outline-2 -outline-offset-2 outline-foreground")}>{children}</TableRow>
}

/** What the agent is doing. The state only gets a word if it needs one. */
export function AgentLine({ s }: { s: Sandbox }) {
  if (!s.task_state) return <span className="text-muted-foreground/60">Idle</span>
  return <span title={s.task ?? undefined}><span className={cn("text-foreground", s.task_state === "failed" && "text-destructive")}>{s.task_state[0].toUpperCase() + s.task_state.slice(1)}</span> {s.task}</span>
}

const STICKY = "sticky right-0 bg-background group-hover:bg-sidebar group-data-[state=selected]:bg-muted max-lg:border-l"
export function Sandboxes({ state }: { state: State }) {
  const [view, setView] = useState(localStorage.view ?? "tree")
  const [q, setQ] = useState("")
  const [st, setSt] = useState("")
  const [sel, setSel] = useState<string[]>([])
  const [closed, setClosed] = useState<string[]>([])
  const { create, fork, op, remove } = useActions(), me = useMe()
  const all = useMemo(() => state.sandboxes.filter((s) => s.role === "sandbox"), [state])
  const orchs = state.sandboxes.filter((s) => s.role === "orchestrator")
  const hit = (s: Sandbox) => (!st || s.status === st) && (!q || [s.name, s.id, state.users[s.user_id] ?? "", ...s.tags].some((x) => x.toLowerCase().includes(q.toLowerCase())))

  const rows = useMemo(() => {
    if (view === "list") return all.filter(hit).map((s) => ({ s, depth: 0, kids: 0 }))
    const by: Record<string, Sandbox[]> = {}
    for (const s of all) (by[s.parent_id && all.some((p) => p.id === s.parent_id) ? s.parent_id : ""] ??= []).push(s)
    const out: { s: Sandbox; depth: number; kids: number }[] = []
    const keep = (s: Sandbox): boolean => hit(s) || (by[s.id] ?? []).some(keep)
    const walk = (id: string, depth: number) => { for (const s of (by[id] ?? []).filter(keep)) { out.push({ s, depth, kids: (by[s.id] ?? []).length }); if (!closed.includes(s.id)) walk(s.id, depth + 1) } }
    walk("", 0)
    return out
  }, [all, view, q, st, closed])
  const picked = rows.map((r) => r.s).filter((s) => sel.includes(s.id))      // never something that is not on the screen
  const count = (f: (s: Sandbox) => boolean) => all.filter(f).length, running = count((s) => s.status === "running"), working = count((s) => s.status === "running" && s.task_state === "working"), failed = count((s) => s.task_state === "failed")
  const bulk = (o: string, label: string, from: string[]) => { const l = picked.filter((s) => from.includes(s.status)); return l.length > 0 && <Button size="sm" variant="outline" onClick={() => op(l, o, label)}><Icon of={OP_ICON[o]} />{label}{l.length < picked.length && ` ${l.length}`}</Button> }

  return (
    <Page title="Sandboxes" hint={all.length > 0 && <>{running === all.length ? `${running} running` : `${running} of ${all.length} running`}{working > 0 && `, ${working} working`}{failed > 0 && <span className="text-destructive">, {failed} failed</span>}</>} actions={<Button onClick={create}><Icon of={Add01Icon} />New sandbox</Button>}>
      {all.length === 0 ? <None action={<Button onClick={create}><Icon of={Add01Icon} />New sandbox</Button>}>Set one up, then fork it as often as you need.</None> : <>
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        <div role="group" aria-label="View" className="flex rounded-md bg-muted p-0.5">
          {([["tree", "Tree", HierarchyIcon], ["list", "List", ListViewIcon]] as const).map(([v, l, i]) => <button key={v} aria-pressed={view === v} className="flex h-6 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs" onClick={() => { setView(v); localStorage.view = v }}><Icon of={i} className="size-3.5" />{l}</button>)}
        </div>
        <Input data-search aria-label="Search" className="w-52 max-sm:w-0 max-sm:flex-1" placeholder="Search name or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        <NativeSelect aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><O value="">Any status</O>{["running", "paused", "hibernated", "stopped", "error"].map((x) => <O key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</O>)}</NativeSelect>
        {picked.length > 0 && <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted-foreground">{picked.length} selected</span>
          {bulk("start", "Start", ["stopped", "hibernated", "error"])}{bulk("resume", "Resume", ["paused"])}{bulk("pause", "Pause", ["running"])}{bulk("hibernate", "Hibernate", ["running", "paused"])}{bulk("stop", "Stop", ["running", "paused"])}
          <Button size="sm" variant="destructive" onClick={() => remove(picked)}><Icon of={Delete02Icon} />Delete</Button><Button size="sm" variant="ghost" onClick={() => setSel([])}>Clear</Button></div>}
      </div>
      <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader><TableRow className="hover:bg-transparent"><TableHead className="w-6"><Checkbox aria-label="Select all" indeterminate={picked.length > 0 && picked.length < rows.length} checked={rows.length > 0 && picked.length === rows.length} onCheckedChange={(c) => setSel(c ? rows.map((r) => r.s.id) : [])} /></TableHead>
              <TableHead>Name</TableHead><TableHead><span className="max-sm:sr-only">Status</span></TableHead><TableHead>Agent</TableHead><TableHead>CPU</TableHead><TableHead>Memory</TableHead><TableHead>Disk</TableHead><TableHead className="max-[1360px]:hidden">Outbound</TableHead><TableHead className="max-[1360px]:hidden">Created</TableHead><TableHead className="sticky right-0 w-px bg-background max-lg:border-l" /></TableRow></TableHeader>
            <TableBody>
              {rows.map(({ s, depth, kids }) => (
                <SandboxRow key={s.id} s={s} selected={sel.includes(s.id)} picked={picked}>
                  <TableCell><Checkbox aria-label={`Select ${s.name}`} checked={sel.includes(s.id)} onCheckedChange={(c) => setSel(c ? [...sel, s.id] : sel.filter((x) => x !== s.id))} /></TableCell>
                  <TableCell className="relative">
                    {Array.from({ length: depth }, (_, i) => <span key={i} aria-hidden className="absolute inset-y-0 border-l" style={{ left: 15 + i * 20 }} />)}
                    <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 20 }}>
                      {view === "tree" && kids > 0
                        ? <button aria-label={closed.includes(s.id) ? "Expand" : "Collapse"} aria-expanded={!closed.includes(s.id)} className="-m-1 grid size-6 place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setClosed(closed.includes(s.id) ? closed.filter((x) => x !== s.id) : [...closed, s.id])}><Icon of={closed.includes(s.id) ? ArrowRight01Icon : ArrowDown01Icon} className="size-3.5" /></button>
                        : <span className="w-4"><Grip className="row-actions ml-px" /></span>}
                      <a className="flex items-center gap-2 font-medium underline-offset-4 outline-none hover:underline focus-visible:underline" href={`#/sandbox/${s.id}`}>{s.name}</a>
                      {closed.includes(s.id) && <span className="text-muted-foreground">+{kids}</span>}
                      {s.owner && <Badge variant="outline" className="max-sm:hidden">{orchs.find((o) => o.id === s.owner)?.name}</Badge>}
                      {view === "list" && s.fork_kind && <Badge variant="secondary">Fork</Badge>}
                      {s.user_id !== me.id && <span className="text-muted-foreground" title="User">{state.users[s.user_id]}</span>}{s.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
                    </div>
                  </TableCell>
                  <TableCell title={s.error ?? undefined}><Status value={s.status} /></TableCell>
                  <TableCell className="w-full max-w-0 min-w-40 truncate text-muted-foreground"><AgentLine s={s} /></TableCell>
                  <TableCell><div className="flex w-24 items-center gap-2 text-[11px] text-muted-foreground tabular-nums">{s.cpu_percent == null ? `${s.vcpus} CPU` : <><Spark data={s.cpu_history} label={`CPU of ${s.name}`} />{s.cpu_percent}%</>}</div></TableCell>
                  <TableCell><Meter s={s} of="memory" /></TableCell><TableCell><Meter s={s} of="disk" /></TableCell>
                  <TableCell className="text-muted-foreground max-[1360px]:hidden">{s.policy.default === "deny" ? "Allowlist" : "Open"}{s.policy.rules.length > 0 && `, ${s.policy.rules.length} ${s.policy.rules.length === 1 ? "rule" : "rules"}`}</TableCell>
                  <TableCell className="text-muted-foreground max-[1360px]:hidden" title={exact(s.created_at)}>{ago(s.created_at)}</TableCell>
                  <TableCell className={STICKY}><div className="flex justify-end gap-1"><Button size="sm" disabled={!(s.status in { running: 1, paused: 1, stopped: 1, hibernated: 1, error: 1 })} onClick={() => fork(s)}><Icon of={GitForkIcon} />Fork</Button><MainOp s={s} size="sm" /><MoreMenu s={s} state={state} /></div></TableCell>
                </SandboxRow>
              ))}
            </TableBody>
          </Table>
          {rows.length === 0 && <p className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground">Nothing matches.<Button size="sm" variant="outline" onClick={() => { setQ(""); setSt("") }}>Clear filters</Button></p>}
      </div></>}
    </Page>
  )
}
