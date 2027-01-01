import assert from "node:assert/strict"
import test from "node:test"
import { parseConfig } from "../src/config.ts"

test("omitted plugin options default to titles and all four event priorities", () => {
  for (const options of [undefined, {}]) {
    assert.deepEqual(parseConfig(options), {
      includeSessionTitle: true,
      events: { permission: "high", question: "normal", completed: "normal", failed: "high" },
    })
  }
})

test("partial options preserve false, disabled events and untouched defaults", () => {
  assert.deepEqual(parseConfig({
    includeSessionTitle: false,
    events: { permission: "normal", completed: "high", failed: "off", extra: "private" },
    token: "private",
  }), {
    includeSessionTitle: false,
    events: { permission: "normal", question: "normal", completed: "high", failed: "off" },
  })
})

test("invalid supported options identify the field without echoing the value", () => {
  for (const [input, field] of [
    [null, "options"], [[], "options"], ["private", "options"],
    [{ includeSessionTitle: "private" }, "includeSessionTitle"],
    [{ events: [] }, "events"], [{ events: null }, "events"],
    [{ events: { failed: null } }, "events.failed"],
    [{ events: { question: "private" } }, "events.question"],
  ] as const) {
    assert.throws(() => parseConfig(input), (error) =>
      error instanceof TypeError && error.message.includes(field) && !error.message.includes("private"))
  }
})
