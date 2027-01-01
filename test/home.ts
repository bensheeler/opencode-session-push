import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after } from "node:test"

// Each test file runs in a separate process.
export const home = mkdtempSync(join(tmpdir(), "push-home-"))
process.env.HOME = home
delete process.env.PUSHOVER_APP_TOKEN
delete process.env.PUSHOVER_USER_KEY
after(() => rmSync(home, { recursive: true, force: true }))
