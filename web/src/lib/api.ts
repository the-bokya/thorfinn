import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

export type Rule = { action: "allow" | "deny"; type: "domain" | "ip"; value: string; ports: string; proto: "any" | "tcp" | "udp"; note: string }
export type Policy = { default: "allow" | "deny"; rules: Rule[] }
export type Exposure = { id: number; sandbox_id: string; ip: string; proto: string; public_port: number | null; guest_port: number | null; sources: string[]; sandbox_name?: string; user_name?: string }
export type Sandbox = {
  id: string; name: string; role: string; status: string; parent_id: string | null; fork_kind: string | null; vcpus: number; cpu_percent: number | null; cpu_history: number[]; mem_used_mib: number | null; disk_used_gib: number | null; mem_mib: number; disk_gib: number
  template: string | null; expires_at: number | null; error: string | null; created_at: number; started_at: number | null; created_by: string
  knowledge_scope: string; owner: string | null; user_id: number; task: string | null; task_state: string | null; tags: string[]; model_ready: boolean; policy: Policy; exposures: Exposure[]
}
export type Approval = { id: number; by_id: string | null; created_at: number; action: string; args: Record<string, unknown>; reason: string; status: string; result: string | null; mine: boolean; whose: string | null; sandbox_name: string | null }
export type State = {
  sandboxes: Sandbox[]; templates: { id: string; name: string; disk_gib: number }[]; approvals: Approval[]; auto: { calls: boolean; requests: boolean }; model_ready: boolean
  host: { mem_total: number; mem_free: number; disk_total: number; disk_free: number; cpus: number; cpu: number | null; cpu_history: number[] }
}
export type Entry = { id: number; sandbox_id: string; sandbox_name: string; kind: string; key: string; value: unknown; updated_at: number; box: number | null; box_name: string | null; tags: string[] }
export type Filters = { tags: { name: string; entries: number }[]; sandboxes: { id: string; name: string; entries: number }[] }
export type Boxes = { all: number; unsorted: number; boxes: { id: number; name: string; about: string; entries: number; user_id: number; user_name: string }[] }

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch("/api" + path, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let d: any = null
  try { d = JSON.parse(t) } catch { /* not JSON */ }
  if (!r.ok) {
    if (r.status === 401 && path !== "/login") window.dispatchEvent(new Event("signed-out"))
    const x = d?.detail
    throw new ApiError(r.status, Array.isArray(x) ? x.map((e: any) => `${(e.loc ?? []).slice(1).join(" ")}: ${e.msg}`).join("; ") : x || `Request failed (${r.status})`)
  }
  return d as T
}

/** Run something and show the outcome. Returns true if it worked. */
export async function act(label: string, fn: () => Promise<unknown>) {
  const id = toast.loading(label + "…")
  try {
    await fn()
    toast.success(label + ": done", { id })
    window.dispatchEvent(new Event("refresh"))
    return true
  } catch (e) {
    toast.error(`${label}: ${(e as Error).message}`, { id, duration: 10000 })
    return false
  }
}

/** False for a page that is kept alive but not on the screen. It then stops loading. */
export const Shown = createContext(true)

/** Load now, then again every `ms`. While only the question after the ? changes, the old answer stays. */
export function usePoll<T>(path: string | null, ms = 3000) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const shown = useContext(Shown), latest = useRef(path), base = useRef(path?.split("?")[0])
  latest.current = path
  const busy = useRef<{ path: string; at: number } | null>(null), newest = useRef(0)
  const load = useCallback(async (again?: unknown) => {
    if (!path || (again === true && busy.current?.path === path && Date.now() - busy.current.at < 5000)) return      // a slow answer must not pile up more questions, but one that is lost must not end the updates
    const me = { path, at: Date.now() }
    busy.current = me
    try {
      const d = await api<T>("GET", path)
      if (latest.current === path && me.at >= newest.current) { newest.current = me.at; setData(d); setError(null) }
    } catch (e) { if (latest.current === path) setError((e as Error).message) }
    if (busy.current === me) busy.current = null
  }, [path])
  useEffect(() => {
    if (base.current !== path?.split("?")[0]) { setData(null); base.current = path?.split("?")[0] }
    if (!shown) return
    setError(null); load()
    const t = setInterval(() => { if (!document.hidden) load(true) }, ms)
    window.addEventListener("refresh", load)
    return () => { clearInterval(t); window.removeEventListener("refresh", load) }
  }, [load, ms, shown, path])
  return { data, error, reload: () => load() }
}

export function ago(t: number | null) {
  if (!t) return "never"
  const s = Math.max(0, Date.now() / 1000 - t)
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
/** How long until then, such as "23 h". */
export function until(t: number) {
  const s = Math.max(0, t - Date.now() / 1000)
  return s < 3600 ? `${Math.ceil(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`
}
export const exact = (t: number) => new Date(t * 1000).toLocaleString()

/** What somebody edits. A newer saved value only replaces it if nothing was changed here. */
export function useDraft<T>(saved: T | undefined) {
  const now = JSON.stringify(saved), [base, setBase] = useState(now), [v, setV] = useState<T | undefined>(saved)
  if (now !== base) { setBase(now); if (base === undefined || JSON.stringify(v) === base) setV(saved) }
  return { v, set: setV, dirty: v !== undefined && JSON.stringify(v) !== now, undo: () => setV(saved) }
}

/** The value, once it has not changed for a moment. */
export function useSettled<T>(v: T, ms = 200) {
  const [s, setS] = useState(v)
  useEffect(() => { const t = setTimeout(() => setS(v), ms); return () => clearTimeout(t) }, [v, ms])
  return s
}
export const gb = (mib: number) => (mib % 1024 ? (mib / 1024).toFixed(1) : mib / 1024) + " GB"
export const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 1))
