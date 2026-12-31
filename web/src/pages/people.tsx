import { type FormEvent, type ReactNode, useState } from "react"
import { Copy01Icon, Delete02Icon, Key01Icon, LaptopIcon, MoreHorizontalIcon, SquareLock02Icon, UserAdd01Icon, UserBlock01Icon, UserCheck01Icon, UserShield01Icon, ViewIcon } from "@hugeicons/core-free-icons"
import { Bar, Field, Loading, Page, Problem, Row, Section, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { Logo } from "@/components/logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { act, ago, api, exact, usePoll } from "@/lib/api"
import { type User, useMe } from "@/lib/me"

function Door({ title, hint, children, go, err }: { title: string; hint?: string; children: ReactNode; go: () => Promise<void>; err: string }) {
  return (
    <form className="m-auto flex w-64 flex-col gap-3 pb-[12svh]" onSubmit={(e: FormEvent) => { e.preventDefault(); go() }}>
      <Logo className="mb-1 size-11" />
      <div><h1 className="font-heading text-sm font-medium">{title}</h1>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>
      {children}<span role="alert" className="-mt-1 min-h-4 text-[11px] text-destructive">{err}</span>
    </form>
  )
}

export function SignIn({ done }: { done: () => void }) {
  const [f, setF] = useState({ name: "", password: "" }), [err, setErr] = useState(""), [busy, setBusy] = useState(false)
  const set = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setErr("") }
  return <Door title="Thorfinn" err={err} go={async () => { setBusy(true); try { await api("POST", "/login", f); done() } catch (x) { setErr((x as Error).message); setBusy(false) } }}>
    <Field label="Name"><Input autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} aria-invalid={!!err} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
    <Field label="Password"><Input type="password" autoComplete="current-password" aria-invalid={!!err} value={f.password} onChange={(e) => set({ password: e.target.value })} /></Field>
    <Button type="submit" disabled={busy || !f.name.trim() || !f.password}>{busy ? "Signing in…" : "Sign in"}</Button></Door>
}

/** Used at the first sign-in, and on the Account page. */
function usePassword(done: () => void) {
  const [f, setF] = useState({ old: "", new: "", again: "" }), [err, setErr] = useState(""), [busy, setBusy] = useState(false)
  const field = (k: keyof typeof f, label: string, auto: string, first?: boolean) => <Field label={label}><Input type="password" autoFocus={first} autoComplete={auto} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setErr("") }} /></Field>
  const go = async () => {
    if (f.new !== f.again) return setErr("The two new passwords are not the same")
    setBusy(true)
    try { await api("POST", "/me/password", { old: f.old, new: f.new }); done() } catch (x) { setErr((x as Error).message); setBusy(false) }
  }
  return { err, go, button: <Button type="submit" disabled={busy || !f.old || f.new.length < 12 || !f.again}>{busy ? "Saving…" : "Change password"}</Button>, fields: (first: boolean) => <>{field("old", first ? "The password you were given" : "Current password", "current-password", first)}{field("new", "New password, 12 characters or more", "new-password")}{field("again", "New password again", "new-password")}</> }
}

export function FirstPassword({ name, done }: { name: string; done: () => void }) {
  const p = usePassword(done)
  return <Door title={`Welcome, ${name}`} hint="Choose a password of your own." err={p.err} go={p.go}>{p.fields(true)}{p.button}</Door>
}

const device = (a: string) => `${/Edg\//.test(a) ? "Edge" : /Firefox\//.test(a) ? "Firefox" : /Chrom(e|ium)\//.test(a) ? "Chrome" : /Safari\//.test(a) ? "Safari" : "Another program"}${/Windows/.test(a) ? " on Windows" : /Mac OS/.test(a) ? " on a Mac" : /Linux/.test(a) ? " on Linux" : ""}`

const Use = ({ label, used, max, unit = "" }: { label: string; used: number; max: number; unit?: string }) => <Row label={label}><div className="flex w-48 flex-col gap-1"><span className="tabular-nums">{used} of {max}{unit}</span><Bar alarm value={max ? (100 * used) / max : 100} /></div></Row>

export function Account() {
  const me = useMe()
  const p = usePassword(() => location.reload())      // open chats get a new address
  const { data } = usePoll<{ current: boolean; created_at: number; seen_at: number; agent: string }[]>(me.seen_by ? null : "/me/logins", 10_000)
  return (
    <Page title="Account" hint={`${me.name}, ${me.role}`}>
      <div className="flex max-w-3xl flex-col gap-6">
        {me.role === "user" && <Section title="Your share of the server"><Use label="Sandboxes" used={me.sandboxes} max={me.max_sandboxes} /><Use label="Memory in use" used={me.mem_gb} max={me.max_mem_gb} unit=" GB" /><Use label="Disk" used={me.disk_gb} max={me.max_disk_gb} unit=" GB" /></Section>}
        {!me.seen_by && <><Section title="Password" info="Changing it signs you out everywhere else."><form className="flex w-64 flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); p.go() }}><input hidden readOnly autoComplete="username" value={me.name} />{p.fields(false)}<span role="alert" className="min-h-4 text-[11px] text-destructive">{p.err}</span><div>{p.button}</div></form></Section>
        <Section title="Signed in">{!data ? <Loading rows={2} /> : <div className="w-full max-w-xl divide-y rounded-lg border text-xs">{data.map((l, i) => <div key={i} className="flex h-8 items-center gap-2 px-2.5"><Icon of={LaptopIcon} className="size-3.5 text-muted-foreground" /><span className="flex-1 truncate" title={l.agent}>{device(l.agent)}</span>{l.current && <Badge variant="secondary">This one</Badge>}<span className="meta" title={exact(l.seen_at)}>{ago(l.seen_at)}</span></div>)}</div>}
          {data && data.length > 1 && <div><Button variant="outline" onClick={() => act("Sign out everywhere else", () => api("POST", "/me/sign-out-others")).then(() => location.reload())}>Sign out everywhere else</Button></div>}</Section></>}
      </div>
    </Page>
  )
}

/** A password that is shown once. */
function Given({ name, password, close }: { name: string; password: string; close: () => void }) {
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent>
    <DialogHeader><DialogTitle>Password for {name}</DialogTitle><DialogDescription>It is shown only now, and has to be changed at the first sign-in.</DialogDescription></DialogHeader>
    <div className="flex items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-3"><code className="flex-1 text-sm" data-password>{password}</code><IconButton icon={Copy01Icon} size="icon" label="Copy" onClick={() => act("Copy", () => navigator.clipboard.writeText(password))} /></div>
    <DialogFooter><Button onClick={close}>Done</Button></DialogFooter></DialogContent></Dialog>
}

function AddUser({ close, given }: { close: () => void; given: (name: string, password: string) => void }) {
  const [f, setF] = useState({ name: "", role: "user" }), [busy, setBusy] = useState(false)
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent>
    <DialogHeader><DialogTitle>Add user</DialogTitle></DialogHeader>
    <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (!await act("Add user", async () => { const r = await api<{ user: User; password: string }>("POST", "/users", f); given(r.user.name, r.password) })) setBusy(false) }}>
      <div className="grid grid-cols-[1fr_8rem] gap-2"><Field label="Name"><Input autoFocus required pattern="[a-z][a-z0-9._\-]+" title="Small letters, digits and . _ -" maxLength={32} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase() })} /></Field>
        <Field label="Role"><NativeSelect className="w-full" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><O value="user">User</O><O value="admin">Admin</O></NativeSelect></Field></div>
      <p className="text-xs text-muted-foreground">{f.role === "admin" ? "Also manages users, public addresses and server-wide rules, and can view the panel as any user." : "Has their own sandboxes, knowledge, model providers and settings, within limits. Sees nothing of others."}</p>
      <DialogFooter><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button type="submit" disabled={busy}>Add</Button></DialogFooter></form></DialogContent></Dialog>
}

function Limits({ u, close }: { u: User; close: () => void }) {
  const [f, setF] = useState({ max_sandboxes: u.max_sandboxes, max_mem_gb: u.max_mem_gb, max_disk_gb: u.max_disk_gb, shared_model: u.shared_model })
  const num = (k: "max_sandboxes" | "max_mem_gb" | "max_disk_gb", label: string) => <Field label={label}><Input type="number" min={0} required value={f[k]} onChange={(e) => setF({ ...f, [k]: +e.target.value })} /></Field>
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent>
    <DialogHeader><DialogTitle>Limits of {u.name}</DialogTitle></DialogHeader>
    <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); if (await act("Save limits", () => api("PATCH", `/users/${u.id}`, f))) close() }}>
      <div className="grid grid-cols-3 gap-2">{num("max_sandboxes", "Sandboxes")}{num("max_mem_gb", "Running memory, GB")}{num("max_disk_gb", "Disk, GB")}</div>
      <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={f.shared_model} onCheckedChange={(v) => setF({ ...f, shared_model: v === true })} />May use the model providers of the admins. The keys stay on the server, but it costs the admins' money.</label>
      <DialogFooter><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button type="submit">Save</Button></DialogFooter></form></DialogContent></Dialog>
}

const TUNNEL = "ssh -N -L 8700:127.0.0.1:8700 thorfinn@SERVER"
function Keys({ u, close }: { u: User; close: () => void }) {
  const [add, setAdd] = useState("")
  const save = (keys: string[], label: string) => act(label, () => api("PUT", `/users/${u.id}/keys`, { keys }))
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent className="sm:max-w-lg">
    <DialogHeader><DialogTitle>SSH keys of {u.name}</DialogTitle><DialogDescription>A key opens a tunnel to this panel. It gives no shell and reaches nothing else.</DialogDescription></DialogHeader>
    {u.keys.length > 0 && <div className="divide-y rounded-lg border text-xs">{u.keys.map((k) => <div key={k} className="flex h-8 items-center gap-2 pr-1 pl-2.5"><code className="flex-1 truncate">{k}</code><IconButton icon={Delete02Icon} label="Remove key" onClick={() => save(u.keys.filter((x) => x !== k), "Remove key")} /></div>)}</div>}
    <form className="flex flex-col gap-2" onSubmit={async (e) => { e.preventDefault(); if (await save([...u.keys, add], "Add key")) setAdd("") }}><Field label="Public key"><Textarea className="font-mono text-[11px]" placeholder="ssh-ed25519 AAAA…" value={add} onChange={(e) => setAdd(e.target.value)} /></Field><div><Button type="submit" variant="outline" disabled={!add.trim()}>Add key</Button></div></form>
    <div className="flex items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-2.5"><code className="flex-1 truncate text-[11px]">{TUNNEL}</code><IconButton icon={Copy01Icon} label="Copy" onClick={() => act("Copy", () => navigator.clipboard.writeText(TUNNEL))} /></div>
    <DialogFooter><Button onClick={close}>Done</Button></DialogFooter></DialogContent></Dialog>
}

const Share = ({ used, max, unit = "" }: { used: number; max: number | null; unit?: string }) => <div className="flex w-24 flex-col gap-0.5 text-[11px] leading-4 text-muted-foreground tabular-nums"><span>{max == null ? used : `${used} of ${max}`}{unit}</span>{max != null && <Bar alarm value={max ? (100 * used) / max : 100} />}</div>

export function Users() {
  const me = useMe()
  const { data, error } = usePoll<User[]>("/users", 4000)
  const [box, setBox] = useState<{ kind: "limits" | "keys"; id: number } | null>(null), [adding, setAdding] = useState(false), [given, setGiven] = useState<{ name: string; password: string } | null>(null)
  const [confirm, ask] = useConfirm()
  const patch = (u: User, label: string, b: object) => act(label, () => api("PATCH", `/users/${u.id}`, b)), cur = data?.find((u) => u.id === box?.id)
  return (
    <Page title="Users" hint={data && `${data.length}`} actions={<Button onClick={() => setAdding(true)}><Icon of={UserAdd01Icon} />Add user</Button>}>
      {error && <Problem>{error}</Problem>}{!data && !error && <Loading />}
      {data && <div className="overflow-hidden rounded-lg border"><Table><TableHeader><TableRow className="hover:bg-transparent"><TableHead>Name</TableHead><TableHead>Role</TableHead><TableHead>Sandboxes</TableHead><TableHead>Running memory</TableHead><TableHead>Disk</TableHead><TableHead>Admins' models</TableHead><TableHead>SSH keys</TableHead><TableHead className="w-full">Last seen</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>{data.map((u) => { const cap = (n: number) => (u.role === "admin" ? null : n); return <TableRow key={u.id} className="h-9" data-user={u.name}>
          <TableCell><span className="flex items-center gap-2"><span className={u.disabled ? "text-muted-foreground line-through" : "font-medium"}>{u.name}</span>{u.id === me.id && <Badge variant="secondary">You</Badge>}{u.disabled ? <Badge variant="outline">Off</Badge> : u.must_change && <Badge variant="outline">Not signed in yet</Badge>}</span></TableCell>
          <TableCell>{u.role === "admin" ? <Badge>Admin</Badge> : <Badge variant="secondary">User</Badge>}</TableCell>
          <TableCell><Share used={u.sandboxes} max={cap(u.max_sandboxes)} /></TableCell><TableCell><Share used={u.mem_gb} max={cap(u.max_mem_gb)} unit=" GB" /></TableCell><TableCell><Share used={u.disk_gb} max={cap(u.max_disk_gb)} unit=" GB" /></TableCell>
          <TableCell className="text-muted-foreground">{u.role === "admin" ? "" : u.shared_model ? "Yes" : "No"}</TableCell><TableCell className="text-muted-foreground tabular-nums">{u.keys.length || "None"}</TableCell><TableCell className="text-muted-foreground">{ago(u.seen_at)}</TableCell>
          <TableCell><DropdownMenu><DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={`More for ${u.name}`} />}><Icon of={MoreHorizontalIcon} /></DropdownMenuTrigger><DropdownMenuContent align="end">
            {u.id !== me.id && <DropdownMenuItem onClick={() => ask({ title: `View the panel as ${u.name}?`, text: "You see their sandboxes, knowledge and settings, and what you do is done as them. Both of you find it in Activity.", label: "View as", calm: true, go: () => act("View as user", () => api("POST", `/users/${u.id}/look`)).then((ok) => { if (ok) { location.hash = "#/"; location.reload() } }) })}><Icon of={ViewIcon} />View as {u.name}</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => setBox({ kind: "keys", id: u.id })}><Icon of={Key01Icon} />SSH keys</DropdownMenuItem>
            {u.role === "user" && <DropdownMenuItem onClick={() => setBox({ kind: "limits", id: u.id })}><Icon of={SquareLock02Icon} />Limits</DropdownMenuItem>}
            {u.id !== me.id && <><DropdownMenuItem onClick={() => ask({ title: `Give ${u.name} a new password?`, text: "They are signed out everywhere, and choose their own at the next sign-in.", label: "New password", calm: true, go: () => act("New password", async () => setGiven({ name: u.name, ...(await api<{ password: string }>("POST", `/users/${u.id}/reset`)) })) })}><Icon of={SquareLock02Icon} />New password</DropdownMenuItem>
              <DropdownMenuItem onClick={() => ask(u.role === "admin" ? { title: `Make ${u.name} a normal user?`, text: "They keep what is theirs, and can no longer manage users or the server.", label: "Make user", go: () => patch(u, "Change role", { role: "user" }) } : { title: `Make ${u.name} an admin?`, text: "They can then manage users and the server, and view the panel as anybody, you included.", label: "Make admin", go: () => patch(u, "Change role", { role: "admin" }) })}><Icon of={UserShield01Icon} />{u.role === "admin" ? "Make user" : "Make admin"}</DropdownMenuItem>
              <DropdownMenuSeparator />
              {u.disabled ? <DropdownMenuItem onClick={() => patch(u, "Turn on", { disabled: false })}><Icon of={UserCheck01Icon} />Turn on</DropdownMenuItem> : <DropdownMenuItem onClick={() => ask({ title: `Turn off ${u.name}?`, text: "They are signed out and cannot come back until you turn them on. Their sandboxes keep running, without a model.", label: "Turn off", go: () => patch(u, "Turn off", { disabled: true }) })}><Icon of={UserBlock01Icon} />Turn off</DropdownMenuItem>}
              {u.role === "user" && <DropdownMenuItem variant="destructive" onClick={() => ask({ title: `Remove ${u.name}?`, text: `${u.sandboxes ? `Their ${u.sandboxes === 1 ? "sandbox is" : `${u.sandboxes} sandboxes are`} deleted, with snapshots and templates. ` : ""}Their knowledge becomes yours. To keep everything, turn them off instead.`, label: "Remove", go: () => act("Remove user", () => api("DELETE", `/users/${u.id}`)) })}><Icon of={Delete02Icon} />Remove</DropdownMenuItem>}</>}
          </DropdownMenuContent></DropdownMenu></TableCell></TableRow> })}</TableBody></Table></div>}
      {adding && <AddUser close={() => setAdding(false)} given={(name, password) => { setAdding(false); setGiven({ name, password }) }} />}{given && <Given {...given} close={() => setGiven(null)} />}
      {cur && box?.kind === "limits" && <Limits u={cur} close={() => setBox(null)} />}{cur && box?.kind === "keys" && <Keys u={cur} close={() => setBox(null)} />}{confirm}
    </Page>
  )
}
