import type { Plugin } from "@opencode/plugin"
import { parseConfig } from "./config.ts"
import { credentials } from "./credentials.ts"
import { createPushover } from "./providers/pushover.ts"
import { rpc, validCommand } from "./rpc.ts"
import { watch } from "./events.ts"
import { createNotifications } from "./notifications.ts"

export default {
  id: "opencode-session-push",
  async setup(ctx) {
    const provider = createPushover(credentials())
    const { ready } = provider
    const push = createNotifications(ctx, parseConfig(ctx.options), provider)
    const controller = new AbortController()
    const registration = await ctx.rpc.register(rpc, {
      async control(input) {
        if (!validCommand(input)) return { state: "error", ready }
        if (controller.signal.aborted && input.action !== "off") return { state: "unavailable", ready: false }
        try {
          const state = await push.sessions.control(input.sessionID, input.action)
          if (controller.signal.aborted && input.action !== "off") return { state: "unavailable", ready: false }
          return { state, ready }
        } catch {
          return { state: "error", ready }
        }
      },
    })
    function stop() {
      controller.abort()
      push.dispose()
    }
    function ended() {
      if (controller.signal.aborted) return
      stop()
      console.warn("Session Push: session subscription stopped")
    }
    const watching = watch(ctx, push, controller.signal).then(ended, ended)
    return async () => {
      stop()
      await Promise.all([watching, registration.dispose()])
    }
  },
} satisfies Plugin.Plugin
