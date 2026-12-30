import assert from "node:assert/strict"
import { test } from "node:test"
import tui from "../src/tui.ts"

function host() {
  const calls: unknown[] = []
  const messages: string[] = []
  const data = {
    route: { type: "home", sessionID: "" },
    parentID: undefined as string | undefined,
    location: { directory: "/fixture" } as { directory: string } | undefined,
    result: { state: "on", ready: false } as unknown,
    current: undefined as { directory: string, workspaceID: string } | undefined,
  }
  type Command = { slash: { name: string, arguments: boolean }, run(input?: string): Promise<void> }
  let command: Command | undefined
  tui.setup({
    get location() { return data.current },
    keymap: { layer(factory: () => { commands: Command[] }) {
      command = factory().commands.find((c) => c.slash.name === "notify")
    } },
    ui: {
      router: { current: () => data.route },
      toast: { show: ({ message }: { message: string }) => messages.push(message) },
    },
    data: { session: { get: () => ({ location: data.location, parentID: data.parentID }) },
      location: { default: () => undefined } },
    client: { rpc: (definition: { id: string }) => ({
      async control(input: unknown, options: unknown) {
        calls.push([definition.id, input, options])
        if (data.result instanceof Error) throw data.result
        return data.result
      },
    }) },
  } as unknown as Parameters<typeof tui.setup>[0])
  assert.ok(command?.slash.arguments, "always register /notify with arguments")
  return { data, calls, messages, run: command.run }
}

test("retain the matching workspace for directory-only sessions and explain unavailable subscriptions", async () => {
  const h = host()
  h.data.route = { type: "session", sessionID: "ses_a" }
  h.data.current = { directory: "/fixture", workspaceID: "workspace" }
  h.data.result = { state: "unavailable", ready: false }
  await h.run("status")
  assert.match(h.messages[0], /unavailable.*\/reload/i)
  assert.deepEqual(h.calls[0], ["opencode-session-push", { sessionID: "ses_a", action: "status" },
    { location: h.data.current }])
})

test("consume commands outside sessions, invalid arguments and missing locations locally", async () => {
  const h = host()
  await h.run()
  assert.match(h.messages[0], /session/i)
  h.data.route = { type: "session", sessionID: "ses_a" }
  await h.run("off now")
  assert.match(h.messages[1], /usage/i)
  h.data.location = undefined
  await h.run("")
  assert.match(h.messages[2], /location/i)
  assert.deepEqual(h.calls, [])
})

test("a known child gets a top-level hint even with no reachable server", async () => {
  const h = host()
  h.data.route = { type: "session", sessionID: "ses_child" }
  h.data.parentID = "ses_root"
  h.data.location = undefined
  await h.run()
  assert.match(h.messages[0], /top-level session/i)
  assert.deepEqual(h.calls, [])
})

test("route at invocation controls only that session and reports readiness", async () => {
  const h = host()
  h.data.route = { type: "session", sessionID: "ses_a" }
  await h.run()
  await h.run(" ")
  assert.match(h.messages[0], /\bon\b.*not configured/i)
  h.data.route.sessionID = "ses_b"
  h.data.result = { state: "off", ready: true }
  await h.run(" status ")
  await h.run("off")
  assert.match(h.messages[2], /\boff\b.*ready/i)
  assert.match(h.messages[3], /\boff\b/i)
  assert.deepEqual(h.calls, ["on", "on", "status", "off"].map((action, i) => [
    "opencode-session-push", { sessionID: i < 2 ? "ses_a" : "ses_b", action },
    { location: { directory: "/fixture" } },
  ]))
})

test("hint for children; no raw RPC failures or misleading success", async () => {
  const h = host()
  h.data.route = { type: "session", sessionID: "ses_child" }
  h.data.result = { state: "child", ready: true }
  await h.run("off")
  assert.match(h.messages[0], /top-level session/i)
  for (const result of [null, { state: "on" }, { state: "error", ready: false }, new Error("private")]) {
    h.data.result = result
    await h.run()
    assert.match(h.messages.at(-1)!, /could not/i)
    assert.doesNotMatch(h.messages.at(-1)!, /private/)
  }
})
