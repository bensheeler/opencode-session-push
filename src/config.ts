import type { Priority } from "./providers/provider.ts"

export type Config = {
  includeSessionTitle: boolean
  events: Record<"permission" | "question" | "completed" | "failed", Priority | "off">
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (value === undefined) return {}
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object for ${field}`)
  }
  return value as Record<string, unknown>
}

export function parseConfig(options: unknown): Config {
  const { includeSessionTitle = true, events } = object(options, "options")
  if (typeof includeSessionTitle !== "boolean") {
    throw new TypeError("Expected a boolean for includeSessionTitle")
  }
  const overrides = object(events, "events")
  function priority(event: keyof Config["events"], fallback: Priority): Priority | "off" {
    const value = overrides[event]
    if (value === undefined) return fallback
    if (value === "off" || value === "normal" || value === "high") return value
    throw new TypeError(`Expected off, normal or high for events.${event}`)
  }
  return {
    includeSessionTitle,
    events: {
      permission: priority("permission", "high"),
      question: priority("question", "normal"),
      completed: priority("completed", "normal"),
      failed: priority("failed", "high"),
    },
  }
}
