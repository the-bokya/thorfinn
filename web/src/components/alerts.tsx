import { useEffect, useState } from "react"
import { Notification03Icon, SentIcon } from "@hugeicons/core-free-icons"
import { Loading, None, Problem, Row, useConfirm } from "@/components/bits"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { act, ago, api, usePoll } from "@/lib/api"

type Bot = { set: boolean; name: string; linked: string; trouble: string }
type Chat = { id: string; type: string; name: string }
type A = { on: boolean; chat: string; chat_name: string; every: number; about: string; quiet: boolean; last_at: number | null; last_text: string; error: string | null; next_at: number | null; busy: boolean }

/** One bot for all orchestrators of a user. The token is never sent back to the browser. */
export function TelegramBot() {
  const { data, reload } = usePoll<Bot>("/telegram", 5000)
  const [t, setT] = useState(""), [url, setUrl] = useState("")
  const [confirm, ask] = useConfirm()
  const save = async (token: string) => { if (await act(token ? "Save bot" : "Remove bot", () => api("PUT", "/telegram", { token }))) { setT(""); reload() } }
  return (<>
    <Row label="Bot" info="Create one with @BotFather and paste its token. No sandbox can see it.">
      {data?.set && <div className="flex h-7 items-center gap-1.5"><span className="font-medium">@{data.name}</span><Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => ask({ title: `Remove @${data.name}?`, text: "Alerts and chat on Telegram stop.", label: "Remove", go: () => save("") })}>Remove</Button></div>}
      <form className="flex w-full gap-1.5" onSubmit={(e) => { e.preventDefault(); save(t) }}><Input aria-label="Bot token" type="password" autoComplete="off" placeholder={data?.set ? "New token, to replace it" : "123456789:ABC…"} value={t} onChange={(e) => setT(e.target.value)} />{t.trim() && <Button type="submit">Save bot</Button>}</form>{confirm}
    </Row>
    {data?.set && <Row label="Chat" info="Talk to your orchestrator in a direct message with the bot. Only the account you link can. Open the link and press Start. It works once, for 10 minutes.">
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">{data.linked ? <><span className="font-medium">{data.linked}</span><Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => ask({ title: "Unlink Telegram?", text: "You can no longer chat with your orchestrator there. Alerts go on.", label: "Unlink", go: () => act("Unlink Telegram", () => api("DELETE", "/telegram/link")).then(() => { setUrl(""); reload() }) })}>Unlink</Button></>
        : url ? <Button nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}>Open Telegram</Button> : <Button variant="outline" onClick={() => act("Make link", async () => setUrl((await api<{ url: string }>("POST", "/telegram/link")).url))}>Link my Telegram</Button>}
        {data.trouble && <span className="text-destructive">{data.trouble}</span>}</div>
    </Row>}
  </>)
}

const UNITS: [string, number][] = [["minutes", 1], ["hours", 60]]
const TYPES: Record<string, string> = { private: "Direct message", group: "Group", supergroup: "Group", channel: "Channel" }

export function Alerts({ id }: { id: string }) {
  const { data: bot } = usePoll<Bot>("/telegram", 15_000)
  const { data, reload, error } = usePoll<A>(`/alerts/${id}`, 4000)
  const [f, setF] = useState<A | null>(null)
  const [unit, setUnit] = useState(1)
  const [chats, setChats] = useState<Chat[] | null>(null)
  useEffect(() => { if (data && !f) { const h = data.every >= 60 && data.every % 60 === 0; setUnit(h ? 60 : 1); setF({ ...data, every: h ? data.every / 60 : data.every }) } }, [data, f])
  if (error && !data) return <Problem>{error}</Problem>
  if (!f || !data || !bot) return <Loading rows={5} />
  if (!bot.set) return <None action={<Button nativeButton={false} render={<a href="#/settings" />}>Add a Telegram bot</Button>}>Alerts tell you on Telegram what happened while you were away.</None>
  const body = { on: true, chat: f.chat, chat_name: f.chat_name, every: Math.round(f.every * unit), about: f.about, quiet: f.quiet }
  const changed = (["chat", "every", "about", "quiet"] as const).some((k) => body[k] !== data[k])
  const mins = data.next_at ? Math.max(0, Math.round((data.next_at - Date.now() / 1000) / 60)) : 0
  const now = () => act("Start alert", () => api("POST", `/alerts/${id}/now`)).then(reload)
  return (
    <form className="flex max-w-3xl flex-col gap-2.5 text-xs" onSubmit={async (e) => { e.preventDefault(); if (await act("Save alerts", () => api("PUT", `/alerts/${id}`, body))) reload() }}>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border p-2 pl-3"><Icon of={Notification03Icon} className={data.on ? "size-4" : "size-4 text-muted-foreground"} /><span className="mr-auto pl-1"><span className="font-medium">{data.on ? "On" : "Off"}</span>{data.on && <span className="text-muted-foreground">, {mins ? `next in ${mins} min` : "next one now"}</span>}</span>
        <Button type="button" variant="outline" disabled={!data.chat || data.busy || (data.on && changed)} title={data.on && changed ? "Save first" : undefined} onClick={now}><Icon of={SentIcon} />{data.busy ? "Writing…" : "Send one now"}</Button>
        {data.on ? <Button type="button" variant="outline" onClick={() => act("Turn off alerts", () => api("PUT", `/alerts/${id}`, { ...data, on: false })).then(reload)}>Turn off</Button> : <Button type="submit">Turn on</Button>}</div>
      {data.error && <Problem>{data.error}</Problem>}
      <Row label="Send to" info="Missing a chat? Press Start in a direct message with the bot, send /start in a group with it, or make it an admin of the channel. Then find chats again."><div className="flex w-full flex-wrap items-center gap-1.5"><Input aria-label="Chat" className="w-48" required placeholder="Chat id or @channel" value={f.chat} onChange={(e) => setF({ ...f, chat: e.target.value, chat_name: "" })} />{f.chat_name && <span className="font-medium">{f.chat_name}</span>}
          <Button type="button" variant="outline" onClick={() => act("Find chats", async () => setChats(await api<Chat[]>("GET", "/telegram/chats")))}>Find chats</Button>
          <Button type="button" variant="ghost" disabled={!f.chat.trim()} onClick={() => act("Send test message", () => api("POST", `/alerts/${id}/test`, body))}>Send test</Button></div>
        {chats && chats.length > 0 && <div className="flex flex-wrap gap-1.5">{chats.map((c) => <Button key={c.id} type="button" size="sm" variant={f.chat === c.id ? "secondary" : "outline"} onClick={() => setF({ ...f, chat: c.id, chat_name: c.name })}>{c.name}<span className="font-normal text-muted-foreground">{TYPES[c.type] ?? c.type}</span></Button>)}</div>}
        {chats?.length === 0 && <span className="text-muted-foreground">No chats found.</span>}</Row>
      <Row label="Every"><div className="flex flex-wrap items-center gap-1.5"><Input aria-label="How often" type="number" className="w-16" required min={1} max={unit === 1 ? 10080 : 168} value={String(f.every)} onChange={(e) => setF({ ...f, every: +e.target.value })} /><NativeSelect aria-label="Unit" value={String(unit)} onChange={(e) => setUnit(+e.target.value)}>{UNITS.map(([l, n]) => <O key={n} value={String(n)}>{l}</O>)}</NativeSelect>
        <label className="ml-2 flex items-center gap-1.5"><Checkbox checked={f.quiet} onCheckedChange={(v) => setF({ ...f, quiet: v === true })} />Only if something changed</label></div></Row>
      <Row label="What to report"><Textarea aria-label="What to report" className="min-h-14" maxLength={2000} placeholder="Leave empty for what was done, what is stuck and what needs you" value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} />{data.on && changed && <Button type="submit" size="sm">Save</Button>}</Row>
      {data.last_text && <Row label={`Last, ${ago(data.last_at)}`}><p className="py-1.5 whitespace-pre-wrap">{data.last_text}</p></Row>}
    </form>
  )
}
