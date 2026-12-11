import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { isSmartLifeQrPayload, type SmartLifeDevice, type SmartLifeSwitch } from "./smartlife-policy";

export class SmartLifeProviderError extends Error {
  constructor(public readonly code: "unavailable" | "expired" | "reauth" | "pending" = "unavailable") {
    super(code);
  }
}

export function smartLifeBridgeToken(): string {
  const dedicated = process.env.SMARTLIFE_BRIDGE_TOKEN;
  if (dedicated && dedicated.length >= 32) return dedicated;
  const secret = process.env.INTEGRATION_KEY_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 16) throw new SmartLifeProviderError();
  return createHmac("sha256", secret).update("wesetup-smartlife-bridge-v1").digest("hex");
}

const deviceSchema = z.object({
  entityId: z.string().regex(/^sensor\.[a-z0-9_]+$/).max(255),
  name: z.string().max(512), state: z.string().max(128),
  unit: z.string().max(16), timestamp: z.string().max(64),
});

const switchSchema = z.object({
  entityId: z.string().regex(/^switch\.[a-z0-9_]+$/).max(255),
  name: z.string().max(512), state: z.enum(["on", "off", "unavailable"]), timestamp: z.string().max(64),
});

/** Only server configuration chooses an upstream; callers cannot supply a URL. */
export async function smartLifeBridge(
  organizationId: string, connectionId: string, operation: "start" | "status" | "confirm" | "devices" | "switch" | "disconnect",
  userCode?: string, command?: { entityId: string; on: boolean },
): Promise<{ status: string; qrPayload?: string; expiresAt?: string; devices?: SmartLifeDevice[]; switches?: SmartLifeSwitch[] }> {
  if (![organizationId, connectionId].every((id) => /^[a-zA-Z0-9_-]{1,100}$/.test(id))) throw new SmartLifeProviderError();
  try {
    const base = new URL(process.env.SMARTLIFE_BRIDGE_URL || "http://127.0.0.1:8130");
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new SmartLifeProviderError();
    const url = new URL(`/orgs/${encodeURIComponent(organizationId)}/connections/${encodeURIComponent(connectionId)}/${operation}`, base);
    const response = await fetch(url, {
      method: operation === "status" || operation === "devices" ? "GET" : "POST",
      headers: { Authorization: `Bearer ${smartLifeBridgeToken()}`, "Content-Type": "application/json" },
      body: command ? JSON.stringify(command) : userCode === undefined ? undefined : JSON.stringify({ userCode }),
      cache: "no-store", signal: AbortSignal.timeout(15_000), redirect: "error",
    });
    if (!response.ok) {
      if (response.status === 410) throw new SmartLifeProviderError("expired");
      throw new SmartLifeProviderError();
    }
    const body = await response.json();
    const parsed = z.object({
      status: z.enum(["preparing", "qr", "connected", "expired", "reauth", "pending", "disconnected", "unavailable", "invalid_code"]),
      qrPayload: z.string().optional(), expiresAt: z.string().datetime().optional(),
      devices: z.array(deviceSchema).max(2000).optional(),
      switches: z.array(switchSchema).max(2000).optional(),
    }).parse(body);
    if (parsed.qrPayload && !isSmartLifeQrPayload(parsed.qrPayload)) throw new SmartLifeProviderError();
    return parsed;
  } catch (error) {
    if (error instanceof SmartLifeProviderError) throw error;
    // Never propagate request URLs, headers, User Code or HA credential errors.
    throw new SmartLifeProviderError();
  }
}
