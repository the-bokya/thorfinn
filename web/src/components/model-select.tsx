import { NativeSelect, NativeSelectOptGroup, NativeSelectOption as O } from "@/components/ui/native-select"
import { Input } from "@/components/ui/input"
import { act, api, usePoll } from "@/lib/api"

type M = { id: string; name: string; provider: string; input: number | null; output: number | null }
export type Models = { models: M[]; current: string; failed: Record<string, string> }
const price = (m: M) => (m.input != null && m.output != null ? ` ($${m.input} in, $${m.output} out per 1M)` : "")
const One = (m: M) => <O key={m.id} value={m.id}>{m.name}{price(m)}</O>

/** The shared models of all providers. Falls back to typing the name if there is no list. */
export function ModelSelect({ scope, value, onPick, inherit, base = "global" }: { base?: string; scope: string; value: string; onPick: (name: string) => void; inherit?: boolean }) {
  const { data, error } = usePoll<Models>(`/models?scope=${scope}`, 60_000)
  const main = usePoll<Models>(inherit || scope !== "global" ? `/models?scope=${base}` : null, 60_000).data
  if (error || data?.models.length === 0) return <Input aria-label="Model" value={value} placeholder="Model name" title={error ?? "There is no list of models"} onChange={(e) => onPick(e.target.value)} />
  const groups = [...new Set(data?.models.map((m) => m.provider))]
  return (
    <NativeSelect className="w-full" aria-label="Model" disabled={!data} value={value} onChange={(e) => onPick(e.target.value)}>
      <O value="">{main ? main.current ? `${main.current} (from Settings)` : "Same as in Settings" : data ? "Choose a model" : value || "Loading…"}</O>
      {value && data && !data.models.some((m) => m.id === value) && <O value={value}>{value}</O>}
      {groups.length === 1 ? data?.models.map(One) : groups.map((g) => <NativeSelectOptGroup key={g} label={g}>{data?.models.filter((m) => m.provider === g).map(One)}</NativeSelectOptGroup>)}
    </NativeSelect>
  )
}

/** Changes the model of a sandbox, or of the orchestrator, straight away. */
export function ModelPicker({ scope, base }: { scope: string; base?: string }) {
  const { data, reload } = usePoll<{ model: Record<string, string> }>(`/scopes/${scope}`, 15000)
  return <ModelSelect scope={scope} base={base} value={data?.model.name ?? ""} onPick={(name) => act("Change model", () => api("PUT", `/models/${scope}`, { name })).then(() => reload())} />
}
