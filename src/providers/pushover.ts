import type { Provider } from "./provider.ts"

// Share two slots across project locations, handing each directly to the oldest waiter.
let inFlight = 0
const waiting: Array<() => void> = []
const deadlineMs = 5000

function waitForSlot(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    function admit() {
      signal.removeEventListener("abort", cancel)
      resolve(true)
    }
    function cancel() {
      waiting.splice(waiting.indexOf(admit), 1)
      resolve(false)
    }
    waiting.push(admit)
    signal.addEventListener("abort", cancel, { once: true })
  })
}

export function createPushover(
  env: Record<string, string | undefined> = process.env,
  request: typeof fetch = fetch,
): Provider {
  const token = env.PUSHOVER_APP_TOKEN?.trim()
  const user = env.PUSHOVER_USER_KEY?.trim()
  return {
    ready: Boolean(token && user),
    async send({ title, message, priority }, caller) {
      if (!token || !user) return { ok: false, reason: "unconfigured" }
      if (caller?.aborted) return { ok: false, reason: "cancelled" }
      if (waiting.length >= 32) return { ok: false, reason: "busy" }

      const deadline = Date.now() + deadlineMs
      const controller = new AbortController()
      const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal
      const timer = setTimeout(() => controller.abort(), deadlineMs)
      let acquired = false
      try {
        if (inFlight < 2) {
          inFlight++
          acquired = true
        } else {
          acquired = await waitForSlot(signal)
          // Cancellation or expiry can race with the handoff before this continuation.
          if (caller?.aborted) return { ok: false, reason: "cancelled" }
          if (!acquired || signal.aborted || Date.now() >= deadline) return { ok: false, reason: "timeout" }
        }
        const response = await request("https://api.pushover.net/1/messages.json", {
          method: "POST",
          redirect: "error",
          signal,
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
        if (caller?.aborted) return { ok: false, reason: "cancelled" }
        if (controller.signal.aborted) return { ok: false, reason: "timeout" }
        return { ok: false, reason: error instanceof SyntaxError ? "api" : "network" }
      } finally {
        clearTimeout(timer)
        if (acquired) {
          const next = waiting.shift()
          if (next) next()
          else inFlight--
        }
      }
    },
  }
}
