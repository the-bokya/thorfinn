import { type ReactNode, useState } from "react"
import { createPortal } from "react-dom"
import { DragDropVerticalIcon, InformationCircleIcon } from "@hugeicons/core-free-icons"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Icon } from "@/components/icon"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Label } from "@/components/ui/label"
import { gb, type Sandbox } from "@/lib/api"
import { useAdmin } from "@/lib/me"
import { cn } from "@/lib/utils"

const DOT: Record<string, string> = {
  running: "bg-foreground", paused: "bg-foreground/40", hibernated: "ring-1 ring-inset ring-foreground/60", stopped: "ring-1 ring-inset ring-foreground/30", error: "bg-destructive",
  starting: "bg-foreground animate-pulse", creating: "bg-foreground animate-pulse",
}
/** The state as a dot. It pulses while the agent works. */
export const Dot = ({ s }: { s: Sandbox }) => <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT[s.status], s.status === "running" && s.task_state === "working" && "animate-pulse")} />
export function Status({ value }: { value: string }) {
  return <span className={cn("flex items-center gap-1.5 text-xs font-normal whitespace-nowrap", value === "error" && "text-destructive")}><span className={cn("size-1.5 rounded-full", DOT[value])} />{value[0].toUpperCase() + value.slice(1)}</span>
}

/** A thin bar. It turns red when memory or disk is nearly full. A busy CPU is not a problem, so it stays black. */
export const Bar = ({ value, alarm }: { value: number; alarm?: boolean }) => <div className="h-[3px] overflow-hidden rounded-full bg-foreground/8"><div className={cn("h-full rounded-full transition-[width] duration-300", alarm && value >= 90 ? "bg-destructive" : "bg-foreground")} style={{ width: `${Math.min(100, value)}%` }} /></div>

/** What a sandbox uses of its memory and disk. While it does not run, only its size. */
export function Meter({ s, of, className }: { s: Sandbox; of: "memory" | "disk"; className?: string }) {
  const [used, all] = of === "memory" ? [s.mem_used_mib == null ? null : s.mem_used_mib / 1024, s.mem_mib / 1024] : [s.disk_used_gib, s.disk_gib]
  const size = of === "memory" ? gb(s.mem_mib) : `${s.disk_gib} GB`, text = used == null ? size : `${used.toFixed(1)} of ${size}`
  return <div role="meter" aria-label={`${of} of ${s.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={used == null ? undefined : Math.round((100 * used) / all)} aria-valuetext={text} className={cn("flex w-20 flex-col gap-0.5 text-[11px] leading-4 whitespace-nowrap text-muted-foreground tabular-nums", className)}><span>{text}</span>{used != null && <Bar alarm value={(100 * used) / all} />}</div>
}

/** Shows that something can be dragged. */
export const Grip = ({ className }: { className?: string }) => <Icon of={DragDropVerticalIcon} className={cn("size-3.5 shrink-0 cursor-grab text-muted-foreground/60", className)} />

/** Something worth knowing once, out of the way until asked for. */
export function Info({ children }: { children: ReactNode }) {
  return <Tooltip><TooltipTrigger delay={0} closeOnClick={false} type="button" aria-label="Help" className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><Icon of={InformationCircleIcon} className="size-3.5" /></TooltipTrigger><TooltipContent className="font-normal">{children}</TooltipContent></Tooltip>
}

/** With `fill`, the page is as high as the window and its content scrolls inside. */
export function Page({ title, hint, actions, fill, children }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; fill?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-3 px-4 py-3", fill ? "h-full min-h-0" : "min-h-full")}>
      <header className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h1 className="truncate font-heading text-sm font-medium">{title}</h1>{hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      {children}
    </div>
  )
}

/** Puts a toolbar in a place that another part of the page keeps for it. */
export const Into = ({ to, children }: { to?: HTMLElement | null; children: ReactNode }) => (to ? createPortal(children, to) : <>{children}</>)

export function Section({ title, info, actions, children }: { title: ReactNode; info?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return <section className="flex flex-col gap-2"><div className="flex min-h-6 items-center gap-1.5"><h2 className="text-xs font-medium">{title}</h2>{info && <Info>{info}</Info>}{actions}</div>{children}</section>
}

/** A setting: its name on the left, what you change on the right. */
export function Row({ label, info, children }: { label: string; info?: ReactNode; children: ReactNode }) {
  return <div role="group" aria-label={label} className="grid gap-x-4 gap-y-1 text-xs md:grid-cols-[11rem_minmax(0,36rem)]"><span className="flex h-7 items-center gap-1 text-muted-foreground">{label}{info && <Info>{info}</Info>}</span><div className="flex min-w-0 flex-col items-start justify-center gap-1.5">{children}</div></div>
}

/** Only there when something was changed. */
export const SaveBar = ({ dirty, save, undo, label = "Save" }: { dirty: boolean; save: () => void; undo: () => void; label?: string }) => (dirty ? <div className="flex gap-1.5"><Button size="sm" onClick={save}>{label}</Button><Button size="sm" variant="ghost" onClick={undo}>Undo</Button></div> : null)

/** Grey rows, but only if it takes a moment. */
export const Loading = ({ rows = 3 }: { rows?: number }) => <div role="status" aria-label="Loading" className="appear-late flex flex-col gap-2 py-1">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${[62, 44, 53][i % 3]}%` }} />)}</div>

/** Nothing here: one line, and what to do about it. */
export const None = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">{children}{action}</div>

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <Label className={cn("flex flex-col items-stretch gap-1 text-xs font-normal", className)}><span className="flex items-center gap-1 text-muted-foreground">{label}{hint && <Info>{hint}</Info>}</span>{children}</Label>
}

export function useConfirm() {
  const [q, setQ] = useState<{ title: string; text: string; label: string; go: () => void; calm?: boolean } | null>(null)
  const node = (
    <AlertDialog open={!!q} onOpenChange={(o) => !o && setQ(null)}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{q?.title}</AlertDialogTitle><AlertDialogDescription>{q?.text}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={q?.calm ? "default" : "destructive"} onClick={() => { q?.go(); setQ(null) }}>{q?.label}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return [node, setQ] as const
}
/** What to do when there is no model to talk to. Only an admin can set the shared one. */
export function NoModel({ id }: { id?: string }) {
  return useAdmin() ? <Notice><a className="underline" href="#/settings">Add a provider and choose a model</a> first.</Notice> : <Notice>You have no shared model. {id ? <><a className="underline" href={`#/sandbox/${id}/prompt`}>Add a key of your own</a>, or ask</> : "Ask"} an admin.</Notice>
}
export const Notice = ({ children }: { children: ReactNode }) => <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs">{children}</p>
export const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{children}</p>
