export const SMARTLIFE_QR_TTL_MS = 3 * 60_000;
export const SMARTLIFE_SAMPLE_MAX_AGE_MS = 120 * 60_000;

/** A newer failed attempt must not hide an already authorized account. */
export function preferredSmartLifeConnection(connections: { id: string; status: string }[]): string {
  return connections.find((connection) => connection.status === "connected")?.id ?? connections[0]?.id ?? "";
}

export function primarySmartLifeConnections<T extends { status: string }>(connections: T[]): T[] {
  const authorized = connections.filter((connection) => ["connected", "reauth"].includes(connection.status));
  return authorized.length ? authorized : connections.slice(0, 1);
}

/** Hardware freshness is independent of whether a journal accepts the sample. */
export function smartLifeBindingReading(binding: {
  lastValue: number | null; lastReadingAt: Date | null; connection: { status: string };
}, now = Date.now()): { temp: number; time: Date; online: boolean } | null {
  if (binding.lastValue === null || !Number.isFinite(binding.lastValue) || !binding.lastReadingAt) return null;
  const age = now - binding.lastReadingAt.getTime();
  if (!Number.isFinite(age)) return null;
  return { temp: binding.lastValue, time: binding.lastReadingAt,
    online: binding.connection.status === "connected" && age >= -300_000 && age <= SMARTLIFE_SAMPLE_MAX_AGE_MS };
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

export type SmartLifeSwitch = { entityId: string; name: string; state: "on" | "off" | "unavailable"; timestamp: string };

export const LAMP_SCHEDULE_MAX_MINUTES = 240;

/** "HH:MM" → minutes since local midnight; null if malformed. */
export function parseLampScheduleTime(value: string | null | undefined): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** A daily run must end the same local day and be 1..240 minutes. */
export function validLampSchedule(on: string, minutes: number): boolean {
  const start = parseLampScheduleTime(on);
  return start !== null && Number.isInteger(minutes) && minutes >= 1 && minutes <= LAMP_SCHEDULE_MAX_MINUTES && start + minutes <= 24 * 60;
}

/**
 * Scheduled plug command for this cron tick. Starts once per local day inside
 * the window; stops only in the 15 minutes after the window, so a lamp switched
 * on by hand later in the day is never turned off by the schedule.
 */
export function lampScheduleCommand(params: {
  scheduleOn: string | null; scheduleMinutes: number | null; lastScheduledDay: string | null;
  dayKey: string; nowMinutes: number; plugState: "on" | "off" | "unavailable";
}): "on" | "off" | null {
  const start = parseLampScheduleTime(params.scheduleOn);
  if (start === null || !params.scheduleMinutes || params.plugState === "unavailable") return null;
  const end = start + params.scheduleMinutes;
  if (params.nowMinutes >= start && params.nowMinutes < end) {
    return params.lastScheduledDay !== params.dayKey ? "on" : null;
  }
  if (params.lastScheduledDay === params.dayKey && params.plugState === "on" && params.nowMinutes >= end && params.nowMinutes < end + 15) return "off";
  return null;
}

/** Plug state is the source of truth for the lamp's run session. */
export function lampSessionAction(plugState: "on" | "off" | "unavailable", running: boolean): "on" | "off" | null {
  if (plugState === "on" && !running) return "on";
  if (plugState === "off" && running) return "off";
  return null;
}

/** Use the provider's change time when plausible (≤2 h old, not future), else now. */
export function lampEventTime(timestamp: string, now = new Date()): Date {
  const at = new Date(timestamp);
  const age = now.getTime() - at.getTime();
  return Number.isFinite(age) && age >= 0 && age <= SMARTLIFE_SAMPLE_MAX_AGE_MS ? at : now;
}

export const LAMP_COMMAND_GRACE_MS = 120_000;

/**
 * Right after WeSetup switched the plug, the provider may still report the old
 * state (Tuya push lags). Trust our command for a short grace period instead
 * of immediately undoing the session.
 */
export function lampCommandPending(params: {
  lastState: string | null; lastStateAt: Date | null; plugState: string; plugTimestamp: string; now?: Date;
}): boolean {
  if (!params.lastState || !params.lastStateAt || params.lastState === params.plugState) return false;
  const now = (params.now ?? new Date()).getTime();
  const sent = params.lastStateAt.getTime();
  const reported = Date.parse(params.plugTimestamp);
  return now - sent < LAMP_COMMAND_GRACE_MS && !(reported > sent);
}

/** Displayed plug state: our recent command wins over a lagging provider state. */
export function lampDisplayState(params: {
  lastState: string | null; lastStateAt: Date | null; plugState: "on" | "off" | "unavailable"; plugTimestamp: string; now?: Date;
}): "on" | "off" | "unavailable" {
  return lampCommandPending(params) && (params.lastState === "on" || params.lastState === "off") ? params.lastState : params.plugState;
}
