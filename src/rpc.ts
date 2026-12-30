import type { Rpc } from "@opencode/plugin/rpc"

export const rpc = {
  id: "opencode-session-push",
  methods: {
    control: {
      input: {
        type: "object", additionalProperties: false, required: ["sessionID", "action"],
        properties: {
          // OpenCode 2.6.7 rejects schema patterns; validCommand checks the ID.
          sessionID: { type: "string" },
          action: { type: "string", enum: ["on", "off", "status"] },
        },
      },
      output: {
        type: "object", additionalProperties: false, required: ["state", "ready"],
        properties: {
          state: { type: "string", enum: ["on", "off", "child", "error", "unavailable"] },
          ready: { type: "boolean" },
        },
      },
    },
  },
  events: {},
} as const satisfies Rpc.PortableDefinition

export type Action = "on" | "off" | "status"

export function validCommand(value: unknown): value is { sessionID: string, action: Action } {
  return !!value && typeof value === "object" && Object.keys(value).length === 2 &&
    "sessionID" in value && typeof value.sessionID === "string" && /^ses[A-Za-z0-9_-]+$/.test(value.sessionID) &&
    "action" in value && (value.action === "on" || value.action === "off" || value.action === "status")
}
