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

function controlledFetch() {
  const starts: string[] = []
  const finish: (() => void)[] = []
  const request: typeof fetch = (_, init) => new Promise<Response>((resolve, reject) => {
    starts.push((init?.body as URLSearchParams).get("title")!)
    finish.push(() => resolve(Response.json({ status: 1 })))
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
  })
  return { request, starts, finish }
}

test("a free slot admits the oldest waiting send across projects", async () => {
  const { request, starts, finish } = controlledFetch()
  const first = createPushover(env, request)
  const second = createPushover(env, request)
  const a = first.send(notice)
  const b = first.send(notice)
  const c = second.send({ ...notice, title: "third", priority: "high" })
  const d = first.send({ ...notice, title: "fourth" })
  assert.equal(starts.length, 2)
  finish[1]()
  await b
  assert.deepEqual(starts.slice(2), ["third"])
  finish[0]()
  await a
  assert.deepEqual(starts.slice(2), ["third", "fourth"])
  finish[2]()
  finish[3]()
  assert.deepEqual(await Promise.all([c, d]), [{ ok: true }, { ok: true }])
})

test("waiting and fetching share one deadline; expired waiters never start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] })
  const { request, starts, finish } = controlledFetch()
  const provider = createPushover(env, request)
  const a = provider.send(notice)
  const b = provider.send(notice)
  const c = provider.send({ ...notice, title: "third" })
  const d = provider.send({ ...notice, title: "expired" })
  t.mock.timers.tick(4000)
  finish[0]()
  await a
  t.mock.timers.tick(1000)
  const timeout = { ok: false, reason: "timeout" }
  assert.deepEqual(await Promise.all([b, c, d]), [timeout, timeout, timeout])
  assert.deepEqual(starts.slice(2), ["third"])
  const recovered = [provider.send(notice), provider.send(notice)]
  assert.equal(starts.length, 5)
  finish[3]()
  finish[4]()
  await Promise.all(recovered)
})

test("only a full waiting queue returns busy; cancellation frees queue space", async () => {
  const { request, starts, finish } = controlledFetch()
  const provider = createPushover(env, request)
  const active = [provider.send(notice), provider.send(notice)]
  const controller = new AbortController()
  const waiting = Array.from({ length: 32 }, () => provider.send(notice, controller.signal))
  assert.deepEqual(await provider.send(notice), { ok: false, reason: "busy" })
  controller.abort()
  const next = provider.send(notice)
  finish[0]()
  finish[1]()
  await Promise.all(active)
  assert.equal(starts.length, 3)
  finish[2]()
  assert.deepEqual(await next, { ok: true })
  for (const result of await Promise.all(waiting)) {
    assert.deepEqual(result, { ok: false, reason: "cancelled" })
  }
})

test("caller cancellation skips queued and pre-aborted sends and releases active slots", async () => {
  const { request, starts, finish } = controlledFetch()
  const provider = createPushover(env, request)
  const controller = new AbortController()
  const a = provider.send(notice, controller.signal)
  const b = provider.send(notice)
  const c = provider.send({ ...notice, title: "cancelled" }, controller.signal)
  const d = provider.send({ ...notice, title: "next" })
  controller.abort("private")
  const cancelled = { ok: false, reason: "cancelled" }
  assert.deepEqual(await c, cancelled)
  assert.deepEqual(await a, cancelled)
  assert.deepEqual(await provider.send(notice, controller.signal), cancelled)
  assert.deepEqual(starts.slice(2), ["next"])
  finish[1]()
  finish[2]()
  await Promise.all([b, d])
})
