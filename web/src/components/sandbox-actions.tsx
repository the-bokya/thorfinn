import { createContext, type ReactNode, useContext, useMemo, useState } from "react"
import { Camera01Icon, Delete02Icon, GitForkIcon, Moon02Icon, MoreHorizontalIcon, PauseIcon, PlayIcon, RefreshIcon, StopIcon, UserSwitchIcon } from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { Field, useConfirm } from "@/components/bits"
import { Icon } from "@/components/icon"
import { ModelSelect } from "@/components/model-select"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { act, api, gb, type Sandbox, type State } from "@/lib/api"

type Op = [op: string, label: string]
/** What can be done in each state. The first one is the main button. */
export const OPS: Record<string, Op[]> = {
  running: [["pause", "Pause"], ["hibernate", "Hibernate"], ["restart", "Restart"], ["stop", "Stop"]],
  paused: [["resume", "Resume"], ["hibernate", "Hibernate"], ["stop", "Stop"]],
  stopped: [["start", "Start"]], hibernated: [["start", "Wake"], ["stop", "Discard memory"]], error: [["start", "Start"], ["stop", "Clear error"]],
}
export const OP_ICON: Record<string, IconSvgElement> = { pause: PauseIcon, resume: PlayIcon, start: PlayIcon, hibernate: Moon02Icon, restart: RefreshIcon, stop: StopIcon }
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/

/** Does the same to several sandboxes, and names the ones where it failed. */
export const each = (label: string, list: Sandbox[], fn: (s: Sandbox) => Promise<unknown>) => act(`${label} ${list.length === 1 ? list[0].name : `${list.length} sandboxes`}`, async () => {
  const bad = (await Promise.allSettled(list.map(fn))).flatMap((x, i) => (x.status === "rejected" ? [list.length === 1 ? x.reason.message : `${list[i].name}: ${x.reason.message}`] : []))
  if (bad.length) throw new Error(bad.join("; "))
})
export const snapshot = (list: Sandbox[]) => each("Snapshot", list, (s) => api("POST", `/snapshots/${s.id}`, { name: new Date().toLocaleString() }))
export const give = (list: Sandbox[], o: Sandbox | null) => each(o ? `Give to ${o.name}:` : "Share", list, (s) => api("PUT", `/sandboxes/${s.id}/owner`, { owner: o?.id ?? null }))
const names = (l: Sandbox[]) => (l.length > 6 ? `${l.slice(0, 5).map((s) => s.name).join(", ")} and ${l.length - 5} more` : l.map((s) => s.name).join(", "))

type Snap = { id: string; name: string }
type Actions = { create: () => void; fork: (s: Sandbox, snap?: Snap) => void; op: (list: Sandbox[], op: string, label: string) => void; remove: (list: Sandbox[]) => void }
const Ctx = createContext<Actions>(null!)
export const useActions = () => useContext(Ctx)

/** Every place that acts on a sandbox goes through here, so the same thing always asks the same question. */
export function ActionsProvider({ state, children }: { state: State; children: ReactNode }) {
  const [creating, setCreating] = useState(false)
  const [fork, setFork] = useState<{ s: Sandbox; snap?: Snap } | null>(null)
  const [confirm, ask] = useConfirm()
  const value = useMemo<Actions>(() => ({
    create: () => setCreating(true), fork: (s, snap) => setFork({ s, snap }),
    op: (list, op, label) => {
      const go = () => { each(label, list, (s) => api("POST", `/sandboxes/${s.id}/${op}`)) }, who = list.length === 1 ? list[0].name : `${list.length} sandboxes`
      const risky = (op === "stop" || op === "restart") && list.some((s) => ["running", "paused", "hibernated"].includes(s.status))
      if (!risky) return go()
      ask({ title: `${label === "Discard memory" ? "Discard the memory of" : label} ${who}?`, text: `${list.length > 1 ? names(list) + ". " : ""}Running programs end and memory is lost. The disk stays.`, label, go })
    },
    remove: (list) => ask({ title: `Delete ${list.length === 1 ? list[0].name : `${list.length} sandboxes`}?`, text: `${list.length > 1 ? names(list) + ". " : ""}This removes the disk, memory and snapshots. Forks and pushed knowledge stay.`, label: "Delete",
      go: () => { each("Delete", list, (s) => api("DELETE", `/sandboxes/${s.id}`)).then((ok) => { if (ok && list.some((s) => location.hash.startsWith(`#/sandbox/${s.id}`))) location.hash = list[0].role === "orchestrator" ? "#/orchestrator" : "#/" }) } }),
  }), [ask])
  return <Ctx.Provider value={value}>{children}{creating && <CreateDialog state={state} onClose={() => setCreating(false)} />}{fork && <ForkDialog {...fork} onClose={() => setFork(null)} />}{confirm}</Ctx.Provider>
}

/** The main button for the current state, such as Pause or Start. */
export function MainOp({ s, size = "default" }: { s: Sandbox; size?: "sm" | "default" }) {
  const { op } = useActions(), o = OPS[s.status]?.[0]
  return o ? <Button size={size} onClick={() => op([s], ...o)}><Icon of={OP_ICON[o[0]]} />{o[1]}</Button> : null
}

/** Everything else. */
export function MoreMenu({ s, state, size = "icon-sm" }: { s: Sandbox; state: State; size?: "icon-sm" | "icon" }) {
  const { op, remove } = useActions(), box = s.role === "sandbox", orchs = state.sandboxes.filter((o) => o.role === "orchestrator" && o.id !== s.owner && o.user_id === s.user_id)
  return (
    <DropdownMenu><DropdownMenuTrigger render={<Button size={size} variant="ghost" aria-label={`More for ${s.name}`} />}><Icon of={MoreHorizontalIcon} /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(OPS[s.status] ?? []).slice(1).map(([o, l]) => <DropdownMenuItem key={o} onClick={() => op([s], o, l)}><Icon of={OP_ICON[o]} />{l}</DropdownMenuItem>)}
        {box && <DropdownMenuItem onClick={() => snapshot([s])}><Icon of={Camera01Icon} />Take snapshot</DropdownMenuItem>}
        {box && (orchs.length > 0 || s.owner) && <DropdownMenuSeparator />}
        {box && orchs.map((o) => <DropdownMenuItem key={o.id} onClick={() => give([s], o)}><Icon of={UserSwitchIcon} />Give to {o.name}</DropdownMenuItem>)}
        {box && s.owner && <DropdownMenuItem onClick={() => give([s], null)}><Icon of={UserSwitchIcon} />Give to all orchestrators</DropdownMenuItem>}
        <DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onClick={() => remove([s])}><Icon of={Delete02Icon} />Delete</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
  )
}

function ForkDialog({ s, snap, onClose }: { s: Sandbox; snap?: Snap; onClose: () => void }) {
  const [f, setF] = useState({ name: `${s.name}-fork`.slice(0, 59), count: "1", prompt: "" })
  const [busy, setBusy] = useState(false)
  const live = ["running", "paused", "hibernated"].includes(s.status), n = +f.count, ok = NAME.test(f.name) && n >= 1 && n <= 10
  const go = async () => { setBusy(true); if (await act(`Fork ${s.name}`, () => api("POST", `/fork/${s.id}`, { name: f.name, count: n, prompt: f.prompt || null, snapshot_id: snap?.id ?? null }))) onClose(); else setBusy(false) }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Fork {s.name}{snap && ` from “${snap.name}”`}</DialogTitle><DialogDescription>{snap || live ? "Copies the disk and memory. Running programs carry on in the copy." : "This sandbox is stopped, so only the disk is copied."}</DialogDescription></DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) go() }}>
          <div className="grid grid-cols-[1fr_5rem] gap-2"><Field label="Name"><Input autoFocus required maxLength={59} aria-invalid={!NAME.test(f.name)} title="Letters, numbers and dashes" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Copies"><Input type="number" required min={1} max={10} value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></Field></div>
          <Field label="System prompt" hint="Empty keeps the current one."><Textarea value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || !ok}><Icon of={GitForkIcon} />{busy ? "Forking…" : n > 1 ? `Fork ${n} times` : "Fork"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CreateDialog({ state, onClose }: { state: State; onClose: () => void }) {
  const [f, setF] = useState({ name: "", vcpus: 2, mem_mib: 2048, disk_gib: 20, template: "", ttl_hours: "", tags: "", prompt: "", model: "", net: "default", scope: "all" })
  const [busy, setBusy] = useState(false)
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const go = async () => {
    setBusy(true); let id = ""
    const ok = await act(`Create ${f.name}`, async () => { id = (await api<Sandbox>("POST", "/sandboxes", {
      name: f.name, vcpus: +f.vcpus, mem_mib: +f.mem_mib, disk_gib: +f.disk_gib, template: f.template || null, ttl_hours: f.ttl_hours ? +f.ttl_hours : null, prompt: f.prompt, model: f.model, knowledge_scope: f.scope,
      tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean), policy: f.net === "default" ? null : { default: f.net, rules: [] } })).id })
    if (ok) { onClose(); if (id) location.hash = `#/sandbox/${id}` } else setBusy(false)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>New sandbox</DialogTitle></DialogHeader>
        <form className="grid grid-cols-6 gap-x-2 gap-y-2.5" onSubmit={(e) => { e.preventDefault(); go() }}>
          <Field label="Name" className="col-span-4"><Input autoFocus required pattern="[a-zA-Z0-9][a-zA-Z0-9\-]*" title="Letters, numbers and dashes" value={f.name} onChange={set("name")} /></Field>
          <Field label="Start from" className="col-span-2"><NativeSelect value={f.template} onChange={set("template")} className="w-full"><O value="">Clean Ubuntu</O>{state.templates.map((t) => <O key={t.id} value={t.id}>{t.name}</O>)}</NativeSelect></Field>
          <Field label="CPUs" className="col-span-2"><NativeSelect value={f.vcpus} onChange={set("vcpus")} className="w-full">{[1, 2, 4, 8].map((n) => <O key={n} value={n}>{n}</O>)}</NativeSelect></Field>
          <Field label="Memory" className="col-span-2"><NativeSelect value={f.mem_mib} onChange={set("mem_mib")} className="w-full">{[1024, 2048, 4096, 8192, 16384].map((n) => <O key={n} value={n}>{gb(n)}</O>)}</NativeSelect></Field>
          <Field label="Disk" className="col-span-2"><NativeSelect value={f.disk_gib} onChange={set("disk_gib")} className="w-full">{[10, 20, 50, 100].map((n) => <O key={n} value={n}>{n} GB</O>)}</NativeSelect></Field>
          <Field label="Model" className="col-span-6"><ModelSelect scope="global" inherit value={f.model} onPick={(model) => setF({ ...f, model })} /></Field>
          <Field label="Outbound network" className="col-span-2"><NativeSelect value={f.net} onChange={set("net")} className="w-full"><O value="default">Default rules</O><O value="allow">Allow all</O><O value="deny">Block all</O></NativeSelect></Field>
          <Field label="Reads knowledge from" className="col-span-2"><NativeSelect value={f.scope} onChange={set("scope")} className="w-full"><O value="own">Itself</O><O value="tree">Its fork family</O><O value="all">All my sandboxes</O></NativeSelect></Field>
          <Field label="Hibernate after" className="col-span-2"><NativeSelect value={f.ttl_hours} onChange={set("ttl_hours")} className="w-full"><O value="">Never</O><O value="1">1 hour</O><O value="8">8 hours</O><O value="24">1 day</O><O value="168">1 week</O></NativeSelect></Field>
          <Field label="Tags" className="col-span-6"><Input placeholder="research, web" value={f.tags} onChange={set("tags")} /></Field>
          <Field label="System prompt" className="col-span-6"><Textarea value={f.prompt} onChange={set("prompt")} /></Field>
          <DialogFooter className="col-span-6"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
