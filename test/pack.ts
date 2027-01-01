import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Run after npm run build. No dependency installation or source-tree resolution.
export function pack() {
  const path = mkdtempSync(join(tmpdir(), "session-push-"))
  const directory = join(path, "node_modules", "opencode-session-push")
  const dispose = () => rmSync(path, { recursive: true, force: true })
  try {
    mkdirSync(directory, { recursive: true })
    const name = execFileSync("npm", [
      "pack", "--ignore-scripts", "--offline", "--silent", "--pack-destination", path,
    ], { encoding: "utf8", cwd: new URL("../", import.meta.url) }).trim()
    execFileSync("tar", ["-xzf", join(path, name), "--strip-components=1", "-C", directory])
    return { path, directory, [Symbol.dispose]: dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
