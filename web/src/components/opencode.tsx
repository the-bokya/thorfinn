import { useEffect, useRef, useState } from "react"
import { ArrowExpand01Icon, ArrowShrink01Icon, LinkSquare02Icon, ReloadIcon } from "@hugeicons/core-free-icons"
import { Into, NoModel, Problem } from "@/components/bits"
import { IconButton } from "@/components/icon"
import { ModelPicker } from "@/components/model-select"
import { Button } from "@/components/ui/button"
import { ago, exact, usePoll } from "@/lib/api"
import { cn } from "@/lib/utils"

type Ran = { id: number; at: number; action: string; detail: Record<string, unknown> }
/** An orchestrator can run commands in a sandbox itself. Then there is no chat here, so show what it does. */
function Direct({ id, boss }: { id: string; boss: { id: string; name: string } }) {
  const { data } = usePoll<Ran[]>(`/events?sandbox_id=${id}&limit=60`, 3000)
  const [open, setOpen] = useState(0)
  const ran = data?.filter((e) => e.action === "run command" && e.detail.command) ?? []
  return <section aria-label="Commands of the orchestrator" className="flex max-h-[60%] min-h-0 shrink-0 flex-col rounded-lg border text-xs">
    <div className="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-2.5"><span className="min-w-0 flex-1 truncate"><span className="font-medium">{boss.name}</span> <span className="text-muted-foreground">{ran.length > 0 ? "works here directly, so this sandbox has no chat of its own yet." : "has not started anything here yet."}</span></span><Button size="sm" nativeButton={false} render={<a href={`#/sandbox/${boss.id}`} />}>Open its chat</Button></div>
    {ran.length > 0 && <div className="min-h-0 divide-y overflow-auto border-t">{ran.map((e) => <button key={e.id} type="button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? 0 : e.id)} className="flex w-full items-start gap-3 px-2.5 py-1.5 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted">
      <span className="w-16 shrink-0 text-[11px] text-muted-foreground tabular-nums" title={exact(e.at)}>{ago(e.at)}</span><code className={cn("min-w-0 flex-1 text-[11px]", open === e.id ? "break-words whitespace-pre-wrap" : "truncate")}>{String(e.detail.command)}</code></button>)}</div>}
  </section>
}

/** opencode's own web interface, from inside the sandbox. It has its own address, so it cannot reach the panel. Its toolbar goes into `bar`. */
export function OpenCode({ id, ready, base, bar, boss }: { id: string; ready: boolean; base?: string; bar?: HTMLElement | null; boss?: { id: string; name: string } }) {
  const { data, error } = usePoll<{ host: string; session: string | null; latest: string | null }>(`/opencode/${id}`, 5000)
  const [n, setN] = useState(0)
  const [came, setCame] = useState(-1)
  const [full, setFull] = useState(false)     // only the size changes: moving the iframe would reload it
  useEffect(() => { if (!full) return; const f = (e: KeyboardEvent) => e.key === "Escape" && setFull(false); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f) }, [full])
  // Opens the session that has the agent's task. Without one, opencode starts on an empty page.
  // One that was started in the chat itself is only opened at first, so that the chat does not reload while somebody uses it.
  const first = useRef<string | null | undefined>(undefined)
  if (data && first.current === undefined) first.current = data.latest
  const session = data?.session ?? first.current
  const root = data && `http://${data.host}${location.port && `:${location.port}`}/${session ? `?session=${encodeURIComponent(session)}` : ""}`
  return (
    <div className={cn("flex flex-col gap-2", full ? "fixed inset-0 z-40 bg-background p-2" : "min-h-80 flex-1")}>
      <Into to={full ? null : bar}><div className={cn("flex min-w-0 items-center gap-0.5", (full || !bar) && "justify-end")}>
        <div className="mr-1 w-72 min-w-0"><ModelPicker scope={`sandbox:${id}`} base={base} /></div>
        <IconButton icon={ReloadIcon} size="icon" label="Reload the chat" onClick={() => { first.current = data?.latest; setN(n + 1) }} />
        {root && <IconButton icon={LinkSquare02Icon} size="icon" label="Open in a new tab" nativeButton={false} render={<a href={root} target="_blank" rel="noreferrer" />} />}
        {root && <IconButton icon={full ? ArrowShrink01Icon : ArrowExpand01Icon} size="icon" variant={full ? "outline" : "ghost"} label={full ? "Exit full screen" : "Full screen"} onClick={() => setFull(!full)} />}
      </div></Into>
      {!ready && <NoModel id={id} />}
      {error && <Problem>{error}</Problem>}
      {data && !data.session && !data.latest && boss && !full && <Direct id={id} boss={boss} />}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border">
        {root && <iframe key={n} src={root} title="opencode" allow="clipboard-read; clipboard-write" onLoad={() => setCame(n)} className="absolute inset-0 size-full" />}
        {came !== n && !error && <div role="status" className="appear-late pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted-foreground">Connecting…</div>}
      </div>
    </div>
  )
}
