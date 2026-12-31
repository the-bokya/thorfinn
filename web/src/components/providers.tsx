import { useState } from "react"
import { Add01Icon, Delete02Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons"
import { Field, Loading, Problem, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import type { Models } from "@/components/model-select"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { act, api, usePoll } from "@/lib/api"

type P = { id: string; name: string; base_url: string; api_key: string; models: string[] }
const KNOWN = [["OpenAI", "https://api.openai.com/v1"], ["OpenRouter", "https://openrouter.ai/api/v1"], ["DeepSeek", "https://api.deepseek.com/v1"], ["Groq", "https://api.groq.com/openai/v1"], ["Mistral", "https://api.mistral.ai/v1"], ["Ollama on this server", "http://127.0.0.1:11434/v1"]]

function Edit({ p, close }: { p?: P; close: () => void }) {
  const [f, setF] = useState({ name: p?.name ?? "", base_url: p?.base_url ?? "", api_key: "", models: p?.models.join(", ") ?? "" }), [busy, setBusy] = useState(false)
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x }), moved = !!p?.api_key && f.base_url.trim().replace(/\/+$/, "") !== p.base_url
  const save = async () => {
    setBusy(true)
    const body = { name: f.name, base_url: f.base_url, api_key: f.api_key || (p ? null : ""), models: f.models.split(/[\s,]+/).filter(Boolean) }
    if (await act(p ? "Save provider" : "Add provider", () => api(p ? "PUT" : "POST", `/providers${p ? `/${p.id}` : ""}`, body))) close(); else setBusy(false)
  }
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent>
    <DialogHeader><DialogTitle>{p ? p.name : "Add provider"}</DialogTitle><DialogDescription>Any service with an OpenAI-compatible API. The key stays on the server: no sandbox can see it.</DialogDescription></DialogHeader>
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save() }}>
      {!p && <div className="flex flex-wrap gap-1">{KNOWN.map(([name, base_url]) => <Button key={name} type="button" size="xs" variant={f.base_url === base_url ? "secondary" : "outline"} onClick={() => set({ name, base_url })}>{name}</Button>)}</div>}
      <Field label="Name"><Input autoFocus={!p} required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="Address"><Input required placeholder="https://…/v1" value={f.base_url} onChange={(e) => set({ base_url: e.target.value })} /></Field>
      <Field label={moved ? "API key, needed again for a new address" : "API key"}><Input type="password" autoComplete="off" required={moved} placeholder={p?.api_key || ""} value={f.api_key} onChange={(e) => set({ api_key: e.target.value })} /></Field>
      <Field label="More models, if some are missing from its list"><Input placeholder="model-a, model-b" value={f.models} onChange={(e) => set({ models: e.target.value })} /></Field>
      <DialogFooter><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Checking…" : p ? "Save" : "Add"}</Button></DialogFooter></form></DialogContent></Dialog>
}

/** Where models come from. Every agent can use the models of all of them. */
export function Providers() {
  const { data, error, reload } = usePoll<P[]>("/providers", 15_000), { data: m, reload: again } = usePoll<Models>("/models?scope=global", 60_000)
  const [open, setOpen] = useState<P | "new" | null>(null)
  const [confirm, ask] = useConfirm()
  if (!data) return error ? <Problem>{error}</Problem> : <Loading rows={1} />
  const done = () => { reload(); again() }, count = (p: P) => m?.models.filter((x) => x.id.startsWith(p.id + "/")).length
  return <>
    {data.length > 0 && <div className="w-full divide-y rounded-lg border text-xs">{data.map((p) => <div key={p.id} data-provider={p.id} className="group flex h-8 items-center gap-2 pr-1 pl-2.5"><span className="font-medium">{p.name}</span><span className="min-w-0 flex-1 truncate text-muted-foreground">{p.base_url.replace(/^https?:\/\//, "")}</span>
      {m && (m.failed[p.id] ? <span className="text-destructive" title={m.failed[p.id]}>No list of models</span> : <span className="meta">{count(p)} {count(p) === 1 ? "model" : "models"}</span>)}
      <IconButton icon={PencilEdit02Icon} label={`Edit ${p.name}`} onClick={() => setOpen(p)} /><IconButton icon={Delete02Icon} label={`Remove ${p.name}`} onClick={() => ask({ title: `Remove ${p.name}?`, text: "Its key is deleted. Whatever uses its models goes back to the model for sandboxes. If that is one of them, choose another.", label: "Remove", go: () => act("Remove provider", () => api("DELETE", `/providers/${p.id}`)).then(done) })} /></div>)}</div>}
    <Button size="sm" variant="outline" onClick={() => setOpen("new")}><Icon of={Add01Icon} />Add provider</Button>
    {open && <Edit p={open === "new" ? undefined : open} close={() => { setOpen(null); done() }} />}{confirm}</>
}
