import { useState } from "react"
import { drag } from "@/lib/dnd"
import { Add01Icon, ArrowDown01Icon, Delete02Icon, Link01Icon, Unlink01Icon } from "@hugeicons/core-free-icons"
import { Grip, Loading, Section, useConfirm } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { act, api, type Exposure, type Policy, type Sandbox, usePoll } from "@/lib/api"
import { useAdmin } from "@/lib/me"

export type Net = { main_ip: string; ips: { addr: string; note: string }[]; global_policy: Policy; default_policy: Policy; exposures: Exposure[] }
export const useNet = () => usePoll<Net>("/network", 3000)
const list = (s: string) => s.split(/[\s,]+/).filter(Boolean)
const ALL = "All its ports open to the whole internet. To allow only some, fill in the allowed IPs."
const v6 = (a: string) => a.includes(":")

/** Attach a whole IPv4 address, or open one port of it. Either the sandbox or the address is given, and the other is chosen here. */
export function AttachForm({ net, sid, ip, sandboxes, done }: { net: Net; sid?: string; ip?: string; sandboxes?: Sandbox[]; done?: () => void }) {
  const free = net.ips.filter((i) => !v6(i.addr))
  const taken = (a: string) => net.exposures.some((e) => e.ip === a && !e.public_port)
  const [f, setF] = useState({ ip: ip ?? free.find((i) => !taken(i.addr))?.addr ?? net.main_ip, sid: sid ?? "", what: "all", port: "", guest: "", proto: "tcp", src: "" })
  const main = f.ip === net.main_ip, whole = !main && f.what === "all"
  const [confirm, ask] = useConfirm()
  const send = async () => {
    const ok = await act(whole ? "Attach IP" : "Open port", () => api("POST", `/expose/${f.sid}`, { ip: f.ip, proto: f.proto, public_port: whole ? null : +f.port, guest_port: whole || !f.guest ? null : +f.guest, sources: list(f.src) }))
    if (ok) { setF({ ...f, port: "", guest: "", src: "" }); done?.() }
  }
  return (
    <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (whole && !list(f.src).length) ask({ title: `Attach ${f.ip}${sandboxes ? ` to ${sandboxes.find((s) => s.id === f.sid)?.name}` : ""}, open to anyone?`, text: ALL, label: "Attach", go: send }); else send() }}>
      {!ip && <NativeSelect aria-label="Public IP" value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value })}>{free.map((i) => <O key={i.addr} value={i.addr}>{i.addr}{taken(i.addr) ? " (attached)" : ""}</O>)}<O value={net.main_ip}>{net.main_ip} (server's own)</O></NativeSelect>}
      {!sid && <NativeSelect aria-label="Sandbox" required value={f.sid} onChange={(e) => setF({ ...f, sid: e.target.value })}><O value="">Choose a sandbox</O>{sandboxes?.map((s) => <O key={s.id} value={s.id}>{s.name}</O>)}</NativeSelect>}
      {!main && <NativeSelect aria-label="What to open" value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })}><O value="all">Whole address</O><O value="port">One port</O></NativeSelect>}
      {!whole && <><NativeSelect aria-label="Protocol" value={f.proto} onChange={(e) => setF({ ...f, proto: e.target.value })}><O value="tcp">TCP</O><O value="udp">UDP</O></NativeSelect>
        <Input aria-label="Public port" className="w-28" type="number" min={1} max={65535} required placeholder="Public port" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} />
        <Input aria-label="Sandbox port" className="w-32" type="number" min={1} max={65535} placeholder="Same in sandbox" value={f.guest} onChange={(e) => setF({ ...f, guest: e.target.value })} /></>}
      <Input aria-label="Allowed sources" className="w-52" placeholder="Allowed IPs (empty: anyone)" value={f.src} onChange={(e) => setF({ ...f, src: e.target.value })} />
      <Button type="submit" disabled={!f.sid}><Icon of={whole ? Link01Icon : Add01Icon} />{whole ? "Attach" : "Open port"}</Button>
      {done && <Button type="button" variant="ghost" onClick={done}>Cancel</Button>}{confirm}
    </form>
  )
}

/** Picks a sandbox, and asks before anything becomes public. */
function Choose({ label, list: l, pick }: { label: string; list: Sandbox[]; pick: (s: Sandbox) => void }) {
  return <DropdownMenu><DropdownMenuTrigger disabled={!l.length} render={<Button size="sm" variant="outline" />}>{label}<Icon of={ArrowDown01Icon} /></DropdownMenuTrigger><DropdownMenuContent align="start">{l.map((s) => <DropdownMenuItem key={s.id} onClick={() => pick(s)}>{s.name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
}

/** Something that is open to the outside. On the page of a sandbox its address comes first, on the Network page the sandbox. */
function Open({ e, owner, sandboxes }: { e: Exposure; owner?: Sandbox | null; sandboxes?: Sandbox[] }) {
  const [confirm, ask] = useConfirm(), admin = useAdmin()
  const all = owner !== undefined, what = e.public_port ? `${e.public_port}/${e.proto}${e.guest_port !== e.public_port ? ` → ${e.guest_port}` : ""}` : "All ports", who = e.sources.length ? e.sources.join(", ") : "anyone"
  return (
    <div {...(all ? drag(() => ({ kind: "exposure", e }), () => `${e.ip}${e.public_port ? `:${e.public_port}` : ""}`) : {})} className="group flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {all && <Grip className="-mr-1.5 ml-4" />}{all ? owner ? <a className="flex items-center gap-1.5 font-medium underline-offset-2 hover:underline" href={`#/sandbox/${owner.id}/network`}>{owner.name}</a> : <span className="font-medium">{e.sandbox_name} <span className="font-normal text-muted-foreground">of {e.user_name}</span></span> : null}
      {(!all || v6(e.ip)) && <code className="break-all">{e.ip}</code>}<span>{what}</span><span className={e.sources.length ? "text-muted-foreground" : "font-medium"}>from {who}</span>
      <span className="flex items-center gap-1">{sandboxes && !v6(e.ip) && <Choose label="Move to" list={sandboxes.filter((s) => s.id !== e.sandbox_id && s.role === "sandbox")} pick={(s) => ask({ title: `Move ${e.ip}${e.public_port ? `, port ${e.public_port},` : ""} to ${s.name}?`, text: "Open connections end.", label: "Move", calm: true, go: () => act("Move", () => api("PUT", `/expose/${e.id}`, { sandbox_id: s.id })) })} />}
        {admin && <Button size="sm" variant="outline" onClick={() => act(e.public_port ? "Close port" : "Detach", () => api("DELETE", `/expose/${e.id}`))}><Icon of={Unlink01Icon} />{e.public_port ? "Close" : "Detach"}</Button>}</span>{confirm}
    </div>
  )
}

/** The Network tab of one sandbox. */
export function SandboxIps({ s }: { s: Sandbox }) {
  const { data: net } = useNet(), admin = useAdmin()
  const [src, setSrc] = useState("")
  const [confirm, ask] = useConfirm()
  if (!net) return <Section title="Public addresses and ports"><Loading rows={2} /></Section>
  const block = net.ips.find((i) => v6(i.addr)), six = s.exposures.find((e) => v6(e.ip))
  return (
    <Section title="Public addresses and ports" info="A whole address opens all ports, and the sandbox's own connections come from it. For IPv6, programs must listen on ::, and with outbound rules set the sandbox cannot connect out over it.">
      {s.exposures.length === 0 ? <p className="text-xs text-muted-foreground">Nothing is open.</p> : s.exposures.map((e) => <Open key={e.id} e={e} />)}
      {admin && block && !six && <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); const go = () => act("Get IPv6 address", () => api("POST", `/expose/${s.id}`, { ip: block.addr, sources: list(src) })).then((ok) => ok && setSrc("")); if (list(src).length) go(); else ask({ title: `Give ${s.name} an IPv6 address, open to anyone?`, text: ALL, label: "Get address", go }) }}>
        <Input aria-label="Allowed IPv6 sources" className="w-52" placeholder="Allowed IPv6 (empty: anyone)" value={src} onChange={(e) => setSrc(e.target.value)} /><Button type="submit" variant="outline"><Icon of={Add01Icon} />Get an IPv6 address</Button></form>}
      {admin ? <AttachForm net={net} sid={s.id} /> : <p className="text-xs text-muted-foreground">Only an admin can open the sandbox to the internet.</p>}{confirm}
    </Section>
  )
}

/** All public addresses of the server, on the Network page. Drag a free one onto a sandbox, or use the buttons. */
export function PublicIps({ net, sandboxes }: { net: Net; sandboxes: Sandbox[] }) {
  const [f, setF] = useState({ addr: "", note: "" })
  const [open, setOpen] = useState("")
  const [confirm, ask] = useConfirm()
  const boxes = sandboxes.filter((s) => s.role === "sandbox")
  return (
    <Section title="Public IPs" info="Attach an address to the server at your provider first, then add it here. A sandbox can have one IPv4 and one random IPv6 address of its own.">
      <div className="w-fit max-w-full min-w-[min(100%,40rem)] divide-y rounded-lg border text-xs">{[{ addr: net.main_ip, note: "The server's own" }, ...net.ips].map((ip) => {
        const own = ip.addr === net.main_ip, block = v6(ip.addr), used = net.exposures.filter((e) => block ? v6(e.ip) : e.ip === ip.addr), whole = used.some((e) => !e.public_port), can = block || (!own && !whole)
        return (
          <div key={ip.addr} className="flex flex-col px-2">
            <div {...(can ? drag(() => ({ kind: "ip", ip: ip.addr }), () => ip.addr) : {})} className="group flex min-h-9 flex-wrap items-center gap-x-3">{can ? <Grip className="-mr-1.5" /> : <span className="-mr-1.5 w-3.5" />}<code className="w-44 shrink-0">{ip.addr}</code><span className="w-36 truncate text-muted-foreground">{ip.note || (block ? "IPv6 block" : "")}</span>
              {block ? <Choose label="Give an address to" list={boxes.filter((s) => !used.some((e) => e.sandbox_id === s.id))} pick={(s) => ask({ title: `Give ${s.name} an IPv6 address, open to anyone?`, text: "All its ports open to the whole internet. To allow only some, use the Network tab of the sandbox.", label: "Give address", go: () => act("Get IPv6 address", () => api("POST", `/expose/${s.id}`, { ip: ip.addr })) })} />
                : !whole && <Button size="sm" variant="outline" aria-expanded={open === ip.addr} onClick={() => setOpen(open === ip.addr ? "" : ip.addr)}><Icon of={own ? Add01Icon : Link01Icon} />{own ? "Open port" : "Attach"}</Button>}
              {!own && used.length === 0 && <IconButton icon={Delete02Icon} label={`Remove ${ip.addr}`} className="row-actions" onClick={() => ask({ title: `Remove ${ip.addr} from the panel?`, text: "It stays attached to the server at your provider.", label: "Remove", go: () => act("Remove IP", () => api("DELETE", `/ips/${ip.addr}`)) })} />}</div>
            {used.map((e) => <Open key={e.id} e={e} owner={sandboxes.find((s) => s.id === e.sandbox_id) ?? null} sandboxes={sandboxes} />)}
            {open === ip.addr && <div className="py-2 pl-5"><AttachForm net={net} ip={ip.addr} sandboxes={boxes} done={() => setOpen("")} /></div>}
          </div>
        )
      })}</div>
      <form className="flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); act("Add IP", () => api("POST", "/ips", f)).then((ok) => ok && setF({ addr: "", note: "" })) }}><Input aria-label="IP" className="w-52" required placeholder="IPv4 address or IPv6 block" value={f.addr} onChange={(e) => setF({ ...f, addr: e.target.value })} /><Input aria-label="Note" className="w-40" placeholder="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /><Button type="submit" variant="outline"><Icon of={Add01Icon} />Add IP</Button></form>{confirm}
    </Section>
  )
}
