import { useState } from "react"
import { Row, useConfirm } from "@/components/bits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { act, api, usePoll } from "@/lib/api"

type G = { set: boolean; login: string; expires: string; refused: boolean }
const NEW = "https://github.com/settings/personal-access-tokens/new?name=Thorfinn&contents=read&issues=read&pull_requests=read"

/** One token for all sandboxes of a user. It is never sent back to the browser. */
export function GithubToken() {
  const { data, reload } = usePoll<G>("/github", 30_000)
  const [t, setT] = useState(""), [busy, setBusy] = useState(false)
  const [confirm, ask] = useConfirm()
  const save = async (token: string) => { setBusy(true); if (await act(token ? "Save token" : "Remove token", () => api("PUT", "/github", { token }))) { setT(""); reload() } setBusy(false) }
  return (
    <Row label="Read-only token" info="Lets all your sandboxes fetch private repos, and read their issues and pull requests. Use a fine-grained token with read access to Contents, Issues and Pull requests, for only the repos you need. No sandbox can see it, and nothing can be changed with it.">
      {data?.set && <div className="flex h-7 items-center gap-1.5"><span className="font-medium">{data.login}</span>{data.refused ? <span className="text-destructive">GitHub no longer accepts it</span> : data.expires && <span className="text-muted-foreground">expires {data.expires}</span>}<Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => ask({ title: "Remove the GitHub token?", text: "Sandboxes can no longer fetch your private repos. What they already cloned stays.", label: "Remove", go: () => save("") })}>Remove</Button></div>}
      <form className="flex w-full gap-1.5" onSubmit={(e) => { e.preventDefault(); save(t) }}><Input aria-label="GitHub token" type="password" autoComplete="off" placeholder={data?.set ? "New token, to replace it" : "github_pat_…"} value={t} onChange={(e) => setT(e.target.value)} />{t.trim() ? <Button type="submit" disabled={busy}>{busy ? "Checking…" : "Save token"}</Button> : !data?.set && <Button nativeButton={false} variant="outline" render={<a href={NEW} target="_blank" rel="noreferrer" />}>Create one</Button>}</form>{confirm}
    </Row>
  )
}
