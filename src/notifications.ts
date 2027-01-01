import type { Plugin } from "@opencode/plugin"
import type { Config } from "./config.ts"
import type { Provider } from "./providers/provider.ts"
import { createSessions } from "./sessions.ts"

type Kind = keyof Config["events"]
const bodies = {
  permission: "Permission required",
  question: "Question waiting",
  completed: "Turn completed",
  failed: "Turn failed",
}

type Job = {
  kind: Kind
  origin: string
  id: string
  ancestry: Set<string>
  cancelled: Set<string>
  controller: AbortController
  timer?: ReturnType<typeof setTimeout>
}

// The RPC that clears a shared preference can run in a different workspace.
// Only schedulers with pending work need to receive cancellation.
const listeners = new Set<(sessionID: string) => void>()

export function createNotifications(ctx: Plugin.Context, config: Config, provider: Provider) {
  const pending = new Set<Job>()
  const recent = new Set<string>()
  const sessions = createSessions(ctx, id => listeners.forEach(cancel => cancel(id)))
  let nextWarning = 0

  function warn(signal: AbortSignal) {
    const now = Date.now()
    if (signal.aborted || now < nextWarning) return
    nextWarning = now + 60_000
    console.warn("Session Push: notification delivery failed")
  }

  function finish(job: Job) {
    pending.delete(job)
    if (!pending.size) listeners.delete(cancel)
  }

  function stop(job: Job) {
    finish(job)
    clearTimeout(job.timer)
    job.controller.abort()
  }

  function cancel(sessionID: string) {
    for (const job of pending) {
      // A child lookup in progress may not have revealed its parent yet.
      job.cancelled.add(sessionID)
      if (job.ancestry.has(sessionID) || job.cancelled.size > 128) stop(job)
    }
  }

  function withdraw(origin: string, kind?: Kind, id?: string) {
    for (const job of pending) {
      if (job.origin === origin && (!kind || job.kind === kind) && (!id || job.id === id)) stop(job)
    }
  }

  async function resolve(job: Job) {
    let sessionID = job.origin
    const seen = new Set<string>()
    while (sessionID && !seen.has(sessionID) && seen.size < 32 && pending.has(job)) {
      if (job.cancelled.has(sessionID)) return
      seen.add(sessionID)
      job.ancestry.add(sessionID)
      const info = await ctx.session.get({ sessionID })
      if (info.id !== sessionID || info.time.archived !== undefined ||
          !info.location?.directory || info.location.directory !== ctx.location.directory) return
      if (info.parentID === undefined) {
        if (await sessions.enabled(sessionID)) return info
        return
      }
      if (job.kind === "completed" || job.kind === "failed") return
      sessionID = info.parentID
    }
  }

  function schedule(kind: Kind, origin: string, id: string) {
    const priority = config.events[kind]
    const key = JSON.stringify([kind, origin, id])
    if (!provider.ready || priority === "off" || recent.has(key) || pending.size >= 128) return
    for (const job of pending) {
      if (job.kind === kind && job.origin === origin && job.id === id) return
    }
    recent.add(key)
    if (recent.size > 1024) recent.delete(recent.values().next().value!)
    const job: Job = { kind, origin, id, ancestry: new Set([origin]), cancelled: new Set(),
      controller: new AbortController() }
    pending.add(job)
    listeners.add(cancel)
    const initial = resolve(job).then(info => {
      if (!info) stop(job)
      return info
    }, () => stop(job))
    const dispatch = async () => {
      const { signal } = job.controller
      try {
        const first = await initial
        if (!first || !pending.has(job)) return
        const root = kind === "failed" ? first : await resolve(job).catch(() => undefined)
        if (!root || root.id !== first.id || !pending.has(job)) return
        const title = config.includeSessionTitle && root.title ? `OpenCode · ${root.title}` : "OpenCode"
        const result = await provider.send({ title, message: bodies[kind], priority }, signal)
        if (!result.ok && result.reason !== "cancelled") warn(signal)
      } catch {
        warn(signal)
      } finally {
        finish(job)
      }
    }
    if (kind === "failed") void dispatch()
    else job.timer = setTimeout(dispatch, kind === "completed" ? 3000 : 2000)
  }

  return { sessions, schedule, cancel, withdraw, dispose() { pending.forEach(stop) } }
}
