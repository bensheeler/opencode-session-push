export type Priority = "normal" | "high"

export type DeliveryResult =
  | { ok: true }
  | { ok: false; reason: "unconfigured" | "busy" | "cancelled" | "timeout" | "network" | "api" }

export interface Provider {
  readonly ready: boolean
  send(input: { title: string; message: string; priority: Priority }, signal?: AbortSignal): Promise<DeliveryResult>
}
