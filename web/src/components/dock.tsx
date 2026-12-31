import { useEffect } from "react"
import { useConfirm } from "@/components/bits"
import { each, give, snapshot, useActions } from "@/components/sandbox-actions"
import { act, api, type Boxes, type Filters, type State, usePoll } from "@/lib/api"
import { type Drag, upload, useDrag, useDrop, watchFiles } from "@/lib/dnd"
import { cn } from "@/lib/utils"

type Spot = { key: string; label: string; danger?: boolean; go: (files: DataTransfer) => void }

function Place({ s }: { s: Spot }) {
  const { over, props } = useDrop(() => true, (_, f) => s.go(f))
  return <div {...props} data-drop={s.label} className={cn("flex h-12 min-w-28 max-w-56 items-center justify-center rounded-md border border-dashed border-foreground/40 px-3 text-xs font-medium", s.danger && "border-destructive/50 text-destructive", over && (s.danger ? "border-solid bg-destructive text-white" : "border-solid bg-primary text-primary-foreground"))}><span className="pointer-events-none truncate">{s.label}</span></div>
}

/** While something is dragged, every place it can go. The same things can be done with the buttons and menus of each page. */
export function Dock({ state, page }: { state: State; page: string }) {
  const d = useDrag(), [confirm, ask] = useConfirm(), actions = useActions()
  const { data: boxes } = usePoll<Boxes>(d?.kind === "entries" ? "/boxes" : null, 60_000), { data: filters } = usePoll<Filters>(d?.kind === "entries" ? "/knowledge/filters" : null, 60_000)
  useEffect(watchFiles, [])
  const vms = state.sandboxes.filter((s) => s.role === "sandbox"), orch = state.sandboxes.filter((s) => s.role === "orchestrator")

  const spots = (d: Drag): [string, Spot[]][] => {
    if (d.kind === "entries") return [["Move to", [...(boxes?.boxes ?? []).map((b) => ({ id: b.id, name: b.name })), { id: 0, name: "Unsorted" }].filter((b) => b.id !== d.box).map((b) => ({ key: String(b.id), label: b.name, go: () => act(`Move ${d.ids.length} to ${b.name}`, () => api("POST", "/knowledge/move", { ids: d.ids, box: b.id })) }))],
      ["Tag with", (filters?.tags ?? []).slice(0, 8).map((t) => ({ key: "#" + t.name, label: t.name, go: () => act(`Tag ${d.ids.length} with ${t.name}`, () => api("POST", "/knowledge/tag", { ids: d.ids, add: [t.name] })) }))]]
    if (d.kind === "sandboxes") {
      const l = d.list, op = (o: string, label: string) => ({ key: o, label, go: () => actions.op(l, o, label) })
      const live = l.every((s) => s.status === "running")
      return [["Do", [{ key: "fork", label: "Fork", go: () => each("Fork", l, (s) => api("POST", `/fork/${s.id}`, { count: 1 })) }, { key: "snap", label: "Take snapshot", go: () => snapshot(l) },
        ...(live ? [op("hibernate", "Hibernate"), op("stop", "Stop")] : l.every((s) => ["stopped", "hibernated"].includes(s.status)) ? [op("start", "Start")] : []),
        { key: "del", label: "Delete", danger: true, go: () => actions.remove(l) }]],
        ["Give to", [...orch.filter((o) => l.some((s) => s.owner !== o.id) && l.every((s) => s.user_id === o.user_id)).map((o) => ({ key: o.id, label: o.name, go: () => give(l, o) })),
          ...(l.some((s) => s.owner) ? [{ key: "all", label: "All orchestrators", go: () => give(l, null) }] : [])]]]
    }
    if (d.kind === "ip") return [["Attach to", vms.filter((s) => !s.exposures.some((e) => !e.public_port && e.ip.includes(":") === d.ip.includes(":"))).map((s) => ({ key: s.id, label: s.name, go: () => ask({ title: `Attach ${d.ip.includes("/") ? "an IPv6 address" : d.ip} to ${s.name}?`, text: "All its ports open to the whole internet. To allow only some IPs, use the form instead.", label: "Attach", go: () => act("Attach IP", () => api("POST", `/expose/${s.id}`, { ip: d.ip })) }) }))]]
    if (d.kind === "exposure") return [["Move to", d.e.ip.includes(":") ? [] : vms.filter((s) => s.id !== d.e.sandbox_id && (d.e.public_port || !s.exposures.some((e) => !e.public_port && !e.ip.includes(":")))).map((s) => ({ key: s.id, label: s.name, go: () => act(`Move to ${s.name}`, () => api("PUT", `/expose/${d.e.id}`, { sandbox_id: s.id })) }))],
      ["Or", [{ key: "off", label: d.e.public_port ? "Close port" : "Detach", danger: true, go: () => act(d.e.public_port ? "Close port" : "Detach", () => api("DELETE", `/expose/${d.e.id}`)) }]]]
    if (d.kind === "tab") return []
    return page === "sandbox" ? [] : [["Upload to", vms.filter((s) => s.status === "running").map((s) => ({ key: s.id, label: s.name, go: (f: DataTransfer) => upload(s, f) }))]]
  }
  const groups = d ? spots(d).filter(([, l]) => l.length) : []
  return <>{confirm}{groups.length > 0 && <div role="region" aria-label="Drop here" className="fixed bottom-4 left-1/2 z-50 flex max-h-[45svh] w-max max-w-[min(64rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 overflow-auto rounded-lg border bg-background p-3 shadow-lg">
    {groups.map(([name, list]) => <div key={name} className="flex items-center gap-3"><span className="w-16 shrink-0 text-xs text-muted-foreground">{name}</span><div className="flex flex-wrap gap-1.5">{list.map((s) => <Place key={s.key} s={s} />)}</div></div>)}</div>}</>
}
