import type { Plugin } from "@opencode/plugin/tui"
import { rpc } from "./rpc.ts"

export default {
  id: "opencode-session-push.tui",
  setup(ctx) {
    const warn = (message: string) => ctx.ui.toast.show({ message, variant: "warning" })
    const childHint = "Use /notify in the top-level session."
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "opencode-session-push.notify",
        title: "Enable session notifications",
        slash: { name: "notify", arguments: true },
        async run(input) {
          const route = ctx.ui.router.current()
          if (route.type !== "session") return warn("Open a session to use /notify.")
          const arg = input?.trim()
          if (arg && arg !== "off" && arg !== "status") return warn("Usage: /notify [off|status]")
          const { sessionID } = route
          try {
            const session = ctx.data.session.get(sessionID)
            if (session?.parentID !== undefined) return warn(childHint)
            const current = ctx.location
            const location = session?.location && session.location.directory !== current?.directory
              ? session.location : current ?? ctx.data.location.default()
            if (!location?.directory) return warn("Could not determine the session location.")
            const result = await ctx.client.rpc(rpc).control({ sessionID, action: arg || "on" }, { location })
            if (result && typeof result === "object" && "state" in result &&
                "ready" in result && typeof result.ready === "boolean") {
              if (result.state === "child") return warn(childHint)
              if (result.state === "unavailable") return warn("Session notifications unavailable. Try /reload.")
              if (result.state === "on" || result.state === "off") {
                const status = result.ready ? "Pushover ready." : "Pushover not configured on the server."
                return ctx.ui.toast.show({
                  message: `Session notifications ${result.state}. ${status}`,
                  variant: result.ready ? "info" : "warning",
                })
              }
            }
          } catch {
            // Never display server errors or request details.
          }
          warn("Could not run /notify for this session.")
        },
      }],
    }))
  },
} satisfies Plugin.Definition
