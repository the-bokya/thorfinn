import { useState } from "react"
import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Loading, Problem, Row, SaveBar } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { ModelPicker, ModelSelect } from "@/components/model-select"
import { Providers } from "@/components/providers"
import { act, ago, api, useDraft, usePoll } from "@/lib/api"

type S = { prompt: string; env: Record<string, string>; model: Record<string, string>; history: { id: number; prompt: string; created_at: number }[] }

/** System prompt, keys and model for one scope. Saving sends them to running sandboxes at once. */
export function ScopeEditor({ scope }: { scope: string }) {
  const { data, error, reload } = usePoll<S>(`/scopes/${scope}`, 3_600_000)
  const prompt = useDraft(data?.prompt), env = useDraft<[string, string][]>(data ? Object.entries(data.env) : undefined), model = useDraft(data?.model)
  const [old, setOld] = useState(false), [asked, setOwn] = useState(false)
  const all = scope === "global"
  if (!data || prompt.v === undefined || !env.v || !model.v) return error ? <Problem>{error}</Problem> : <Loading rows={6} />
  const rows = env.v, m = model.v, own = asked || !!m.base_url
  const save = (label: string, b: object) => act(label, async () => {
    const r = await api<{ failed: string[] }>("PUT", `/scopes/${scope}`, b)
    if (r.failed.length) throw new Error(`Saved, but could not reach ${r.failed.join(", ")}`)
    await reload()
  })
  const field = (label: string, k: string, placeholder: string, props = {}, info?: string) => <Row label={label} info={info}><Input aria-label={label} value={m[k] ?? ""} placeholder={placeholder} onChange={(e) => model.set({ ...m, [k]: e.target.value })} {...props} /></Row>
  return (
    <div className="flex flex-col gap-2.5">
      {all && <Row label="Providers"><Providers /></Row>}
      <Row label={all ? "Model for sandboxes" : "Model"}><ModelSelect scope={scope} value={m.name ?? ""} onPick={(name) => model.set({ ...m, name })} /></Row>
      {all && <Row label="Model for orchestrators"><ModelPicker scope="orchestrator" /></Row>}
      {!all && !own && <Row label=""><Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setOwn(true)}>Use a key of its own</Button></Row>}
      {!all && own && <>{field("API address", "base_url", "https://…/v1", {}, "Anything running in the sandbox can read this key. Leave both empty for the shared models.")}
        {field("API key", "api_key", "", { autoComplete: "off", onFocus: (e: React.FocusEvent<HTMLInputElement>) => e.target.select() })}</>}
      {model.dirty && <Row label=""><SaveBar dirty label="Save model" save={() => save("Save model", { model: m })} undo={model.undo} /></Row>}
      <Row label="System prompt" info="Running sandboxes get changes at once."><Textarea aria-label="System prompt" className="max-h-96 min-h-20" placeholder={all ? "For every sandbox and orchestrator" : "Added to the one from Settings"} value={prompt.v} onChange={(e) => prompt.set(e.target.value)} />
        <div className="flex flex-wrap gap-1.5"><SaveBar dirty={prompt.dirty} label="Save prompt" save={() => save("Save prompt", { prompt: prompt.v })} undo={prompt.undo} />{data.history.length > 0 && <Button size="sm" variant="ghost" aria-expanded={old} className="text-muted-foreground" onClick={() => setOld(!old)}>{old ? "Hide" : "Show"} {data.history.length} past {data.history.length === 1 ? "version" : "versions"}</Button>}</div>
        {old && <div className="w-full divide-y rounded-lg border">{data.history.map((h) => <div key={h.id} className="flex items-start gap-2 p-2"><p className="max-h-20 min-w-0 flex-1 overflow-auto whitespace-pre-wrap">{h.prompt || "(empty)"}</p><span className="meta">{ago(h.created_at)}</span><Button size="sm" variant="outline" onClick={() => prompt.set(h.prompt)}>Use</Button></div>)}</div>}</Row>
      <Row label="Keys and variables" info="Anything running in the sandbox can read these.">
        {rows.map(([k, v], i) => <div key={i} className="flex w-full items-center gap-1.5"><Input aria-label="Name" className="w-48 font-mono" placeholder="NAME" value={k} onChange={(e) => env.set(rows.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} /><Input aria-label="Value" className="font-mono" placeholder="Value" value={v} onFocus={(e) => e.target.select()} onChange={(e) => env.set(rows.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} /><IconButton icon={Delete02Icon} label={`Remove ${k || "key"}`} onClick={() => env.set(rows.filter((_, j) => j !== i))} /></div>)}
        <div className="flex gap-1.5"><Button variant="outline" size="sm" onClick={() => env.set([...rows, ["", ""]])}><Icon of={Add01Icon} />Add key</Button><SaveBar dirty={env.dirty} label="Save keys" save={() => save("Save keys", { env: Object.fromEntries(rows.filter(([k]) => k)) })} undo={env.undo} /></div></Row>
    </div>
  )
}
