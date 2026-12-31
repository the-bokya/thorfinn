import { useEffect, useRef, useState } from "react"
import { Terminal as X } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"

export function Terminal({ id }: { id: string }) {
  const el = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(0)
  const [came, setCame] = useState(false)
  useEffect(() => {
    const t = new X({ fontSize: 13, fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || "monospace", cursorBlink: true, theme: { background: "#ffffff", foreground: "#171717", cursor: "#171717", cursorAccent: "#ffffff", selectionBackground: "#d4d4d4", green: "#166534", brightGreen: "#166534", yellow: "#854d0e", brightYellow: "#854d0e", blue: "#1e40af", brightBlue: "#1e40af", cyan: "#155e75", brightCyan: "#155e75", white: "#525252", brightWhite: "#171717" }, scrollback: 5000 })
    const fit = new FitAddon()
    t.loadAddon(fit); t.open(el.current!); fit.fit()
    const ws = new WebSocket(`ws://${location.host}/api/terminal/${id}?cols=${t.cols}&rows=${t.rows}`)
    ws.binaryType = "arraybuffer"
    ws.onmessage = (e) => { setCame(true); t.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data)) }
    ws.onclose = () => t.write("\r\n\x1b[2mDisconnected. Press Enter to connect again.\x1b[0m\r\n")
    const send = (o: object) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)) }
    t.onData((d) => ws.readyState > 1 ? d === "\r" && setN((x) => x + 1) : send({ d }))
    t.onResize((s) => send({ r: [s.cols, s.rows] }))
    const ro = new ResizeObserver(() => { if (el.current?.offsetParent) fit.fit() })     // not while its tab is hidden
    ro.observe(el.current!)
    t.focus()
    return () => { ro.disconnect(); ws.onclose = null; ws.close(); t.dispose() }
  }, [id, n])
  return <div className="relative min-h-72 flex-1"><div ref={el} className="absolute inset-0 overflow-hidden rounded-lg border bg-white p-2" />{!came && <div role="status" className="appear-late pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted-foreground">Connecting…</div>}</div>
}
