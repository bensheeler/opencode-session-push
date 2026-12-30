import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { setImmediate } from "node:timers/promises"
import type { Plugin } from "@opencode/plugin"
import { parseConfig } from "../src/config.ts"
import { createNotifications } from "../src/notifications.ts"
import type { Provider } from "../src/providers/provider.ts"

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] })
  const location = { directory: "/fixture" }
  const state = { enabled: true, archived: undefined as number | undefined, wait: Promise.resolve() }
  const ctx = {
    location,
    session: { async get({ sessionID: id }: { sessionID: string }) {
      await state.wait
      return { id, location, parentID: id === "leaf" ? "child" : id === "child" ? "root" : undefined,
        time: { archived: state.archived } }
    } },
    storage: {
      get: async () => state.enabled,
      set: async (_: string, value: boolean) => { state.enabled = value },
      remove: async () => { state.enabled = false },
    },
  } as unknown as Plugin.Context
  const sent: AbortSignal[] = []
  const provider: Provider = { ready: true, async send(_, signal) {
    sent.push(signal!)
    return { ok: true }
  } }
  const notifications = createNotifications(ctx, parseConfig({}), provider)
  t.after(notifications.dispose)
  return { ...notifications, ctx, state, provider, sent,
    async tick(ms: number) { await setImmediate(); t.mock.timers.tick(ms); await setImmediate() },
  }
}

for (const [kind, origin] of [["failed", "root"], ["question", "leaf"]] as const) {
  test(`enabling during unresolved ${kind} lookup cannot authorize old work; repeated enable preserves new work`, async t => {
    const h = fixture(t)
    h.state.enabled = false
    for (const id of ["old", "new"]) {
      let release!: () => void
      h.state.wait = new Promise(resolve => { release = resolve })
      h.schedule(kind, origin, id)
      h.state.wait = Promise.resolve()
      assert.equal(await h.sessions.control("root", "on"), "on")
      release()
      await h.tick(2000)
      assert.equal(h.sent.length, id === "old" ? 0 : 1)
    }
  })
}

test("events received during an unfinished enable write remain off", async t => {
  const h = fixture(t)
  h.state.enabled = false
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const set = h.ctx.storage.set
  t.mock.method(h.ctx.storage, "set", async (key: string, value: boolean) => {
    await wait
    await set(key, value)
  })
  const enabling = h.sessions.control("root", "on")
  await h.tick(0)
  h.schedule("failed", "root", "old")
  release()
  await enabling
  await h.tick(0)
  assert.equal(h.sent.length, 0)
})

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
  const warn = t.mock.method(console, "warn", () => {})
  const delivered = h.provider.send
  h.provider.send = async () => { throw Error("private") }
  h.schedule("failed", "root", "a")
  await h.tick(0)
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [["Session Push: notification delivery failed"]])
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
  await h.tick(0)
  assert.equal(warn.mock.callCount(), 1)
})

test("provider failures warn once per minute without exposing payloads or reporting cancellation", async (t) => {
  const h = fixture(t)
  const warn = t.mock.method(console, "warn", () => {})
  for (const reason of ["cancelled", "api", "network", "timeout"] as const) {
    h.provider.send = async () => ({ ok: false, reason })
    h.schedule("failed", "root", reason)
    await h.tick(0)
    if (reason === "cancelled") assert.equal(warn.mock.callCount(), 0)
  }
  assert.equal(warn.mock.callCount(), 1)
  await h.tick(60_000)
  h.schedule("failed", "root", "later")
  await h.tick(0)
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    ["Session Push: notification delivery failed"], ["Session Push: notification delivery failed"],
  ])
})

test("disable through a sibling workspace aborts a blocked child notification", async (t) => {
  const h = fixture(t)
  const sibling = createNotifications({
    ...h.ctx, location: { ...h.ctx.location, workspaceID: "other" },
  } as Plugin.Context, parseConfig({}), h.provider)
  t.after(sibling.dispose)
  h.provider.send = async (_, signal) => {
    h.sent.push(signal!)
    return new Promise(resolve => signal!.onabort = () => resolve({ ok: false, reason: "cancelled" }))
  }
  h.schedule("question", "child", "blocked")
  await h.tick(2000)
  assert.equal(h.sent[0]?.aborted, false)
  assert.equal(await sibling.sessions.control("root", "off"), "off")
  assert.equal(h.sent[0].aborted, true)
})

test("pending request stays deduplicated after recent history rolls over", async (t) => {
  const h = fixture(t)
  h.schedule("permission", "child", "first")
  await h.tick(0)
  h.state.enabled = false
  for (let batch = 0; batch < 11; batch++) {
    for (let i = 0; i < 100; i++) h.schedule("failed", "other", `${batch}:${i}`)
    await h.tick(0)
  }
  h.state.enabled = true
  h.schedule("permission", "child", "first")
  await h.tick(2000)
  assert.equal(h.sent.length, 1)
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
