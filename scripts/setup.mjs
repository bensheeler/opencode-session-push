import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { inspectCredentials, pair } from "../dist/credentials.js"

try {
  const { directory, file, credentials } = inspectCredentials()
  if (process.argv[2] === "check") {
    if (!credentials) console.log("missing")
  } else if (process.argv[2] === "create" && !credentials) {
    const [PUSHOVER_APP_TOKEN, PUSHOVER_USER_KEY] = readFileSync(0, "utf8").split("\n")
    const keys = pair({ PUSHOVER_APP_TOKEN, PUSHOVER_USER_KEY })
    const json = JSON.stringify(keys)
    if (!keys || Buffer.byteLength(json) > 4096) throw new Error()
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(file, json, { flag: "wx", mode: 0o600 })
  } else {
    throw new Error()
  }
} catch {
  console.error("Cannot configure Pushover. Check both values, file ownership, permissions and links.")
  process.exitCode = 1
}
