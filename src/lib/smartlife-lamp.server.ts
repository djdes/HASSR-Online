import "server-only";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { isReadOnlyMember } from "@/lib/permission-presets";
import { pickPointSigner } from "@/lib/sensor-point";
import { orgTodayKey } from "@/lib/timezone";
import { smartLifeBridge } from "@/lib/smartlife-provider";
import { lampCommandPending, lampEventTime, lampScheduleCommand, lampSessionAction, type SmartLifeSwitch } from "@/lib/smartlife-policy";
import { ensureUvDocumentForLamp, toggleLamp } from "@/lib/uv-lamp-runs";

/**
 * Germicidal lamp on a Smart Life plug: the plug's real on/off state opens and
 * closes the lamp's run session (journal entry + lamp hours), exactly as the
 * QR «Я включил» / «Я выключил» does. A daily schedule may switch the plug.
 */

function localMinutes(timeZone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(at);
    const hour = Number(parts.find((part) => part.type === "hour")?.value) % 24;
    return hour * 60 + Number(parts.find((part) => part.type === "minute")?.value);
  } catch {
    return at.getUTCHours() * 60 + at.getUTCMinutes();
  }
}

type LampBinding = {
  id: string; connectionId: string; entityId: string; createdById: string;
  scheduleOn: string | null; scheduleMinutes: number | null; lastScheduledDay: string | null;
  lastState: string | null; lastStateAt: Date | null;
  equipment: { id: string; name: string; lampLifetimeHours: number | null; runningSince: Date | null; area: { name: string } };
};

/**
 * Who signs a plug run when the UV document names no responsible: the person
 * who linked the plug, unless they are now an observer or control-group
 * member (they only look, 2026-12-18) — then the organization's usual signer.
 */
async function plugFallbackSigner(organizationId: string, createdById: string): Promise<string> {
  const creator = await db.user.findFirst({
    where: { id: createdById },
    select: { id: true, permissionPreset: true, isRoot: true },
  });
  if (!creator || !isReadOnlyMember(creator)) return createdById;
  const users = await db.user.findMany({
    where: { organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true, role: true, name: true, email: true, buildingIds: true, permissionPreset: true, isRoot: true },
    orderBy: { createdAt: "asc" },
  });
  // Nobody else can sign: keep the record rather than lose the lamp run.
  return pickPointSigner(users, null)?.id ?? createdById;
}

/** Opens/closes the lamp session to match the plug. Returns the action taken. */
export async function applyLampPlugState(params: {
  organizationId: string; timeZone: string; binding: LampBinding;
  plugState: SmartLifeSwitch["state"]; at: Date; actorId?: string;
}): Promise<"on" | "off" | null> {
  const { binding } = params;
  const action = lampSessionAction(params.plugState, Boolean(binding.equipment.runningSince));
  if (!action) return null;
  // A lagging provider timestamp must never end a session before it started.
  const since = binding.equipment.runningSince;
  const at = action === "off" && since && params.at <= since ? new Date() : params.at;
  let employeeId = params.actorId;
  if (!employeeId) {
    const doc = action === "on" ? await ensureUvDocumentForLamp({
      organizationId: params.organizationId,
      lamp: { id: binding.equipment.id, name: binding.equipment.name, areaName: binding.equipment.area.name, lampLifetimeHours: binding.equipment.lampLifetimeHours },
      todayKey: orgTodayKey(params.timeZone, params.at),
    }) : null;
    employeeId = doc?.responsibleUserId ?? (await plugFallbackSigner(params.organizationId, binding.createdById));
  }
  const employee = await db.user.findFirst({ where: { id: employeeId }, select: { id: true, name: true } })
    ?? await db.user.findFirst({ where: { id: binding.createdById }, select: { id: true, name: true } });
  if (!employee) return null;
  const result = await toggleLamp({
    organizationId: params.organizationId, timeZone: params.timeZone,
    lamp: { id: binding.equipment.id, name: binding.equipment.name, areaName: binding.equipment.area.name },
    employee, action, now: at, source: "smartlife",
  });
  return result.ok ? action : null;
}

const bindingSelect = {
  id: true, connectionId: true, entityId: true, createdById: true, lastState: true, lastStateAt: true,
  scheduleOn: true, scheduleMinutes: true, lastScheduledDay: true,
  equipment: { select: { id: true, name: true, lampLifetimeHours: true, runningSince: true, area: { select: { name: true } } } },
} as const;

/** Cron tick for one connection: schedule commands, then session sync. */
export async function syncLampSwitches(organizationId: string, connectionId: string, switches: SmartLifeSwitch[], now = new Date()) {
  const report = { commands: 0, sessions: 0 };
  const bindings = await db.smartLifeSwitchBinding.findMany({
    where: { connectionId, connection: { organizationId }, equipment: { area: { organizationId } } },
    select: bindingSelect,
  });
  if (bindings.length === 0) return report;
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  const timeZone = org?.timezone || "Europe/Moscow";
  const dayKey = orgTodayKey(timeZone, now);
  for (const binding of bindings) {
    const plug = switches.find((item) => item.entityId === binding.entityId);
    if (!plug) continue;
    if (lampCommandPending({ lastState: binding.lastState, lastStateAt: binding.lastStateAt, plugState: plug.state, plugTimestamp: plug.timestamp, now })) continue;
    let plugState = plug.state;
    let at = lampEventTime(plug.timestamp, now);
    const command = lampScheduleCommand({
      scheduleOn: binding.scheduleOn, scheduleMinutes: binding.scheduleMinutes, lastScheduledDay: binding.lastScheduledDay,
      dayKey, nowMinutes: localMinutes(timeZone, now), plugState,
    });
    if (command) {
      try {
        if (command === "on") {
          // Mark first: a failing command must not retry-loop the plug all window.
          await db.smartLifeSwitchBinding.updateMany({ where: { id: binding.id }, data: { lastScheduledDay: dayKey } });
        }
        if ((command === "on") !== (plugState === "on")) {
          const sent = await smartLifeBridge(organizationId, connectionId, "switch", undefined, { entityId: binding.entityId, on: command === "on" });
          if (sent.status === "connected") { plugState = command; at = now; report.commands++; }
        }
      } catch { /* Next tick re-reads the real plug state. */ }
    }
    await db.smartLifeSwitchBinding.updateMany({ where: { id: binding.id }, data: { lastState: plugState, lastStateAt: at } });
    if (await applyLampPlugState({ organizationId, timeZone, binding, plugState, at })) report.sessions++;
  }
  return report;
}

/** Manual button: switch the plug, then record the session for the person who pressed it. */
export async function commandLampPlug(params: { organizationId: string; bindingId: string; on: boolean; actorId: string }) {
  const binding = await db.smartLifeSwitchBinding.findFirst({
    where: { id: params.bindingId, connection: { organizationId: params.organizationId }, equipment: { area: { organizationId: params.organizationId } } },
    select: bindingSelect,
  });
  if (!binding) return { ok: false as const, code: "notFound" as const };
  const sent = await smartLifeBridge(params.organizationId, binding.connectionId, "switch", undefined, { entityId: binding.entityId, on: params.on });
  if (sent.status !== "connected") return { ok: false as const, code: "notConnected" as const };
  const org = await db.organization.findUnique({ where: { id: params.organizationId }, select: { timezone: true } });
  const now = new Date();
  const plugState = params.on ? "on" : "off";
  await db.smartLifeSwitchBinding.updateMany({ where: { id: binding.id }, data: { lastState: plugState, lastStateAt: now } });
  await applyLampPlugState({
    organizationId: params.organizationId, timeZone: org?.timezone || "Europe/Moscow",
    binding, plugState, at: now, actorId: params.actorId,
  });
  return { ok: true as const };
}
