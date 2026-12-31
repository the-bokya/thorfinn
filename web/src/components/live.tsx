import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import { defineComponent, Renderer } from "@openuidev/react-lang"
import { z } from "zod"
import { PauseIcon, PlayIcon, ReloadIcon, SentIcon, StopCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { Dot, Info, Into, Loading, NoModel, Problem, Status, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { Spark } from "@/components/spark"
import { MainOp } from "@/components/sandbox-actions"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kept, libraryWith, systemPrompt, tools, useKept } from "@/components/openui"
import { cn } from "@/lib/utils"
import { act, ago, api, type Approval, Shown, type State } from "@/lib/api"

type Live = { body: string; at: number | null; error: string | null; model: string | null; busy: boolean; agents: Record<string, { said: string; doing: string }> }

/* The model picks and arranges these. Names, commands and what a button does come from the panel, never from the model,
   so nothing an agent wrote can pass itself off as something else. `kept` holds drafts and open tabs across redraws. */
const Ctx = createContext<{ state: State; id: string; agents: Live["agents"] } | null>(null)
const useLive = () => useContext(Ctx)!
const str = (v: unknown) => (v == null ? "" : String(v))
const mayUse = (state: State, id: string, sid: unknown) => { const s = state.sandboxes.find((x) => x.id === sid); return !!s && s.role === "sandbox" && (!s.owner || s.owner === id) }

/** One request with its real content, and the buttons to decide it. */
export function Request({ a, state }: { a: Approval; state: State }) {
  const [busy, setBusy] = useState(false)
  const { sandbox_id, command, resources, session: _s, request: _r, action, ...rest } = a.args as Record<string, unknown>
  const name = state.sandboxes.find((s) => s.id === sandbox_id)?.name ?? a.sandbox_name ?? str(sandbox_id)
  const decide = async (ok: boolean) => { setBusy(true); await act(ok ? "Approve" : "Reject", () => api("POST", `/approvals/${a.id}`, { approve: ok })); setBusy(false) }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border p-2.5 text-xs">
      <p className="font-medium">{a.action === "tool_call" ? `${name} wants to ${action === "shell" ? "run a command" : `use ${str(action)}`}` : `${a.action.replaceAll("_", " ")}${name && `: ${name}`}`}</p>
      <pre className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">{a.action === "tool_call" ? str(command) || (resources as string[] | undefined)?.join("\n") : JSON.stringify(rest, null, 1)}</pre>
      {a.whose && <p>Asked by an agent of <span className="font-medium">{a.whose}</span>.</p>}{a.reason && <p className="text-muted-foreground">{a.reason}</p>}
      <div className="flex items-center gap-1.5">{a.mine ? <Button size="sm" disabled={busy} onClick={() => decide(true)}><Icon of={Tick02Icon} />Approve</Button> : <span className="flex-1 text-muted-foreground">Waits for an admin</span>}<Button size="sm" variant="outline" disabled={busy} onClick={() => decide(false)}>Reject</Button></div>
    </div>
  )
}

/** Requests of one orchestrator, and checks on sandboxes it may control. */
export const requestsOf = (state: State, id: string) => state.approvals.filter((a) => !a.whose && (a.by_id === id || (!a.by_id && [null, undefined, id].includes(state.sandboxes.find((s) => s.id === a.args.sandbox_id)?.owner))))

function Approvals() {
  const { state, id } = useLive()
  const w = requestsOf(state, id).filter((a) => a.status === "pending"), can = w.filter((a) => a.mine)
  if (!w.length) return null
  return <section className="flex flex-col gap-2"><div className="flex items-center gap-2 text-xs"><h3 className="flex-1 font-medium">Waiting for you ({w.length})</h3>
    {can.length > 1 && <Button size="sm" variant="outline" onClick={() => act(`Approve ${can.length} requests`, () => Promise.all(can.map((a) => api("POST", `/approvals/${a.id}`, { approve: true }))))}>Approve all {can.length}</Button>}</div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-2">{w.map((a) => <Request key={a.id} a={a} state={state} />)}</div></section>
}

function AgentCard({ sid, note }: { sid: string; note: string }) {
  const { state, id, agents } = useLive()
  const [draft, setDraft] = useKept("draft " + sid, "")
  const [more, setMore] = useKept("more " + sid, false)
  const [busy, setBusy] = useState(false)
  const s = state.sandboxes.find((x) => x.id === sid)
  if (!s || !mayUse(state, id, sid)) return null
  const a = agents[sid], working = s.task_state === "working", on = s.status === "running"
  const wait = state.approvals.filter((x) => x.status === "pending" && x.args.sandbox_id === sid).length
  const send = async () => { setBusy(true); if (await act(`Message ${s.name}`, () => api("POST", `/agent/${sid}`, { text: draft }))) setDraft(""); setBusy(false) }
  return (
    <article className="flex min-w-0 self-start flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-xs">
      <header className="flex items-center gap-2"><Dot s={s} /><a className="truncate font-medium hover:underline" href={`#/sandbox/${sid}`}>{s.name}</a>{on ? <Spark data={s.cpu_history} label={`CPU of ${s.name}`} className="w-10" /> : <Status value={s.status} />}
        <span className={cn("ml-auto shrink-0", wait ? "font-medium" : s.task_state === "failed" ? "text-destructive" : "text-muted-foreground")}>{wait ? `Waiting for you (${wait})` : working ? "Working" : s.task_state ? `Agent ${s.task_state}` : "No task yet"}</span></header>
      {note && <p>{note}</p>}
      {working && a?.doing && <pre className="truncate rounded bg-muted px-2 py-1 font-mono text-[11px]" title={a.doing}>{a.doing}</pre>}
      {more && <div className="flex flex-col gap-2 border-t pt-2">{s.task && <p className="whitespace-pre-wrap"><span className="text-muted-foreground">Task: </span>{s.task}</p>}<p className="max-h-60 overflow-auto whitespace-pre-wrap"><span className="text-muted-foreground">Last said: </span>{a?.said || "Nothing yet"}</p></div>}
      {on && <form className="mt-auto flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) send() }}><Input aria-label={`Message ${s.name}`} className="h-7" placeholder="Message this agent" value={draft} onChange={(e) => setDraft(e.target.value)} /><IconButton icon={SentIcon} size="icon" variant="outline" type="submit" label={`Send to ${s.name}`} disabled={busy || !draft.trim()} /></form>}
      <footer className="flex flex-wrap items-center gap-1"><Button size="xs" variant="ghost" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</Button>
        {working && on && <Button size="xs" variant="ghost" onClick={() => act(`Stop the agent in ${s.name}`, () => api("POST", `/agent/${sid}/stop`))}><Icon of={StopCircleIcon} />Stop agent</Button>}
        <span className="flex-1" /><MainOp s={s} size="sm" /></footer>
    </article>
  )
}

/** A next step the model proposes. The full message is shown before it is sent. */
function Suggest({ label, message }: { label: string; message: string }) {
  const { state, id } = useLive()
  const [open, setOpen] = useState(false)
  const [t, setT] = useState(message)
  const o = state.sandboxes.find((s) => s.id === id)
  if (!o || !message) return null
  if (!open) return <Button size="sm" variant="outline" className="self-start" onClick={() => { setT(message); setOpen(true) }}>{label}</Button>
  return <form className="flex flex-col gap-2 rounded-lg border p-3 text-xs" onSubmit={async (e) => { e.preventDefault(); if (await act(`Message ${o.name}`, () => api("POST", `/agent/${id}`, { text: t }))) setOpen(false) }}>
    <label className="flex flex-col gap-1.5">Send this to {o.name}?<textarea autoFocus className="min-h-16 rounded-md border bg-transparent p-2 outline-none focus-visible:ring-1 focus-visible:ring-ring" value={t} onChange={(e) => setT(e.target.value)} /></label>
    <div className="flex gap-1.5"><Button size="sm" type="submit" disabled={!t.trim()}>Send</Button><Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div></form>
}

const liveLibrary = libraryWith([
  defineComponent({ name: "Approvals", description: "Everything that waits for the person, with the real commands and Approve and Reject buttons. Takes nothing", props: z.object({}), component: () => <Approvals /> }),
  defineComponent({ name: "AgentCard", description: "One sandbox and its agent: status, running command, a message box, stop and pause. sandbox: its id. note: under 20 words on what it found or needs", props: z.object({ sandbox: z.string(), note: z.any().optional() }), component: ({ props: p }) => <AgentCard sid={str(p.sandbox)} note={str(p.note)} /> }),
  defineComponent({ name: "Suggest", description: "A button with a next step for the orchestrator. label: under 6 words. message: the full instruction, sent only after the person has read it", props: z.object({ label: z.string(), message: z.string() }), component: ({ props: p }) => <Suggest label={str(p.label)} message={str(p.message)} /> }),
])
const LIVE = {
  rules: ["Do not use Mutation, or any component that is not listed. Buttons come with Approvals, AgentCard and Suggest."],
  examples: [`root = Stack([now, wait, agents, next, more])\nnow = Text("Two agents are tracing the outage. One has found the cause.")\nwait = Approvals()\nagents = Row([a1, a2])\na1 = AgentCard("1a2b3c4d", "Found the bad config in the last release.")\na2 = AgentCard("5e6f7a8b", "Still reading database logs, 2 of 5 days done.")\nnext = Row([s1, s2])\ns1 = Suggest("Write the fix", "Ask the agent in web-check to write a fix for the bad config and run the tests.")\ns2 = Suggest("Compare both reports", "Compare what web-check and db-check found, and record the chain of events.")\nmore = Tabs([t1, t2])\nt1 = Tab("Findings", [table])\nk = Query("query_knowledge", {}, {count: 0, sandboxes: [], rows: []}, 30)\ntable = DataTable([Column("What", k.rows.key), Column("Value", k.rows.value), Column("From", k.rows.sandbox)])\nt2 = Tab("What happened", [chain])\nc = Query("query_chain", {chain: "outage"}, {steps: [], links: []}, 30)\nchain = ChainGraph("How the outage began", c.steps, c.links)`],
}

/** What agents and orchestrators may do without asking. */
export function AutoApprove({ state, bare }: { state: State; bare?: boolean }) {
  const [confirm, ask] = useConfirm()
  const a = state.auto, save = (x: State["auto"]) => act("Change auto-approve", () => api("PUT", "/auto-approve", x))
  const box = (on: boolean, label: string, set: (v: boolean) => void) => <label className="flex items-center gap-1.5"><Checkbox checked={on} onCheckedChange={(v) => set(v === true)} />{label}</label>
  return <div className="flex flex-col gap-1.5 text-xs">{!bare && <p className="flex items-center gap-1.5 font-medium">Auto-approve<Info>For all your sandboxes. All of it is listed in Activity.</Info></p>}
    {box(a.calls, "Actions of agents", (v) => save({ ...a, calls: v }))}
    {box(a.requests, "Requests of orchestrators", (v) => (v ? ask({ title: "Approve all orchestrator requests?", text: "Orchestrators can then delete sandboxes, open ports to the internet and change network rules without asking you.", label: "Approve all", go: () => save({ ...a, requests: true }) }) : save({ ...a, requests: false })))}{confirm}</div>
}

/** The current state, laid out by the orchestrator's model. The server redraws it at most every 30 seconds, and only if something changed. */
export function LiveView({ id, state, bar }: { id: string; state: State; bar?: HTMLElement | null }) {
  const shown = useContext(Shown)
  const [d, setD] = useState<Live | null>(null)
  const [body, setBody] = useState("")
  const [err, setErr] = useState("")
  const [paused, setPaused] = useState(false)
  const box = useRef<HTMLDivElement>(null), kept = useRef(new Map<string, unknown>())
  const system = useMemo(() => systemPrompt(liveLibrary, LIVE), [])
  const busy = useRef(false)
  const load = useRef(async (_: boolean) => {})
  load.current = async (force) => {
    if (busy.current && !force) return
    busy.current = true
    try {
      const x = await api<Live>("POST", "/live", { system, force, orchestrator: id })
      setD(x); setErr("")
      // A new layout waits while you type, so that it does not take the field away.
      if (!box.current?.contains(document.activeElement) || !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "")) setBody(x.body)
    } catch (e) { setErr((e as Error).message) }
    busy.current = false
  }
  const ready = state.model_ready
  useEffect(() => {
    if (paused || !ready || !shown) return       // each new layout costs money, so not while nobody looks
    load.current(false)
    const t = setInterval(() => !document.hidden && load.current(false), 4000)
    return () => clearInterval(t)
  }, [paused, ready, shown])
  if (!ready) return <NoModel />
  return (
    <div className="flex flex-col gap-3">
      <Into to={bar}><div className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
        <span className="mr-1 truncate" title={d?.model ? `Laid out by ${d.model}` : undefined}>{paused ? "Updates are paused" : d?.busy ? "Updating…" : d?.at ? `Checked ${ago(d.at)}` : ""}</span>
        <IconButton icon={ReloadIcon} size="icon" label="Redraw now" disabled={d?.busy} onClick={() => load.current(true)} />
        <IconButton icon={paused ? PlayIcon : PauseIcon} size="icon" label={paused ? "Resume updates" : "Pause updates"} onClick={() => setPaused(!paused)} />
      </div></Into>
      {!body && !err && !d?.error && <Loading rows={5} />}
      {(err || d?.error) && <Problem>{err || d?.error}</Problem>}
      <Ctx.Provider value={{ state, id, agents: d?.agents ?? {} }}><Kept.Provider value={kept.current}><div ref={box}>{body && <Renderer queryLoader={null} key={body} response={body} library={liveLibrary} isStreaming={false} toolProvider={tools} onAction={() => {}} />}</div></Kept.Provider></Ctx.Provider>
    </div>
  )
}
