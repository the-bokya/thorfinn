import { Dialog as D } from "@base-ui/react/dialog"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { Search01Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@/components/icon"
import { cn } from "@/lib/utils"

export type Command = { id: string; label: string; hint?: string; icon: ReactNode; words?: string; go: () => void }

/** All words have to be found, in any order. A match at the start of the label comes first. */
function find(all: Command[], q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return all.map((c, i) => { const l = c.label.toLowerCase(), t = `${l} ${c.hint ?? ""} ${c.words ?? ""}`.toLowerCase(); return { c, i, n: words.every((w) => t.includes(w)) ? words.reduce((s, w) => s + (l.startsWith(w) ? 0 : l.includes(" " + w) || l.includes("-" + w) ? 1 : l.includes(w) ? 2 : 3), 0) : -1 } })
    .filter((x) => x.n >= 0).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.c)
}

/** Ctrl K: go anywhere and do anything from the keyboard. */
export function Palette({ open, onOpenChange, commands }: { open: boolean; onOpenChange: (o: boolean) => void; commands: Command[] }) {
  const [q, setQ] = useState("")
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const hits = useMemo(() => find(commands, q).slice(0, 60), [commands, q])
  const i = Math.min(at, hits.length - 1)
  useEffect(() => { if (open) { setQ(""); setAt(0) } }, [open])
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }) }, [i, q])
  const run = (c?: Command) => { if (c) { onOpenChange(false); c.go() } }
  const key = (e: React.KeyboardEvent) => {
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : null
    if (to != null && hits.length) { e.preventDefault(); setAt((to + hits.length) % hits.length) } else if (e.key === "Enter") { e.preventDefault(); run(hits[i]) }
  }
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Backdrop className="fixed inset-0 z-50 bg-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0" />
        <D.Popup aria-label="Commands" className="fixed top-[14svh] left-1/2 z-50 flex max-h-[min(26rem,70svh)] w-[34rem] max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-popover text-xs shadow-xl ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-98">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-muted-foreground"><Icon of={Search01Icon} className="size-3.5" />
            <input autoFocus role="combobox" aria-expanded aria-controls="palette" aria-activedescendant={hits[i] ? `cmd-${i}` : undefined} aria-label="Find a sandbox, page or action" placeholder="Find a sandbox, page or action" className="h-full flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground" value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} onKeyDown={key} /></div>
          <div ref={list} id="palette" role="listbox" aria-label="Commands" className="overflow-auto p-1">
            {hits.map((c, n) => <div key={c.id} id={`cmd-${n}`} role="option" aria-selected={n === i} onMouseMove={() => n !== i && setAt(n)} onClick={() => run(c)} className={cn("flex h-7 cursor-default items-center gap-2 rounded-md px-2 [&_svg:not([width='14'])]:size-3.5", n === i && "bg-muted")}><span className="flex w-4 justify-center">{c.icon}</span><span className="truncate">{c.label}</span>{c.hint && <span className="ml-auto shrink-0 text-muted-foreground">{c.hint}</span>}</div>)}
            {!hits.length && <p className="p-4 text-center text-muted-foreground">Nothing matches.</p>}
          </div>
        </D.Popup>
      </D.Portal>
    </D.Root>
  )
}
