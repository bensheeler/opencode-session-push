import "./home.ts"
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { setImmediate } from "node:timers/promises"
import server from "../src/index.ts"

const location = { directory: "/fixture" }
const root = "ses_root"
const child = "ses_child"
const leaf = "ses_leaf"
const question = { form: { id: "form_a", sessionID: leaf, title: "private",
  metadata: { kind: "question" }, fields: [{ label: "private" }] } }
const ask = { sessionID: child, id: "per_a", permission: "bash", metadata: { command: "private" } }

async function host(t: TestContext, options = {}, workspaceID?: string, values = new Map()) {
  if (!workspaceID) t.mock.timers.enable({ apis: ["setTimeout"] })
  process.env.PUSHOVER_APP_TOKEN = process.env.PUSHOVER_USER_KEY = "fixture"
  const sent: Record<string, string>[] = []
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const { token, user, ...payload } = Object.fromEntries(init.body as URLSearchParams)
    sent.push(payload)
    return Response.json({ status: 1 })
  })
  const session = {
    async get({ sessionID: id }: { sessionID: string }) {
      return { id, location, time: {}, title: id === root ? "Root" : "private",
        parentID: id === leaf ? child : id === child ? root : undefined }
    },
  }
  let control!: (input: unknown) => Promise<unknown>
  let emit!: (event: unknown) => void
  const close = await server.setup({
    options, session, location: { ...location, workspaceID },
    storage: {
      get: async (k: string) => values.get(k),
      set: async (k: string, v: unknown) => values.set(k, v),
      remove: async (k: string) => values.delete(k),
    },
    rpc: { async register(_: unknown, handlers: { control: typeof control }) {
      control = handlers.control
      return { async dispose() {} }
    } },
    event: { async *subscribe({ types, signal }: { types: string[], signal: AbortSignal }) {
      signal.onabort = () => emit(null)
      while (!signal.aborted) {
        const event = await new Promise<{ type: string }>((resolve) => {
          emit = value => resolve(value as { type: string })
        })
        if (event?.type === "end") return
        if (event?.type === "reject") throw Error("private")
        if (event && types.includes(event.type)) yield event
      }
    } },
  } as unknown as Parameters<typeof server.setup>[0])
  t.after(close)
  let seq = 0
  async function event(type: string, data: object = { sessionID: root }, at?: object, n = ++seq) {
    emit({ type, data, location: at, id: `evt_${n}`, created: n,
      durable: type.startsWith("session.") ? { seq: n, version: 1, aggregateID: root } : undefined })
    await setImmediate()
  }
  return { event, sent, session, values, close,
    turn: (name: string, sessionID = root) => event(`session.execution.${name}`, { sessionID, error: "private" }),
    step: () => event("session.step.started", { sessionID: root, assistantMessageID: "msg_a" }, location),
    command: (action: string) => control({ sessionID: root, action }),
    async tick(ms: number) { t.mock.timers.tick(ms); await setImmediate() },
  }
}

test("a late workspace cannot inherit the departed owner's opt-in or disclose its title", async t => {
  const owner = await host(t, { includeSessionTitle: false })
  await owner.command("on")
  await owner.step()
  const late = await host(t, {}, "late", owner.values)
  await owner.close()
  await late.turn("failed")
  await late.event("form.created", question)
  await late.event("permission.asked", ask)
  await late.tick(2000)
  assert.deepEqual(late.sent, [])
})

for (const end of ["end", "reject"]) {
  test(`unexpected subscription ${end} retires pending work and leaves manual off available`, async t => {
    const warn = t.mock.method(console, "warn", () => {})
    const h = await host(t)
    await h.command("on")
    await h.event("form.created", question)
    await h.tick(1999)
    await h.event(end)
    await h.tick(1)
    assert.deepEqual(h.sent, [])
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [["Session Push: session subscription stopped"]])
    for (const action of ["status", "on"]) {
      assert.deepEqual(await h.command(action), { state: "unavailable", ready: false })
    }
    assert.deepEqual(await h.command("off"), { state: "off", ready: true })
    assert.equal(h.values.size, 0)
  })
}

test("restoration invalidates the previous preference even if the archive was missed", async t => {
  const h = await host(t)
  await h.command("on")
  await h.event("session.unarchived")
  await h.turn("failed")
  assert.deepEqual(h.sent, [])
  assert.deepEqual(await h.command("status"), { state: "off", ready: true })
  await h.command("on")
  await h.turn("started")
  await h.turn("failed")
  assert.equal(h.sent.length, 1)
})

test("nested requests use only root title and generic bodies, once at 2000 ms", async (t) => {
  const h = await host(t)
  await h.command("on")
  await h.event("permission.asked", ask, location)
  await h.event("permission.asked", ask, location)
  await h.event("form.created", question, location)
  await h.event("form.created", { form: { ...question.form, id: "other", metadata: {} } })
  await h.tick(1999)
  assert.deepEqual(h.sent, [])
  await h.tick(1)
  await h.event("form.created", question)
  await h.tick(2000)
  assert.deepEqual(h.sent, [
    { title: "OpenCode · Root", message: "Permission required", priority: "1" },
    { title: "OpenCode · Root", message: "Question waiting", priority: "0" },
  ])
})

test("same-directory workspaces: silence ambiguous failures and honor inbox ownership before first step", async (t) => {
  const other = await host(t)
  const owner = await host(t, { includeSessionTitle: false }, "workspace")
  for (const h of [other, owner]) {
    await h.command("on")
    await h.turn("failed")
    await h.turn("started")
    await h.event("session.inbox.delivered", { sessionID: root, inboxID: "in_a" },
      { ...location, workspaceID: "workspace" })
    await h.turn("failed")
  }
  assert.deepEqual(other.sent, [])
  assert.deepEqual(owner.sent, [{ title: "OpenCode", message: "Turn failed", priority: "1" }])
})

test("locationless requests respect foreign inbox and step ownership even with one subscription", async (t) => {
  const h = await host(t)
  await h.command("on")
  const foreign = { ...location, workspaceID: "other" }
  await h.event("session.inbox.delivered", { sessionID: child, inboxID: "in_a" }, foreign)
  await h.event("permission.asked", ask)
  await h.event("session.step.started", { sessionID: leaf, assistantMessageID: "msg_a" }, foreign)
  await h.event("form.created", question)
  await h.step()
  await h.event("permission.asked", { ...ask, sessionID: root, id: "local" })
  await h.tick(2000)
  assert.deepEqual(h.sent.map(x => x.message), ["Permission required"])
})

test("terminal outcomes retire only permissions from the originating session", async (t) => {
  const h = await host(t)
  await h.command("on")
  await h.event("permission.asked", ask)
  await h.event("permission.asked", { ...ask, sessionID: root, id: "failed" })
  await h.turn("failed")
  await h.tick(2000)
  assert.deepEqual(h.sent.map(x => x.message), ["Turn failed", "Permission required"])
  await h.turn("started", child)
  await h.event("permission.asked", { ...ask, id: "succeeded" })
  await h.turn("succeeded", child)
  await h.tick(2000)
  assert.equal(h.sent.length, 2)
})

test("locationless outcomes: mid-turn enable, replay, missing start and failures before steps", async (t) => {
  const h = await host(t, { includeSessionTitle: false, events: { completed: "high", failed: "normal" } })
  await h.turn("started")
  await h.step()
  await h.command("on")
  await h.turn("succeeded")
  await h.tick(2999)
  assert.deepEqual(h.sent, [])
  await h.tick(1)
  assert.deepEqual(h.sent, [{ title: "OpenCode", message: "Turn completed", priority: "1" }])
  await h.turn("started")
  await h.event("session.execution.succeeded", { sessionID: root }, undefined, 3)
  await h.turn("failed")
  await h.turn("failed")
  assert.deepEqual(h.sent[1], { title: "OpenCode", message: "Turn failed", priority: "0" })
  await h.tick(3000)
  assert.equal(h.sent.length, 2)
})

test("unknown start can complete; child outcomes, empty executions, retries and interruptions stay silent", async (t) => {
  const h = await host(t)
  await h.command("on")
  await h.turn("succeeded")
  await h.tick(3000)
  await h.turn("started")
  await h.turn("succeeded")
  await h.tick(3000)
  await h.turn("started")
  await h.step()
  await h.event("session.step.failed")
  await h.event("session.tool.failed")
  await h.event("session.execution.retrying")
  await h.turn("interrupted")
  await h.turn("failed", leaf)
  await h.turn("succeeded", child)
  await h.tick(3000)
  assert.deepEqual(h.sent, [{ title: "OpenCode · Root", message: "Turn completed", priority: "0" }])
})

test("skip parent success while child runs, and supersede completion on next start", async (t) => {
  const h = await host(t)
  await h.command("on")
  await h.turn("started", child)
  await h.turn("succeeded")
  await h.tick(3000)
  await h.turn("succeeded", child)
  await h.turn("started")
  await h.step()
  await h.turn("succeeded")
  await h.tick(2999)
  await h.turn("started")
  await h.tick(1)
  await h.step()
  await h.turn("succeeded")
  await h.tick(3000)
  assert.deepEqual(h.sent.map(x => x.message), ["Turn completed"])
})

test("reply, cancellation, interruption, archive, deletion and disable retire requests", async (t) => {
  const h = await host(t)
  await h.command("on")
  await h.event("permission.asked", ask)
  await h.event("permission.replied", { sessionID: child, requestID: ask.id })
  await h.event("permission.asked", { ...ask, id: "per_b" })
  await h.turn("interrupted", child)
  for (const type of ["form.replied", "form.cancelled", "session.archived", "session.deleted", "off"]) {
    await h.event("form.created", { form: { ...question.form, id: type } })
    if (type === "off") await h.command("off")
    else await h.event(type, type.startsWith("form.") ? { sessionID: leaf, id: type } : { sessionID: root })
    await h.command("on")
  }
  await h.event("permission.asked", { ...ask, id: "per_c" })
  await h.tick(2000)
  assert.deepEqual(h.sent.map(x => x.message), ["Permission required"])
})

test("foreign location, workspace, cyclic ancestry, disabled event and failed lookup do not leak titles", async (t) => {
  const h = await host(t, { events: { failed: "off" } })
  await h.command("on")
  await h.turn("failed")
  await h.event("permission.asked", ask, { directory: "/other" })
  await h.event("form.created", question, { ...location, workspaceID: "other" })
  const get = h.session.get
  h.session.get = async input => ({ ...await get(input), location: { directory: "/other" } })
  await h.turn("started")
  await h.step()
  await h.turn("succeeded")
  await h.tick(3000)
  h.session.get = async input => ({ ...await get(input), parentID: leaf })
  await h.event("form.created", { form: { ...question.form, id: "cycle" } })
  h.session.get = async () => { throw Error("private") }
  await h.event("permission.asked", { ...ask, id: "bad" })
  h.session.get = get
  await h.event("permission.asked", { ...ask, id: "ok" })
  await h.tick(3000)
  assert.deepEqual(h.sent.map(x => x.message), ["Permission required"])
})
