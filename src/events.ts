import type { Plugin } from "@opencode/plugin"
import type { createNotifications } from "./notifications.ts"

type Turn = {
  seq?: number
  phase: "started" | "model" | "ended"
  local?: boolean
  parent?: string
}

// Session.get exposes only the directory. If multiple subscriptions could
// own an event, require a workspace hint from the stream before sending.
const locations = new Map<AbortSignal, Plugin.Context["location"]>()

export async function watch(ctx: Plugin.Context, push: ReturnType<typeof createNotifications>, signal: AbortSignal) {
  locations.set(signal, ctx.location)
  signal.addEventListener("abort", () => locations.delete(signal), { once: true })
  const turns = new Map<string, Turn>()
  const owns = (at: { directory: string, workspaceID?: string }) =>
    at.directory === ctx.location.directory && at.workspaceID === ctx.location.workspaceID

  function uniqueOwner(local?: boolean) {
    if (local === false) return false
    for (const [other, at] of locations) {
      if (other !== signal && at.directory === ctx.location.directory && (!local || owns(at))) return false
    }
    return true
  }

  function track(id: string, turn: Turn) {
    turns.delete(id)
    turns.set(id, turn)
    if (turns.size > 1024) turns.delete(turns.keys().next().value!)
  }

  async function identifyChild(sessionID: string, turn: Turn) {
    try {
      const info = await ctx.session.get({ sessionID })
      if (info.id === sessionID && info.parentID && turns.get(sessionID) === turn) {
        turn.parent = info.parentID
        push.withdraw(info.parentID, "completed")
      }
    } catch {
      // Child tracking is best effort. Dispatch independently verifies ancestry.
    }
  }

  for await (const event of ctx.event.subscribe({
    signal,
    types: [
      "session.archived", "session.unarchived", "session.deleted", "permission.asked", "permission.replied",
      "form.created", "form.replied", "form.cancelled", "session.execution.started",
      "session.inbox.delivered", "session.step.started", "session.execution.succeeded", "session.execution.failed",
      "session.execution.interrupted",
    ],
  })) {
    if (signal.aborted) break
    const local = event.location && owns(event.location)
    switch (event.type) {
      case "session.archived":
      case "session.unarchived":
      case "session.deleted": {
        const { sessionID } = event.data
        turns.delete(sessionID)
        push.cancel(sessionID)
        void push.sessions.disable(sessionID).catch(() => {
          console.warn("Session Push: could not clear notification preference")
        })
        continue
      }
      case "permission.asked": {
        const { sessionID, id } = event.data
        if (uniqueOwner(local ?? turns.get(sessionID)?.local)) push.schedule("permission", sessionID, id)
        continue
      }
      case "form.created": {
        const { form } = event.data
        if (form.metadata?.kind === "question" && uniqueOwner(local ?? turns.get(form.sessionID)?.local)) {
          push.schedule("question", form.sessionID, form.id)
        }
        continue
      }
      case "permission.replied":
        push.withdraw(event.data.sessionID, "permission", event.data.requestID)
        continue
      case "form.cancelled":
      case "form.replied":
        push.withdraw(event.data.sessionID, "question", event.data.id)
        continue
    }

    // Execution events often lack location. Retain the step's workspace and
    // let the scheduler verify the session directory on every delivery.
    const { sessionID } = event.data
    const seq = event.durable?.seq
    const previous = turns.get(sessionID)
    if (seq !== undefined && previous?.seq !== undefined && seq <= previous.seq) continue
    if (event.type === "session.execution.started" || event.type === "session.step.started" ||
        event.type === "session.inbox.delivered") {
      push.withdraw(sessionID, "completed")
      const continuing = event.type !== "session.execution.started" && previous && previous.phase !== "ended"
      const turn: Turn = continuing ? previous : { phase: "started" }
      if (event.type === "session.step.started") turn.phase = "model"
      turn.seq = seq
      turn.local = local ?? turn.local
      track(sessionID, turn)
      if (turn !== previous) void identifyChild(sessionID, turn)
      continue
    }
    track(sessionID, { phase: "ended", seq })
    if (event.type === "session.execution.interrupted") {
      push.withdraw(sessionID)
      continue
    }
    push.withdraw(sessionID, "permission")
    if (previous?.phase === "ended" || previous?.local === false || !uniqueOwner(local ?? previous?.local)) continue
    const id = event.id ?? String(seq)
    if (event.type === "session.execution.failed") {
      push.schedule("failed", sessionID, id)
    } else if (previous?.phase !== "started" && !Array.from(turns.values()).some(t => t.parent === sessionID)) {
      push.schedule("completed", sessionID, id)
    }
  }
}
