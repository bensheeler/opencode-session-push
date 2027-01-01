import type { Plugin } from "@opencode/plugin"
import type { Action } from "./rpc.ts"

// Storage is shared by location instances. Order even the session lookups so a
// delayed enable can't overtake a later disable, archive or delete.
const pending = new Map<string, Promise<void>>()
// If both cleanup writes fail, never trust the stale value in this process.
const invalidated = new Set<string>()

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
  // Public session locations omit workspaceID. Bind the preference to the
  // enabling RPC's workspace, with a distinct marker for no workspace.
  const owner = ctx.location?.workspaceID ?? true
  const read = async (id: string) => !invalidated.has(id) && await ctx.storage.get(key(id)) === owner
  async function clear(id: string) {
    cancel?.(id)
    try {
      await ctx.storage.remove(key(id))
    } catch {
      invalidated.add(id)
      await ctx.storage.set(key(id), false)
    }
    invalidated.delete(id)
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
        if (action === "off") await clear(sessionID)
        else if (!await read(sessionID)) {
          await ctx.storage.set(key(sessionID), owner)
          invalidated.delete(sessionID)
          // Drop work received before this transition, including jobs whose
          // ancestor or preference lookup is still in progress.
          cancel?.(sessionID)
        }
        return action
      })
    },
  }
}

export type Sessions = ReturnType<typeof createSessions>
