import { cn } from "@/lib/utils"
import { Popover as P } from "@base-ui/react/popover"
import type { ReactElement, ReactNode } from "react"

/** A small panel that opens under a button. */
export function Popover({ trigger, children, label, align = "end", className }: { trigger: ReactElement; children: ReactNode; label: string; align?: "start" | "end"; className?: string }) {
  return (
    <P.Root><P.Trigger render={trigger} />
      <P.Portal><P.Positioner sideOffset={4} align={align} className="isolate z-50"><P.Popup aria-label={label} className={cn("flex max-h-(--available-height) w-96 max-w-[calc(100vw-1rem)] origin-(--transform-origin) flex-col gap-2 overflow-auto rounded-lg bg-popover p-3 text-xs shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95", className)}>{children}</P.Popup></P.Positioner></P.Portal>
    </P.Root>
  )
}
