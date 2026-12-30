import type { Plugin } from "@opencode/plugin"
import { parseConfig } from "./config.ts"
import { createPushover } from "./providers/pushover.ts"
import { rpc, validCommand } from "./rpc.ts"
import { watch } from "./events.ts"
import { createNotifications } from "./notifications.ts"

export default {
  id: "opencode-session-push",
  async setup(ctx) {
    const provider = createPushover()
    const { ready } = provider
    const push = createNotifications(ctx, parseConfig(ctx.options), provider)
    const registration = await ctx.rpc.register(rpc, {
      async control(input) {
        if (!validCommand(input)) return { state: "error", ready }
        try {
          return { state: await push.sessions.control(input.sessionID, input.action), ready }
        } catch {
          return { state: "error", ready }
        }
      },
    })
    const controller = new AbortController()
    const watching = watch(ctx, push, controller.signal).catch(() => {
      if (!controller.signal.aborted) console.warn("Session Push: session subscription stopped")
    })
    return async () => {
      controller.abort()
      push.dispose()
      await Promise.all([watching, registration.dispose()])
    }
  },
} satisfies Plugin.Plugin
