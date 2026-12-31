import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { SaveBar } from "@/components/bits"
import { Icon, IconButton } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption as O } from "@/components/ui/native-select"
import { type Policy, type Rule, useDraft } from "@/lib/api"

const blank = (): Rule => ({ action: "allow", type: "domain", value: "", ports: "", proto: "any", note: "" })

export function PolicyEditor({ value, onSave, noDefault }: { value: Policy; onSave: (p: Policy) => Promise<unknown>; noDefault?: boolean }) {
  const d = useDraft(value), p = d.v ?? value, setP = d.set
  const set = (i: number, r: Partial<Rule>) => setP({ ...p, rules: p.rules.map((x, j) => (j === i ? { ...x, ...r } : x)) })
  return (
    <div className="flex flex-col gap-1.5">
      {!noDefault && (
        <NativeSelect aria-label="Default" value={p.default} onChange={(e) => setP({ ...p, default: e.target.value as Policy["default"] })} className="w-full max-w-72">
          <O value="allow">Allow all, except the blocks below</O><O value="deny">Block all, except the allows below</O>
        </NativeSelect>
      )}
      {p.rules.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5">
          <NativeSelect aria-label="Action" value={r.action} onChange={(e) => set(i, { action: e.target.value as Rule["action"] })}><O value="allow">Allow</O><O value="deny">Block</O></NativeSelect>
          <NativeSelect aria-label="Type" value={r.type} onChange={(e) => set(i, { type: e.target.value as Rule["type"] })}><O value="domain">Domain</O><O value="ip">IP or network</O></NativeSelect>
          <Input aria-label="Value" className="w-52" value={r.value} placeholder={r.type === "domain" ? "example.com or *.example.com" : "203.0.113.0/24"} onChange={(e) => set(i, { value: e.target.value })} />
          <Input aria-label="Ports" className="w-32" value={r.ports} placeholder="All ports" onChange={(e) => set(i, { ports: e.target.value })} />
          <NativeSelect aria-label="Protocol" value={r.proto} onChange={(e) => set(i, { proto: e.target.value as Rule["proto"] })}><O value="any">TCP and UDP</O><O value="tcp">TCP</O><O value="udp">UDP</O></NativeSelect>
          <Input aria-label="Note" className="w-40" value={r.note} placeholder="Note" onChange={(e) => set(i, { note: e.target.value })} />
          <IconButton icon={Delete02Icon} label="Remove rule" onClick={() => setP({ ...p, rules: p.rules.filter((_, j) => j !== i) })} />
        </div>
      ))}
      <div className="flex gap-1.5">
        <Button variant="outline" size="sm" onClick={() => setP({ ...p, rules: [...p.rules, { ...blank(), action: noDefault || p.default === "allow" ? "deny" : "allow" }] })}><Icon of={Add01Icon} />Add rule</Button>
        <SaveBar dirty={d.dirty} label="Save rules" save={() => onSave(p)} undo={d.undo} />
      </div>
    </div>
  )
}
