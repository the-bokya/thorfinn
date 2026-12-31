import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Input } from "@/components/ui/input"
import { act, api, usePoll } from "@/lib/api"

type M = { id: string; input: number | null; output: number | null }
const price = (m: M) => (m.input != null && m.output != null ? ` ($${m.input} in, $${m.output} out per 1M)` : "")

/** Models from the provider. Falls back to typing the name if the list cannot be loaded. */
export function ModelSelect({ scope, value, onPick, inherit, base = "global" }: { base?: string; scope: string; value: string; onPick: (name: string) => void; inherit?: boolean }) {
  const { data, error } = usePoll<{ models: M[]; current: string }>(`/models?scope=${scope}`, 600_000)
  const main = usePoll<{ current: string }>(inherit || scope !== "global" ? `/models?scope=${base}` : null, 600_000).data
  if (error || data?.models.length === 0) return <Input value={value} placeholder="Model name" title={error ?? "Save an API address and key to get a list"} onChange={(e) => onPick(e.target.value)} />
  return (
    <NativeSelect className="w-full" aria-label="Model" disabled={!data} value={value} onChange={(e) => onPick(e.target.value)}>
      <O value="">{main ? main.current ? `${main.current} (from Settings)` : "Same as in Settings" : data ? "Choose a model" : value || "Loading…"}</O>
      {value && data && !data.models.some((m) => m.id === value) && <O value={value}>{value}</O>}
      {data?.models.map((m) => <O key={m.id} value={m.id}>{m.id}{price(m)}</O>)}
    </NativeSelect>
  )
}

/** Changes the model of a sandbox, or of the orchestrator, straight away. */
export function ModelPicker({ scope, base }: { scope: string; base?: string }) {
  const { data, reload } = usePoll<{ model: Record<string, string> }>(`/scopes/${scope}`, 15000)
  return <ModelSelect scope={scope} base={base} value={data?.model.name ?? ""} onPick={(name) => act("Change model", () => api("PUT", `/models/${scope}`, { name })).then(() => reload())} />
}
