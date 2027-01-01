import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { home } from "./home.ts"
import { pathToFileURL } from "node:url"
import { on, EventEmitter } from "node:events"
import { test } from "node:test"
import { setImmediate } from "node:timers/promises"
import type Server from "../src/index.ts"
import type Tui from "../src/tui.ts"
import type { Action } from "../src/rpc.ts"
import { pack } from "./pack.ts"

test("host smoke requires explicit opt-in", () => {
  const result = spawnSync(process.execPath, ["scripts/smoke.ts"], { encoding: "utf8" })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /--isolated/)
})

type Command = { slash: { name: string }, run(input?: string): Promise<void> }
type Control = (input: { sessionID: string, action: Action }) => Promise<unknown>
const a = { directory: "/alpha" }
const b = { directory: "/beta" }
const sessions = new Map([
  ["ses_a", { location: a, title: "Alpha" }],
  ["ses_b", { location: b, title: "Hidden" }],
  ["ses_child", { location: b, parentID: "ses_b" }],
  ["ses_leaf", { location: b, parentID: "ses_child" }],
])

test("packed /notify routes overlapping locations through shared storage to HTTP", async t => {
  using fixture = pack()
  const consumer = pathToFileURL(`${fixture.path}/consumer.mjs`)
  writeFileSync(consumer, `
    export { default as server } from "opencode-session-push"
    export { default as tui } from "opencode-session-push/tui"
  `)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const posts: unknown[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const attempt: unknown[] = [url]
    posts.push(attempt)
    attempt.push(init.method, Object.fromEntries(init.body as URLSearchParams))
    return Response.json({ status: 1 })
  })
  const { server, tui }: { server: typeof Server, tui: typeof Tui } = await import(consumer.href)
  const values = new Map<string, unknown>()
  const controls = new Map<string, Control>()
  const bus = new EventEmitter()
  async function start(location: typeof a) {
    const close = await server.setup({
      location, options: { includeSessionTitle: location === a },
      storage: {
        get: async (key: string) => values.get(key),
        set: async (key: string, value: unknown) => values.set(key, value),
        remove: async (key: string) => values.delete(key),
      },
      session: { get: async ({ sessionID: id }: { sessionID: string }) =>
        ({ id, time: {}, ...sessions.get(id) }) },
      rpc: { async register({ id }: { id: string }, { control }: { control: Control }) {
        const key = location.directory + id
        controls.set(key, control)
        return { async dispose() { controls.delete(key) } }
      } },
      event: { async *subscribe({ types, signal }: { types: string[], signal: AbortSignal }) {
        for await (const [event] of on(bus, "event", { signal, close: ["stop"] })) {
          if (types.includes(event.type)) yield event
        }
      } },
    } as unknown as Parameters<typeof server.setup>[0])
    return { [Symbol.asyncDispose]: close }
  }

  let command!: Command
  let sessionID = "ses_a"
  let toast = ""
  tui.setup({
    keymap: { layer(factory: () => { commands: Command[] }) {
      command = factory().commands.find(c => c.slash.name === "notify")!
    } },
    ui: {
      router: { current: () => ({ type: "session", sessionID }) },
      toast: { show: ({ message }: { message: string }) => { toast = message } },
    },
    data: { session: { get: (id: string) => sessions.get(id) } },
    client: { rpc: ({ id }: { id: string }) => ({
      control: (input: Parameters<Control>[0], { location }: { location: typeof a }) =>
        controls.get(location.directory + id)!(input),
    }) },
  } as unknown as Parameters<typeof tui.setup>[0])
  async function notify(id: string, input?: string) {
    sessionID = id
    toast = ""
    await command.run(input)
    return toast
  }
  let seq = 0
  async function emit(type: string, data: object) {
    bus.emit("event", { type, data, id: `evt_${++seq}`, created: seq })
    await setImmediate()
  }
  async function tick(ms: number) {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  const alpha = { sessionID: "ses_a" }
  const leaf = { sessionID: "ses_leaf" }
  const ask = { ...leaf, id: "per_1", metadata: { command: "private" } }
  {
    await using unconfigured = await start(a)
    assert.match(await notify("ses_a"), /on.*not configured/)
    await emit("session.execution.failed", alpha)
    await tick(5000)
    assert.deepEqual(posts, [])
  }
  const dir = `${home}/.config/opencode-session-push`
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(`${dir}/credentials.json`, JSON.stringify({
    PUSHOVER_APP_TOKEN: "fixture-app", PUSHOVER_USER_KEY: "fixture-user",
  }), { mode: 0o600 })
  process.env.PUSHOVER_APP_TOKEN = "partial"
  await using first = await start(a)
  process.env.PUSHOVER_USER_KEY = "environment-user"
  await using second = await start(b)
  assert.match(await notify("ses_a", "status"), /on.*ready/)
  assert.match(await notify("ses_b", "status"), /off.*ready/)
  await emit("permission.asked", { ...ask, id: "per_disabled" })
  await tick(2000)
  assert.deepEqual(posts, [])
  assert.match(await notify("ses_b"), /on.*ready/)

  await emit("session.execution.succeeded", alpha)
  await emit("permission.asked", ask)
  await emit("permission.asked", ask)
  await tick(1900)
  await emit("session.execution.started", alpha)
  await emit("session.step.started", { ...alpha, assistantMessageID: "msg_a" })
  await emit("session.execution.succeeded", alpha)
  await tick(100)
  await emit("permission.replied", { ...leaf, requestID: ask.id })
  await tick(1000)
  const post = (title: string, message: string, priority: string) =>
    ["https://api.pushover.net/1/messages.json", "POST",
      { ...(title === "OpenCode"
        ? { token: "partial", user: "environment-user" }
        : { token: "fixture-app", user: "fixture-user" }), title, message, priority }]
  const permission = post("OpenCode", "Permission required", "1")
  assert.deepEqual(posts, [permission])

  const question = (id: string) => emit("form.created", {
    form: { ...leaf, id, title: "private", metadata: { kind: "question" } },
  })
  await question("form_1")
  await tick(1899)
  assert.match(await notify("ses_b", "off"), /off.*ready/)
  assert.match(await notify("ses_b"), /on.*ready/)
  await question("form_2")
  await tick(101)
  const completed = post("OpenCode · Alpha", "Turn completed", "0")
  assert.deepEqual(posts, [permission, completed])
  await emit("form.replied", { ...leaf, id: "form_1" })
  await tick(2000)
  await emit("session.archived", alpha)
  assert.match(await notify("ses_a", "status"), /off.*ready/)
  assert.match(await notify("ses_b", "status"), /on.*ready/)
  assert.deepEqual(posts, [permission, completed, post("OpenCode", "Question waiting", "0")])

  t.mock.method(console, "warn", () => {})
  await question("pending")
  bus.emit("stop")
  await setImmediate()
  await tick(2000)
  assert.equal(posts.length, 3)
  assert.match(await notify("ses_b", "status"), /unavailable.*\/reload/i)
  assert.match(await notify("ses_b", "off"), /off/i)
})
