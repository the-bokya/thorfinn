import { cn } from "@/lib/utils"

/** CPU over the last three minutes. The top is the highest value, but at least 20 %, so that a quiet one looks quiet. */
export function Spark({ data, label, className }: { data: number[]; label: string; className?: string }) {
  const n = 45, peak = Math.max(...data, 0), top = Math.max(20, peak), at = (v: number, i: number) => `${n - data.length + i},${(19.5 - (v / top) * 18.5).toFixed(1)}`, says = `${label}, last three minutes, highest ${peak}%`
  return (
    <svg role="img" aria-label={says} viewBox={`0 0 ${n - 1} 20`} preserveAspectRatio="none" className={cn("h-4 w-14 shrink-0", className)}><title>{says}</title>
      {data.length > 1 && <><polygon points={`${n - data.length},20 ${data.map(at).join(" ")} ${n - 1},20`} className="fill-foreground/10" /><polyline points={data.map(at).join(" ")} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={1.25} strokeLinejoin="round" className="stroke-foreground" /></>}
      <line x1={0} x2={n - 1} y1={19.75} y2={19.75} vectorEffect="non-scaling-stroke" className="stroke-border" />
    </svg>
  )
}
