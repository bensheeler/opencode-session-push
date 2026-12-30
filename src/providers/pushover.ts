import type { Provider } from "./provider.ts"

// Share Pushover's two concurrent slots across project locations. Never queue stale alerts.
let inFlight = 0

export function createPushover(
  env: Record<string, string | undefined> = process.env,
  request: typeof fetch = fetch,
): Provider {
  const token = env.PUSHOVER_APP_TOKEN?.trim()
  const user = env.PUSHOVER_USER_KEY?.trim()
  return {
    ready: Boolean(token && user),
    async send({ title, message, priority }) {
      if (!token || !user) return { ok: false, reason: "unconfigured" }
      if (inFlight >= 2) return { ok: false, reason: "busy" }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      inFlight++
      try {
        const response = await request("https://api.pushover.net/1/messages.json", {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          body: new URLSearchParams({
            token,
            user,
            title: Array.from(title).slice(0, 250).join(""),
            message: Array.from(message).slice(0, 1024).join(""),
            priority: priority === "high" ? "1" : "0",
          }),
        })
        if (response.status !== 200) {
          await response.body?.cancel()
          return { ok: false, reason: "api" }
        }
        const data: unknown = await response.json()
        if (data && typeof data === "object" && "status" in data && data.status === 1) {
          return { ok: true }
        }
        return { ok: false, reason: "api" }
      } catch (error) {
        if (controller.signal.aborted) return { ok: false, reason: "timeout" }
        return { ok: false, reason: error instanceof SyntaxError ? "api" : "network" }
      } finally {
        clearTimeout(timer)
        inFlight--
      }
    },
  }
}
