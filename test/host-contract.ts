// Compile-only probes against the installed V2 SDK. Never connect to a service.
import type { Plugin as Server } from "@opencode/plugin"
import type { Plugin as Tui } from "@opencode/plugin/tui"
import { Rpc } from "@opencode/plugin/rpc"

const probe = Rpc.define({
  id: "contract-probe",
  methods: {
    enabled: { input: { type: "string" }, output: { type: "boolean" } },
  },
  events: {},
})

async function server(ctx: Server.Context, signal: AbortSignal) {
  const registration = await ctx.rpc.register(probe, {
    enabled: async (key) => typeof key === "string" && await ctx.storage.get(key) === true,
  })
  await ctx.storage.set("fixture", true)
  await ctx.storage.remove("fixture")
  await registration.dispose()

  for await (const event of ctx.event.subscribe({
    signal,
    types: [
      "permission.asked", "permission.replied", "form.created", "form.replied", "form.cancelled",
      "session.execution.started", "session.execution.succeeded", "session.execution.failed",
      "session.execution.interrupted", "session.archived", "session.deleted",
    ],
  })) {
    if (event.location?.directory !== ctx.location.directory ||
        event.location.workspaceID !== ctx.location.workspaceID) continue
    const sessionID = event.type === "form.created" ? event.data.form.sessionID : event.data.sessionID
    const { parentID, title, time } = await ctx.session.get({ sessionID })
    if (event.type === "permission.replied") event.data.requestID satisfies string
    if (event.type === "permission.asked") event.data.id satisfies string
    if (event.type === "form.created") event.data.form.id satisfies string
    if (event.type === "form.cancelled" || event.type === "form.replied") event.data.id satisfies string
    if (!parentID && time.archived === undefined) title satisfies string | undefined
  }
}

function tui(ctx: Tui.Context) {
  ctx.keymap.layer(() => ({
    mode: "global",
    commands: [{
      id: "probe.enabled",
      title: "Probe",
      slash: { name: "probe", arguments: true },
      run: async (input) => {
        input satisfies string | undefined
        const route = ctx.ui.router.current()
        if (route.type !== "session") return
        const result = await ctx.client.rpc(probe).enabled(route.sessionID, {
          location: ctx.location ?? ctx.data.location.default(),
        })
        ctx.ui.toast.show({ message: result === true ? "on" : "off" })
      },
    }],
  }))
}
