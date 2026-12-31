import { useEffect, useRef, useState } from "react"
import { ArrowExpand01Icon, ArrowShrink01Icon, LinkSquare02Icon, ReloadIcon } from "@hugeicons/core-free-icons"
import { Into, NoModel, Problem } from "@/components/bits"
import { IconButton } from "@/components/icon"
import { ModelPicker } from "@/components/model-select"
import { usePoll } from "@/lib/api"
import { cn } from "@/lib/utils"

/** opencode's own web interface, from inside the sandbox. It has its own address, so it cannot reach the panel. Its toolbar goes into `bar`. */
export function OpenCode({ id, ready, base, bar }: { id: string; ready: boolean; base?: string; bar?: HTMLElement | null }) {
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
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border">
        {root && <iframe key={n} src={root} title="opencode" allow="clipboard-read; clipboard-write" onLoad={() => setCame(n)} className="absolute inset-0 size-full" />}
        {came !== n && !error && <div role="status" className="appear-late pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted-foreground">Connecting…</div>}
      </div>
    </div>
  )
}
