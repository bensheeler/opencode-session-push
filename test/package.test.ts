import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { test } from "node:test"

// Node's test runner isolates this file in its own process.
delete process.env.PUSHOVER_APP_TOKEN
delete process.env.PUSHOVER_USER_KEY

for (const [specifier, id] of [
  ["opencode-session-push", "opencode-session-push"],
  ["opencode-session-push/tui", "opencode-session-push.tui"],
] as const) {
  test(`${specifier} loads as JS and initializes silently without credentials`, async (t) => {
    const url = new URL(import.meta.resolve(specifier))
    assert.match(url.pathname, /\.js$/)
    assert.ok(existsSync(url), `missing built definition for ${specifier}`)

    const fetch = t.mock.method(globalThis, "fetch", () => {
      throw new Error("unexpected outbound request")
    })
    const { default: plugin } = await import(specifier)
    assert.equal(plugin.id, id)
    assert.equal(typeof plugin.setup, "function")
    const cleanup = await plugin.setup({
      options: {},
      rpc: { register: async () => ({ dispose: async () => {} }) },
      event: { async *subscribe() {} },
      keymap: { layer() {} },
    })
    if (cleanup !== undefined) await cleanup()
    assert.equal(fetch.mock.callCount(), 0)
  })
}
