import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { setImmediate } from "node:timers/promises"
import type { Plugin } from "@opencode/plugin"
import { parseConfig } from "../src/config.ts"
import { createNotifications } from "../src/notifications.ts"
import type { Provider } from "../src/providers/provider.ts"

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const location = { directory: "/fixture" }
  const state = { enabled: true, archived: undefined as number | undefined, wait: Promise.resolve() }
  const ctx = {
    location,
    session: { async get({ sessionID: id }: { sessionID: string }) {
      await state.wait
      return { id, location, parentID: id === "child" ? "root" : undefined, time: { archived: state.archived } }
    } },
    storage: { get: async () => state.enabled },
  } as unknown as Plugin.Context
  const sent: AbortSignal[] = []
  const provider: Provider = { ready: true, async send(_, signal) {
    sent.push(signal!)
    return { ok: true }
  } }
  const notifications = createNotifications(ctx, parseConfig({}), provider)
  return { ...notifications, state, provider, sent,
    async tick(ms: number) { await setImmediate(); t.mock.timers.tick(ms); await setImmediate() },
  }
}

test("requires opt-in both at event time and dispatch, including fresh archive check", async (t) => {
  const h = fixture(t)
  h.state.enabled = false
  h.schedule("permission", "child", "a")
  await h.tick(1)
  h.state.enabled = true
  await h.tick(2000)
  h.schedule("question", "child", "b")
  await h.tick(1999)
  h.state.enabled = false
  await h.tick(1)
  h.state.enabled = true
  h.schedule("completed", "root", "c")
  await h.tick(2999)
  h.state.archived = 1
  await h.tick(1)
  h.state.archived = undefined
  h.schedule("failed", "root", "d")
  await h.tick(0)
  assert.equal(h.sent.length, 1)
})

test("cancel unresolved ancestor, cancel during final lookup, dispose during lookup", async (t) => {
  const h = fixture(t)
  let resolve!: () => void
  const pause = () => { h.state.wait = new Promise<void>(r => { resolve = r }) }
  pause()
  h.schedule("permission", "child", "a")
  h.cancel("root")
  resolve()
  await h.tick(2000)
  h.schedule("question", "child", "b")
  await h.tick(1999)
  pause()
  await h.tick(1)
  h.cancel("child")
  resolve()
  await h.tick(0)
  h.schedule("failed", "root", "c")
  await h.tick(0)
  pause()
  h.schedule("failed", "root", "d")
  h.dispose()
  resolve()
  await h.tick(3000)
  assert.equal(h.sent.length, 1)
})

test("abort delivery waiting for a slot and continue after delivery exception", async (t) => {
  const h = fixture(t)
  const delivered = h.provider.send
  h.provider.send = async () => { throw Error("private") }
  h.schedule("failed", "root", "a")
  await h.tick(0)
  h.provider.send = async (input, signal) => {
    await delivered(input, signal)
    return new Promise(resolve => signal!.onabort = () => resolve({ ok: false, reason: "cancelled" }))
  }
  h.schedule("permission", "child", "b")
  await h.tick(2000)
  assert.equal(h.sent[0]?.aborted, false)
  h.cancel("root")
  assert.equal(h.sent[0].aborted, true)
  h.schedule("failed", "root", "c")
  await h.tick(0)
  h.dispose()
  assert.equal(h.sent[1].aborted, true)
})

test("unsubscribed sessions release capacity before the delay elapses", async (t) => {
  const h = fixture(t)
  h.state.enabled = false
  for (let i = 0; i < 150; i++) h.schedule("completed", `other${i}`, String(i))
  await h.tick(1)
  h.state.enabled = true
  h.schedule("failed", "root", "a")
  await h.tick(0)
  assert.equal(h.sent.length, 1)
})
