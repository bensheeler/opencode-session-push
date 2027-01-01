import assert from "node:assert/strict"
import { test } from "node:test"
import { setImmediate } from "node:timers/promises"
import server from "../src/index.ts"
import { createSessions } from "../src/sessions.ts"

import { home } from "./home.ts"
import { chmodSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs"

function store() {
  const values = new Map<string, unknown>()
  return {
    values,
    async get(key: string) { return values.get(key) },
    async set(key: string, value: unknown) { values.set(key, value) },
    async remove(key: string) { values.delete(key) },
  }
}

async function host(storage = store(), workspaceID?: string) {
  let control: ((input: unknown) => Promise<unknown>) | undefined
  let signal: AbortSignal | undefined
  let emit!: (event: unknown) => void
  let disposed = false
  const location = { directory: "/fixture" }
  const session = {
    async get({ sessionID }: { sessionID: string }): Promise<{
      id: string, parentID?: string, location?: typeof location, time: { archived?: number }
    }> {
      return { id: sessionID, location, time: {} }
    },
  }
  const cleanup = await server.setup({
    options: {}, storage, location: { ...location, workspaceID }, session,
    rpc: {
      async register(definition: { id: string }, handlers: { control: typeof control }) {
        assert.equal(definition.id, "opencode-session-push")
        control = handlers.control
        return { async dispose() { disposed = true } }
      },
    },
    event: {
      async *subscribe(options: { signal: AbortSignal, types: string[] }) {
        signal = options.signal
        while (!signal.aborted) {
          const event = await new Promise<{ type: string }>((resolve) => {
            emit = (value) => resolve(value as { type: string })
            options.signal.addEventListener("abort", () => resolve({ type: "stop" }), { once: true })
          })
          if (options.types.includes(event.type)) yield event
        }
      },
    },
  } as unknown as Parameters<typeof server.setup>[0])
  assert.ok(control, "register control RPC")
  const call = control
  return {
    storage, session, call,
    command: (action: string, sessionID = "ses_a") => call({ action, sessionID }),
    async event(type: string) {
      emit({ type, data: { sessionID: "ses_a" } })
      await setImmediate()
    },
    async close() {
      await cleanup!()
      assert.ok(signal?.aborted && disposed)
    },
  }
}

const off = { state: "off", ready: false }
const on = { state: "on", ready: false }
const error = { state: "error", ready: false }

test("only a private regular credential file with a complete pair enables readiness", async t => {
  const dir = `${home}/.config/opencode-session-push`
  const file = `${dir}/credentials.json`
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  t.after(() => { delete process.env.PUSHOVER_APP_TOKEN })
  process.env.PUSHOVER_APP_TOKEN = "partial"
  async function check(ready: boolean) {
    const plugin = await host()
    assert.deepEqual(await plugin.command("status"), { state: "off", ready })
    await plugin.close()
  }
  for (const text of ["{", "null", '{"PUSHOVER_USER_KEY":"fake"}',
    '{"PUSHOVER_APP_TOKEN":42,"PUSHOVER_USER_KEY":"fake"}']) {
    writeFileSync(file, text, { mode: 0o600 })
    await check(false)
  }
  writeFileSync(file, JSON.stringify({ PUSHOVER_APP_TOKEN: "fake", PUSHOVER_USER_KEY: "fake" }))
  await check(true)
  chmodSync(file, 0o644)
  await check(false)
  chmodSync(file, 0o600)
  chmodSync(dir, 0o755)
  await check(false)
  chmodSync(dir, 0o700)
  renameSync(file, `${file}.saved`)
  symlinkSync(`${file}.saved`, file)
  await check(false)
})

test("workspace ownership persists across reloads and distinguishes the default workspace", async () => {
  const storage = store()
  const owner = await host(storage, "workspace")
  await owner.command("on")
  await owner.close()
  for (const workspace of [undefined, "sibling", "workspace"]) {
    const h = await host(storage, workspace)
    assert.deepEqual(await h.command("status"), workspace === "workspace" ? on : off)
    await h.close()
  }
})

test("a failed archive removal cannot preserve opt-in across restoration", async () => {
  const h = await host()
  await h.command("on")
  const remove = h.storage.remove
  h.storage.remove = async () => {
    h.storage.remove = remove
    throw Error("private")
  }
  await h.event("session.archived")
  assert.deepEqual(await h.command("status"), off)
  await h.event("session.unarchived")
  await h.close()
  const next = await host(h.storage)
  assert.deepEqual(await next.command("status"), off)
  await next.close()
})

test("failed lifecycle writes block stale preferences until a fresh ordered opt-in", async t => {
  const h = await host()
  const warn = t.mock.method(console, "warn", () => {})
  await h.command("on")
  const { remove, set } = h.storage
  h.storage.remove = h.storage.set = async () => { throw Error("private") }
  await h.event("session.archived")
  await h.event("session.unarchived")
  assert.deepEqual(await h.command("status"), off)
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(c => c.arguments)), /private/)
  h.storage.remove = remove
  h.storage.set = set
  assert.deepEqual(await h.command("on"), on)
  assert.deepEqual(await h.command("status"), on)
  await h.close()
})

test("off by default; commands persist per session without credentials or a connected UI", async () => {
  const h = await host()
  assert.deepEqual(await h.command("status"), off)
  for (let i = 0; i < 2; i++) assert.deepEqual(await h.command("on"), on)
  assert.deepEqual(await h.command("status", "ses_b"), off)
  await h.event("session.updated")
  await h.close()
  const next = await host(h.storage)
  assert.deepEqual(await next.command("status"), on)
  for (let i = 0; i < 2; i++) assert.deepEqual(await next.command("off"), off)
  assert.equal(h.storage.values.size, 0)
  await next.close()
})

test("locationless archive and deletion forget only the affected session", async () => {
  const h = await host()
  await h.command("on", "ses_b")
  for (const type of ["session.archived", "session.deleted"]) {
    await h.command("on")
    await h.event(type)
    assert.deepEqual(await h.command("status"), off)
    assert.deepEqual(await h.command("status", "ses_b"), on)
  }
  await h.close()
})

test("control rejects malformed IDs before looking up a session", async () => {
  const h = await host()
  let lookups = 0
  const get = h.session.get
  h.session.get = (input) => {
    lookups++
    return get(input)
  }
  for (const sessionID of [null, 1, "", "ses", "other", "ses_a/b", "ses_a ", "ses_a\nses_b"]) {
    assert.deepEqual(await h.call({ action: "on", sessionID }), error)
  }
  assert.equal(lookups, 0)
  assert.equal(h.storage.values.size, 0)
  await h.close()
})

test("child hint requires a matching ID but no location or preference change", async () => {
  const h = await host()
  const child = { id: "ses_child", parentID: "ses_root", time: {} }
  h.session.get = async () => child
  assert.deepEqual(await h.command("on", "ses_child"), { state: "child", ready: false })
  assert.deepEqual(await h.command("on", "ses_other"), error)
  assert.equal(h.storage.values.size, 0)
  await h.close()
})

test("invalid, child, archived, mismatched and unknown sessions cannot change preferences", async () => {
  const h = await host()
  for (const input of [null, {}, { action: "on", sessionID: "" }, { action: "toggle", sessionID: "ses_a" },
    { action: "on", sessionID: "ses_a", other: true }]) {
    assert.deepEqual(await h.call(input), error)
  }
  const root = await h.session.get({ sessionID: "ses_a" })
  h.session.get = async () => ({ ...root, parentID: "ses_b" })
  assert.deepEqual(await h.command("on"), { state: "child", ready: false })
  for (const patch of [{ time: { archived: 1 } }, { id: "ses_b" }, { location: { directory: "/other" } },
    { location: undefined }]) {
    h.session.get = async () => ({ ...root, ...patch })
    assert.deepEqual(await h.command("on"), error)
  }
  assert.equal(h.storage.values.size, 0)
  await h.close()
})

test("lookup and storage failures report safe errors and do not poison later commands", async () => {
  const h = await host()
  const fail = async () => { throw new Error("private") }
  const get = h.session.get
  h.session.get = fail
  assert.deepEqual(await h.command("on"), error)
  h.session.get = get
  h.storage.set = fail
  assert.deepEqual(await h.command("on"), error)
  assert.deepEqual(await h.command("status"), off)
  h.storage.get = h.storage.remove = fail
  assert.deepEqual(await h.command("status"), error)
  assert.deepEqual(await h.command("off"), error)
  await h.close()
})

test("slow validation cannot resurrect an opt-in after a later disable", async () => {
  const h = await host()
  const get = h.session.get
  let first = true
  h.session.get = async (input) => {
    if (first) {
      first = false
      await setImmediate()
    }
    return get(input)
  }
  await Promise.all([h.command("on"), h.command("off")])
  assert.deepEqual(await h.command("status"), off)
  await h.close()
})

test("manual and lifecycle disable cancel pending work for that ID", async () => {
  const cancelled: string[] = []
  const storage = store()
  const sessions = createSessions({
    storage,
    location: { directory: "/fixture" },
    session: { get: async ({ sessionID }: { sessionID: string }) =>
      ({ id: sessionID, location: { directory: "/fixture" }, time: {} }) },
  } as unknown as Parameters<typeof server.setup>[0], (id) => cancelled.push(id))
  await sessions.control("ses_a", "on")
  await sessions.control("ses_a", "on")
  assert.deepEqual(cancelled, ["ses_a"])
  cancelled.length = 0
  assert.equal(await sessions.enabled("ses_a"), true)
  await sessions.control("ses_a", "off")
  await sessions.disable("ses_b")
  assert.deepEqual(cancelled, ["ses_a", "ses_b"])
  assert.equal(await sessions.enabled("ses_a"), false)
})
