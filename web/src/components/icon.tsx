import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import type { ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Every icon of the panel, in one weight. Buttons set its size. */
export const Icon = ({ of, className }: { of: IconSvgElement; className?: string }) => <HugeiconsIcon icon={of} strokeWidth={1.75} aria-hidden className={className} />

/** A button that is only an icon always says what it does, on hover, on focus and to screen readers. */
export function IconButton({ icon, label, className, size = "icon-sm", variant = "ghost", ...props }: { icon: IconSvgElement; label: string; children?: ReactNode } & Omit<Parameters<typeof Button>[0], "children">) {
  return <Tooltip><TooltipTrigger closeOnClick render={<Button type="button" size={size} variant={variant} aria-label={label} className={cn(variant === "ghost" && "text-muted-foreground", className)} {...props} />}><Icon of={icon} /></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>
}
