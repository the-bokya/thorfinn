import { type DragEvent, useState, useSyncExternalStore } from "react"
import { act, type Exposure, type Sandbox } from "@/lib/api"

/** What is being dragged. Files come from the computer, the rest from this page. */
export type Drag = { kind: "entries"; ids: number[]; box: number | null } | { kind: "sandboxes"; list: Sandbox[] } | { kind: "ip"; ip: string } | { kind: "exposure"; e: Exposure } | { kind: "files" } | { kind: "tab"; id: string }

let cur: Drag | null = null
const subs = new Set<() => void>()
const set = (d: Drag | null) => { if (cur !== d) { cur = d; subs.forEach((f) => f()) } }
export const useDrag = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => cur)

/** Makes an element draggable. `label` is what follows the pointer. */
export function drag(make: () => Drag, label: () => string) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation()
      const d = make(), tip = document.createElement("div")
      tip.textContent = label()
      tip.className = "fixed -top-96 left-0 max-w-72 truncate rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground"
      document.body.append(tip)
      e.dataTransfer.clearData(); e.dataTransfer.setData("text/plain", label()); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setDragImage(tip, -8, -8)
      setTimeout(() => { tip.remove(); set(d) })     // changing the page during dragstart would cancel the drag
    },
    onDragEnd: () => setTimeout(() => set(null)),
  }
}

/** Makes an element a place to drop things that `takes` accepts. */
export function useDrop(takes: (d: Drag) => boolean, drop: (d: Drag, files: DataTransfer) => void) {
  const d = useDrag(), [over, setOver] = useState(false), can = !!d && takes(d)
  return {
    can, over: can && over,
    props: {
      onDragEnter: (e: DragEvent) => { if (can) { e.preventDefault(); setOver(true) } },
      onDragOver: (e: DragEvent) => { if (can) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = d.kind === "files" ? "copy" : "move"; setOver(true) } },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
      onDrop: (e: DragEvent) => { setOver(false); if (can) { e.preventDefault(); e.stopPropagation(); drop(d, e.dataTransfer); set(null) } },
    },
  }
}

/** Files from the computer. A miss must not make the browser open the file. */
export function watchFiles() {
  const has = (e: globalThis.DragEvent) => !!e.dataTransfer?.types.includes("Files")
  const enter = (e: globalThis.DragEvent) => { if (has(e)) { e.preventDefault(); if (cur?.kind !== "files") set({ kind: "files" }) } }
  const over = (e: globalThis.DragEvent) => { if (has(e) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer!.dropEffect = "none" } }
  const leave = (e: globalThis.DragEvent) => { if (has(e) && !e.relatedTarget) set(null) }
  const drop = (e: globalThis.DragEvent) => { if (has(e)) { e.preventDefault(); set(null) } }
  window.addEventListener("dragenter", enter); window.addEventListener("dragover", over); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop)
  return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop) }
}

type Item = { path: string; file: File }
async function walk(entry: FileSystemEntry, at: string, out: Item[]) {
  if (out.length >= 2000) throw new Error("That is more than 2,000 files. Pack them into one archive first")
  if (entry.isFile) return void out.push({ path: at + entry.name, file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)) })
  const r = (entry as FileSystemDirectoryEntry).createReader()
  for (;;) {     // a folder is read in parts
    const some = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no))
    if (!some.length) return
    for (const x of some) await walk(x, `${at}${entry.name}/`, out)
  }
}

async function send(sid: string, items: Item[]) {
  const bad: string[] = [], left = [...items]
  await Promise.all([0, 1, 2].map(async () => {
    for (let i = left.shift(); i; i = left.shift()) {
      const r = await fetch(`/api/files/${sid}?${new URLSearchParams({ path: i.path })}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: i.file }).catch(() => null)
      if (!r?.ok) bad.push(`${i.path}: ${(await r?.json().catch(() => null))?.detail ?? "the upload was cut off"}`)
    }
  }))
  if (bad.length) throw new Error(bad.slice(0, 3).join("; ") + (bad.length > 3 ? `, and ${bad.length - 3} more` : ""))
}

/** Puts files or whole folders in the sandbox's work folder. */
export function upload(s: Sandbox, from: DataTransfer | FileList) {
  // The browser empties the drop as soon as this function returns, so take everything out first.
  const files = from instanceof FileList
  const entries = files ? [] : [...from.items].filter((i) => i.kind === "file").map((i) => ({ entry: i.webkitGetAsEntry?.(), file: i.getAsFile() }))
  const plain = files ? [...from].map((file) => ({ path: file.name, file })) : []
  const n = entries.length + plain.length
  if (!n) return
  return act(`Upload ${n === 1 ? (plain[0]?.path ?? entries[0].entry?.name ?? entries[0].file?.name) : `${n} items`} to ${s.name}`, async () => {
    const out: Item[] = [...plain]
    for (const x of entries) { if (x.entry) await walk(x.entry, "", out); else if (x.file) out.push({ path: x.file.name, file: x.file }) }
    if (!out.length) throw new Error("The folder is empty")
    await send(s.id, out)
  })
}
