import { useState } from "react"
import { ArrowDown01Icon, Cancel01Icon, Tag01Icon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Popover } from "@/components/ui/popover"
import { Icon } from "@/components/icon"
import { act, api, type Entry, type Filters } from "@/lib/api"

type All = Filters["tags"]
/** The same spelling as the server uses. */
const clean = (t: string) => t.trim().replace(/^#+/, "").toLowerCase().split(/\s+/).join("-")

function Row({ name, n, on, some, set }: { name: string; n?: number; on: boolean; some?: boolean; set: (v: boolean) => void }) {
  return <label className="flex h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-muted"><Checkbox checked={on} indeterminate={some} onCheckedChange={(v) => set(v === true)} /><span className="min-w-0 flex-1 truncate">{name}</span>{n != null && <span className="meta">{n}</span>}</label>
}

/** Chooses tags to filter by. An entry must have all of them. */
export function TagFilter({ all, tags, set }: { all: All; tags: string[]; set: (t: string[]) => void }) {
  const [q, setQ] = useState("")
  const toggle = (t: string, on: boolean) => set(on ? [...tags, t] : tags.filter((x) => x !== t))
  const list = all.filter((t) => t.name.includes(clean(q)))
  return <div className="flex flex-wrap items-center gap-1.5">
    <Popover align="start" label="Filter by tags" className="w-60 gap-1 p-1.5" trigger={<Button variant="outline"><Icon of={Tag01Icon} />Tags<Icon of={ArrowDown01Icon} /></Button>}>
      {all.length > 8 && <Input autoFocus aria-label="Find a tag" placeholder="Find a tag" value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="max-h-72 overflow-auto">{list.map((t) => <Row key={t.name} name={t.name} n={t.entries} on={tags.includes(t.name)} set={(v) => toggle(t.name, v)} />)}</div>
      {list.length === 0 && <p className="px-1.5 py-1 text-muted-foreground">{all.length ? "No such tag." : "No tags yet. Select entries to tag them. Agents add tags too."}</p>}
    </Popover>
    {tags.map((t) => <Button key={t} variant="secondary" aria-label={`Stop filtering by ${t}`} onClick={() => toggle(t, false)}>#{t}<Icon of={Cancel01Icon} className="size-3" /></Button>)}
  </div>
}

/** Changes the tags of entries. A dash means that only some of them have the tag. */
export function TagEditor({ entries, all }: { entries: Entry[]; all: All }) {
  const [q, setQ] = useState("")
  const ids = entries.map((e) => e.id), name = clean(q), have = (t: string) => entries.filter((e) => e.tags.includes(t)).length
  const names = [...new Set([...entries.flatMap((e) => e.tags), ...all.map((t) => t.name)])].filter((t) => t.includes(name))
  const set = (t: string, on: boolean) => act(`${on ? "Tag" : "Untag"} ${ids.length === 1 ? entries[0].key : `${ids.length} entries`}`, () => api("POST", "/knowledge/tag", { ids, [on ? "add" : "remove"]: [t] }))
  return <form className="flex flex-col gap-1" onSubmit={async (e) => { e.preventDefault(); if (name && (await set(name, true))) setQ("") }}>
    <div className="flex gap-1.5"><Input autoFocus aria-label="Tag" maxLength={40} placeholder="Find or add a tag" value={q} onChange={(e) => setQ(e.target.value)} />{name && !names.includes(name) && <Button type="submit">Add</Button>}</div>
    <div className="max-h-64 overflow-auto">{names.map((t) => { const n = have(t); return <Row key={t} name={t} on={n === ids.length && n > 0} some={n > 0 && n < ids.length} set={(v) => set(t, v)} /> })}</div>
  </form>
}
