// Linux, Node 24, npm, tar, bubblewrap and a standalone OpenCode V2 binary on PATH.
// From the repo root: npm run build && node scripts/smoke.ts --isolated
import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { pack } from "../test/pack.ts"

if (process.argv.length !== 3 || process.argv[2] !== "--isolated") {
  console.error("Usage: node scripts/smoke.ts --isolated")
  process.exit(2)
}

using fixture = pack()
const binary = realpathSync(execFileSync("which", ["opencode"], { encoding: "utf8" }).trim())
// Only pass the probe to the private namespace. No unsandboxed fallback.
execFileSync("bwrap", [
  "--unshare-all", "--die-with-parent", "--clearenv", "--new-session",
  "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib64", "/lib64",
  "--symlink", "usr/lib", "/lib", "--symlink", "usr/bin", "/bin",
  "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
  "--dir", "/tmp/home", "--dir", "/tmp/runtime", "--dir", "/tmp/fixture",
  "--ro-bind", fixture.directory, "/package", "--ro-bind", binary, "/opencode",
  "--ro-bind", process.execPath, "/node", "--setenv", "PATH", "/usr/bin",
  "--setenv", "HOME", "/tmp/home", "--setenv", "XDG_RUNTIME_DIR", "/tmp/runtime",
  "--chdir", "/tmp/fixture", "/node", "--input-type=module", "-",
], { input: `await (${probe.toString()})()`, stdio: ["pipe", "inherit", "inherit"], timeout: 30000 })

async function probe() {
  const { spawn } = await import("node:child_process")
  const { writeFileSync } = await import("node:fs")
  const { networkInterfaces } = await import("node:os")
  const { setTimeout: wait } = await import("node:timers/promises")
  const assert: typeof import("node:assert/strict") = (await import("node:assert/strict")).default
  assert.deepEqual(Object.keys(networkInterfaces()), ["lo"])
  writeFileSync("opencode.json", JSON.stringify({ plugins: ["/package"] }))
  const password = crypto.randomUUID()
  const server = spawn("/opencode", ["serve", "--hostname", "127.0.0.1", "--port", "4096"], {
    stdio: "ignore", env: { ...process.env, OPENCODE_PASSWORD: password },
  })
  const location = { directory: process.cwd() }
  const scope = "?" + new URLSearchParams({ "location[directory]": location.directory })
  async function api(path: string, data?: object) {
    const response = await fetch(`http://127.0.0.1:4096/api/${path}`, {
      method: data ? "POST" : "GET", body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json",
        Authorization: "Basic " + Buffer.from(`opencode:${password}`).toString("base64") },
    })
    assert.ok(response.ok, `${path}: HTTP ${response.status}`)
    return response.json()
  }
  async function until(label: string, ready: () => Promise<boolean>) {
    const deadline = Date.now() + 10000
    while (server.exitCode === null && Date.now() < deadline) {
      if (await ready()) return
      await wait(100)
    }
    throw new Error(`${label} did not become ready`)
  }
  try {
    await until("server", () => api("info").then(() => true, () => false))
    const { data: { id: sessionID } } = await api("session", { location, title: "Smoke fixture" })
    await until("plugin", async () => (await api("plugin" + scope)).data.some(
      (p: { id: string, state: { status: string } }) =>
        p.id === "opencode-session-push" && p.state.status === "active"))
    async function check(action: string, state: string) {
      const result = await api("rpc/opencode-session-push/control" + scope, { input: { sessionID, action } })
      assert.deepEqual(result.output, { state, ready: false })
    }
    await check("status", "off")
    await check("on", "on")
    await check("status", "on")
    await check("off", "off")
    await check("status", "off")
    console.log("Packed V2 RPC passed: off → on → off, provider unconfigured")
  } finally {
    server.kill()
    setTimeout(() => server.kill("SIGKILL"), 2000).unref()
  }
}
