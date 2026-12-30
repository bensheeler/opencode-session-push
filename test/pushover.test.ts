import assert from "node:assert/strict"
import test from "node:test"
import { createPushover } from "../src/providers/pushover.ts"

const env = { PUSHOVER_APP_TOKEN: "fake+app", PUSHOVER_USER_KEY: "fake&user" }
const notice = { title: "Synthetic + test", message: "A & B = ✓", priority: "normal" } as const

test("missing or blank credentials disable delivery without fetching", async () => {
  let calls = 0
  for (const credentials of [{}, { PUSHOVER_USER_KEY: "fake" }, { PUSHOVER_APP_TOKEN: "fake" },
    { ...env, PUSHOVER_USER_KEY: " " }]) {
    const provider = createPushover(credentials, async () => {
      calls++
      return Response.json({ status: 1 })
    })
    assert.equal(provider.ready, false)
    assert.deepEqual(await provider.send(notice), { ok: false, reason: "unconfigured" })
  }
  assert.equal(calls, 0)
})

test("only the five encoded fields go to Pushover with redirects disabled", async () => {
  const requests: Request[] = []
  const provider = createPushover(env, async (url, init) => {
    requests.push(new Request(url, init))
    return Response.json({ status: 1 })
  })
  assert.equal(provider.ready, true)
  for (const [priority, value] of [["normal", "0"], ["high", "1"]] as const) {
    const input = { ...notice, priority, url: "private", error: "private" }
    assert.deepEqual(await provider.send(input), { ok: true })
    assert.equal(requests.length, 1)
    const request = requests.pop()!
    assert.equal(request.url, "https://api.pushover.net/1/messages.json")
    assert.equal(request.method, "POST")
    assert.equal(request.redirect, "error")
    assert.match(request.headers.get("content-type")!, /^application\/x-www-form-urlencoded/)
    assert.deepEqual([...new URLSearchParams(await request.text())].sort(), [
      ["message", notice.message], ["priority", value], ["title", notice.title],
      ["token", "fake+app"], ["user", "fake&user"],
    ])
  }
})

test("limits count Unicode characters without splitting surrogate pairs", async () => {
  const provider = createPushover(env, async (url, init) => {
    const form = await new Request(url, init).formData()
    assert.equal(form.get("title"), "a".repeat(249) + "🐈")
    assert.equal(form.get("message"), "b".repeat(1023) + "🐈")
    return Response.json({ status: 1 })
  })
  assert.deepEqual(await provider.send({
    ...notice, title: "a".repeat(249) + "🐈x", message: "b".repeat(1023) + "🐈y",
  }), { ok: true })
})

test("requires HTTP 200 and numeric status 1; never retries or exposes errors", async (t) => {
  const logs = (["warn", "error", "log", "info", "debug"] as const)
    .map((method) => t.mock.method(console, method, () => {}))
  let calls = 0
  const responses = [
    Response.json({ status: 1 }, { status: 201 }),
    Response.json({ status: 1 }, { status: 500 }),
    Response.json({ status: 0, errors: ["private"] }),
    Response.json({ status: "1" }),
    new Response("private"),
  ]
  for (const response of [...responses, undefined]) {
    const provider = createPushover(env, async () => {
      calls++
      if (!response) throw new Error("private")
      return response
    })
    assert.deepEqual(await provider.send(notice), { ok: false, reason: response ? "api" : "network" })
  }
  assert.equal(calls, responses.length + 1)
  for (const log of logs) assert.equal(log.mock.callCount(), 0)
})

test("aborts stalled requests within five seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  let signal: AbortSignal | undefined
  const provider = createPushover(env, async (_, init) => {
    signal = init?.signal ?? undefined
    return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal?.reason)))
  })
  const pending = provider.send(notice)
  t.mock.timers.tick(5000)
  assert.equal(signal?.aborted, true)
  assert.deepEqual(await pending, { ok: false, reason: "timeout" })
})

test("two concurrent requests across providers; excess is dropped and slots recover", async () => {
  let calls = 0
  const send = async () => {
    calls++
    return Response.json({ status: 1 })
  }
  const first = createPushover(env, send)
  const second = createPushover(env, send)
  const pending = [first.send(notice), first.send(notice)]
  const excess = second.send(notice)
  assert.deepEqual(await Promise.all(pending), [{ ok: true }, { ok: true }])
  assert.deepEqual(await excess, { ok: false, reason: "busy" })
  assert.equal(calls, 2)
  assert.deepEqual(await second.send(notice), { ok: true })
})
