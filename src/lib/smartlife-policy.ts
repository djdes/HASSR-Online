export const SMARTLIFE_QR_TTL_MS = 3 * 60_000;
export const SMARTLIFE_SAMPLE_MAX_AGE_MS = 120 * 60_000;

/** A newer failed attempt must not hide an already authorized account. */
export function preferredSmartLifeConnection(connections: { id: string; status: string }[]): string {
  return connections.find((connection) => connection.status === "connected")?.id ?? connections[0]?.id ?? "";
}

export function showSmartLifeStartForm(selected: string, liveStatus?: string, savedStatus?: string): boolean {
  if (!selected) return true;
  if (liveStatus === "unavailable" && ["connected", "reauth"].includes(savedStatus ?? "")) return false;
  return ["expired", "disconnected", "unavailable", "invalid_code"].includes(liveStatus ?? "");
}

export type SmartLifeDevice = {
  entityId: string;
  name: string;
  state: string;
  unit: string;
  timestamp: string;
};

/** Provider state timestamps must survive ingestion; polling is not a new sample. */
export function smartLifeTemperature(device: SmartLifeDevice, now = new Date()): {
  value: number; timestamp: string;
} | null {
  if (!device.state.trim() || !["°C", "°F"].includes(device.unit)) return null;
  let value = Number(device.state);
  const timestamp = new Date(device.timestamp);
  const age = now.getTime() - timestamp.getTime();
  if (!Number.isFinite(value) || !Number.isFinite(age) || age < -300_000 || age > SMARTLIFE_SAMPLE_MAX_AGE_MS) return null;
  if (device.unit === "°F") value = (value - 32) * 5 / 9;
  // Physical operating bounds, not the equipment's compliance range.
  if (value < -273.15 || value > 1000) return null;
  return { value: Math.round(value * 1000) / 1000, timestamp: timestamp.toISOString() };
}

export function smartLifeQrExpired(expiresAt: Date | null, now = new Date()): boolean {
  return !expiresAt || expiresAt.getTime() <= now.getTime();
}

export function isSmartLifeQrPayload(value: unknown): value is string {
  return typeof value === "string" && /^tuyaSmart--qrLogin\?token=[A-Za-z0-9._~%+=/-]{8,2048}$/.test(value);
}
