import type { Plugin } from "@opencode/plugin"
import type { Action } from "./rpc.ts"

// Storage is shared by location instances. Order even the session lookups so a
// delayed enable can't overtake a later disable, archive or delete.
const pending = new Map<string, Promise<void>>()

async function ordered<T>(id: string, run: () => Promise<T>): Promise<T> {
  const result = (pending.get(id) ?? Promise.resolve()).then(run)
  const tail = result.then(() => {}, () => {})
  pending.set(id, tail)
  try {
    return await result
  } finally {
    if (pending.get(id) === tail) pending.delete(id)
  }
}

export function createSessions(ctx: Plugin.Context, cancel?: (id: string) => void) {
  const key = (id: string) => `enabled:${id}`
  const read = async (id: string) => await ctx.storage.get(key(id)) === true
  function clear(id: string) {
    cancel?.(id)
    return ctx.storage.remove(key(id))
  }
  return {
    enabled: (id: string) => ordered(id, () => read(id)),
    disable: (id: string) => ordered(id, () => clear(id)),
    control(sessionID: string, action: Action): Promise<"on" | "off" | "child" | "error"> {
      return ordered(sessionID, async () => {
        const session = await ctx.session.get({ sessionID })
        if (session.id !== sessionID) return "error"
        if (session.parentID !== undefined) return "child"
        if (!session.location?.directory ||
            session.location.directory !== ctx.location.directory || session.time.archived !== undefined) {
          return "error"
        }
        if (action === "status") return await read(sessionID) ? "on" : "off"
        if (action === "on") await ctx.storage.set(key(sessionID), true)
        else await clear(sessionID)
        return action
      })
    },
  }
}

export type Sessions = ReturnType<typeof createSessions>
