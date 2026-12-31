import { createContext, useContext } from "react"

export type User = {
  id: number; name: string; role: "admin" | "user"; disabled: boolean; must_change: boolean; shared_model: boolean; created_at: number; seen_at: number | null
  max_sandboxes: number; max_mem_gb: number; max_disk_gb: number; sandboxes: number; mem_gb: number; disk_gb: number; keys: string[]
  seen_by?: string     // the admin who looks at the panel as this user
}
export const Me = createContext<User>(null!)
/** Whoever is signed in. The server checks every request again, so this only decides what is worth showing. */
export const useMe = () => useContext(Me)
export const useAdmin = () => useContext(Me)?.role === "admin"
