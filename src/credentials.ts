import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function pair(value: unknown) {
  if (!value || typeof value !== "object") return
  const { PUSHOVER_APP_TOKEN: token, PUSHOVER_USER_KEY: user } = value as Record<string, unknown>
  if (typeof token !== "string" || typeof user !== "string" || !token.trim() || !user.trim()) return
  return { PUSHOVER_APP_TOKEN: token.trim(), PUSHOVER_USER_KEY: user.trim() }
}

// Setup distinguishes missing paths from unsafe ones. Never expose parse errors to the host.
export function inspectCredentials() {
  const config = join(homedir(), ".config")
  const directory = join(config, "opencode-session-push")
  const file = join(directory, "credentials.json")
  const uid = process.getuid!()
  for (const path of [config, directory]) {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return { directory, file }
    if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022) ||
      (path === directory && (stat.mode & 0o7777) !== 0o700)) throw new Error("Unsafe directory")
  }
  const entry = lstatSync(file, { throwIfNoEntry: false })
  if (!entry) return { directory, file }
  if (!entry.isFile()) throw new Error("Unsafe credential path")
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 ||
      (stat.mode & 0o7777) !== 0o600 || stat.size > 4096) throw new Error("Unsafe credentials")
    const credentials = pair(JSON.parse(readFileSync(fd, "utf8")))
    if (!credentials) throw new Error("Invalid credentials")
    return { directory, file, credentials }
  } finally {
    closeSync(fd)
  }
}

export function credentials() {
  const env = pair(process.env)
  if (env) return env
  try {
    return inspectCredentials().credentials ?? {}
  } catch {
    return {}
  }
}
