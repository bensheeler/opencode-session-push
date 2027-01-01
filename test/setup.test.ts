import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { test } from "node:test"
import { home } from "./home.ts"

test("setup hides terminal input, preserves existing keys and refuses unsafe files", () => {
  const setup = `${import.meta.dirname}/../scripts/setup.sh`
  const dir = `${home}/.config/opencode-session-push`
  const file = `${dir}/credentials.json`
  const env = { HOME: home, PATH: `${home}:${process.env.PATH}` }
  writeFileSync(`${home}/npm`, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  const run = () => spawnSync("python3", [
    "-c", 'import os, sys; os.setsid(); os.execlp("bash", "bash", sys.argv[1])', setup,
  ], { cwd: home, env, encoding: "utf8", timeout: 5000 })
  assert.equal(run().status, 1)
  // Drive the actual controlling terminal, waiting until each hidden prompt.
  const result = spawnSync("python3", ["-c", `
import os, pty, sys
answers = [b'fake-app', b'fake-user']
def read(fd):
    data = os.read(fd, 4096)
    if answers and b': ' in data:
        os.write(fd, answers.pop(0) + b'\\n')
    return data
sys.exit(os.waitstatus_to_exitcode(pty.spawn(['bash', '-x', sys.argv[1]], read)))
`, setup], { cwd: home, env, encoding: "utf8", timeout: 5000 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.doesNotMatch(result.stdout + result.stderr, /fake-app|fake-user/)
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    PUSHOVER_APP_TOKEN: "fake-app", PUSHOVER_USER_KEY: "fake-user",
  })
  const before = statSync(file)
  assert.equal(run().status, 0)
  assert.equal(statSync(file).ctimeMs, before.ctimeMs)
  writeFileSync(file, "fake-broken")
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /fake-broken/)
  assert.equal(readFileSync(file, "utf8"), "fake-broken")
  unlinkSync(file)
  symlinkSync(`${home}/missing`, file)
  assert.equal(run().status, 1)
})
