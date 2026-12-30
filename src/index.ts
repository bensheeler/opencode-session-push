import type { Plugin } from "@opencode/plugin"
import { parseConfig } from "./config.ts"
import { createPushover } from "./providers/pushover.ts"
import { rpc, validCommand } from "./rpc.ts"
import { createSessions, type Sessions } from "./sessions.ts"

async function watch(ctx: Plugin.Context, sessions: Sessions, signal: AbortSignal) {
  for await (const event of ctx.event.subscribe({
    types: ["session.archived", "session.deleted"], signal,
  })) {
    if (signal.aborted) break
    // These events can lack a location and deleted sessions cannot be fetched.
    try {
      await sessions.disable(event.data.sessionID)
    } catch {
      console.warn("Session Push: could not clear notification preference")
    }
  }
}

export default {
  id: "opencode-session-push",
  async setup(ctx) {
    parseConfig(ctx.options)
    const { ready } = createPushover()
    const sessions = createSessions(ctx)
    const registration = await ctx.rpc.register(rpc, {
      async control(input) {
        if (!validCommand(input)) return { state: "error", ready }
        try {
          return { state: await sessions.control(input.sessionID, input.action), ready }
        } catch {
          return { state: "error", ready }
        }
      },
    })
    const controller = new AbortController()
    const watching = watch(ctx, sessions, controller.signal).catch(() => {
      if (!controller.signal.aborted) console.warn("Session Push: session subscription stopped")
    })
    return async () => {
      controller.abort()
      await Promise.all([watching, registration.dispose()])
    }
  },
} satisfies Plugin.Plugin
