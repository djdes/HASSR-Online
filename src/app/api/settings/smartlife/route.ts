import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import QRCode from "qrcode";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isSmartLifeAccountAction, smartLifeAccess } from "@/lib/smartlife-access";
import { objectVisibleToSession } from "@/lib/point-objects.server";
import { checkPlanFeature, limitResponse } from "@/lib/billing.server";
import { smartLifeBridge, SmartLifeProviderError } from "@/lib/smartlife-provider";
import { lampDisplayState, smartLifeQrExpired, smartLifeTemperature, validLampSchedule } from "@/lib/smartlife-policy";
import { commandLampPlug } from "@/lib/smartlife-lamp.server";
import { isUvLampEquipment } from "@/lib/uv-lamp";
import { withAdvisoryTryLock } from "@/lib/advisory-lock";
import { recordAuditLog } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const code = z.string().trim().regex(/^[A-Za-z0-9]{4,80}$/);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), userCode: code, label: z.string().trim().min(1).max(80), connectionId: id.optional() }),
  z.object({ action: z.literal("confirm"), connectionId: id }),
  z.object({ action: z.literal("bind"), connectionId: id, equipmentId: id, entityId: z.string().regex(/^sensor\.[a-z0-9_]+$/).max(255) }),
  z.object({ action: z.literal("unbind"), connectionId: id, bindingId: id }),
  z.object({ action: z.literal("disconnect"), connectionId: id }),
  z.object({ action: z.literal("bindLamp"), connectionId: id, equipmentId: id, entityId: z.string().regex(/^switch\.[a-z0-9_]+$/).max(255) }),
  z.object({ action: z.literal("unbindLamp"), connectionId: id, bindingId: id }),
  z.object({ action: z.literal("lampSchedule"), connectionId: id, bindingId: id,
    scheduleOn: z.string().nullable(), scheduleMinutes: z.number().int().nullable() }),
  z.object({ action: z.literal("lampPower"), connectionId: id, bindingId: id, on: z.boolean() }),
]);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Этап 3: смотреть и привязывать — руководство, которое ведёт кабинет (не
 * наблюдатель, не контроль-группа, не руководитель точки); подключить и
 * отключить аккаунт — «Администратор» (`smartLifeAccess`).
 */
async function actor() {
  const session = await getServerSession(authOptions);
  if (!session) return null;
  const access = smartLifeAccess(session.user);
  if (!access.manage) return null;
  return { session, organizationId: getActiveOrgId(session), canConnect: access.connect };
}

async function serializeState(organizationId: string, connectionId: string) {
  const state = await smartLifeBridge(organizationId, connectionId, "status");
  // Keep authenticated accounts eligible for cron retries during outages, but
  // never leave a failed initial attempt permanently labelled "preparing".
  await db.smartLifeConnection.updateMany({
      where: { id: connectionId, organizationId, ...(state.status === "unavailable"
        ? { status: { in: ["preparing", "qr", "invalid_code", "expired"] } } : {}) },
      data: { status: state.status, qrExpiresAt: state.expiresAt ? new Date(state.expiresAt) : null },
  });
  return {
    status: state.status, expiresAt: state.expiresAt,
    qrDataUrl: state.qrPayload ? await QRCode.toDataURL(state.qrPayload, { width: 280, margin: 3, errorCorrectionLevel: "Q" }) : undefined,
  };
}

async function removeBindings(organizationId: string, connectionId: string, bindingId?: string) {
  await db.$transaction(async (tx) => {
    const where = { connectionId, connection: { organizationId }, ...(bindingId ? { id: bindingId } : {}) };
    const bindings = await tx.smartLifeSensorBinding.findMany({ where });
    for (const binding of bindings) {
      if (binding.sensorMappingId) await tx.equipmentSensorMapping.deleteMany({
        where: { id: binding.sensorMappingId, equipmentId: binding.equipmentId, equipment: { area: { organizationId } } },
      });
    }
    await tx.smartLifeSensorBinding.deleteMany({ where });
  });
}

export async function GET(request: Request) {
  const t = await getTranslations("smartLife");
  const a = await actor();
  if (!a) return json({ error: t("errors.permission") }, 403);
  try {
    if (new URL(request.url).searchParams.get("plugs")) {
      // Lamp card: every plug of every connected account, with its lamp binding.
      const feature = await checkPlanFeature(a.organizationId, "equipmentConnect", "smartlife:read");
      if (!feature.ok) return limitResponse(feature);
      const connected = await db.smartLifeConnection.findMany({
        where: { organizationId: a.organizationId, status: "connected" },
        select: { id: true, switches: { select: { id: true, entityId: true, equipmentId: true, scheduleOn: true, scheduleMinutes: true, lastState: true, lastStateAt: true } } },
      });
      const plugs = [];
      for (const connection of connected) {
        const { switches = [] } = await smartLifeBridge(a.organizationId, connection.id, "devices").catch(() => ({ switches: [] }));
        for (const plug of switches) {
          const binding = connection.switches.find((item) => item.entityId === plug.entityId);
          plugs.push({
            connectionId: connection.id, entityId: plug.entityId, name: plug.name,
            state: binding ? lampDisplayState({ lastState: binding.lastState, lastStateAt: binding.lastStateAt, plugState: plug.state, plugTimestamp: plug.timestamp }) : plug.state,
            binding: binding ? { id: binding.id, equipmentId: binding.equipmentId, scheduleOn: binding.scheduleOn, scheduleMinutes: binding.scheduleMinutes } : null,
          });
        }
      }
      return json({ plugs });
    }
    const connectionId = new URL(request.url).searchParams.get("connectionId");
    if (connectionId) {
      const connection = await db.smartLifeConnection.findFirst({ where: { id: connectionId, organizationId: a.organizationId } });
      if (!connection) return json({ error: t("errors.notFound") }, 404);
      const feature = await checkPlanFeature(a.organizationId, "equipmentConnect", "smartlife:read");
      if (!feature.ok) return limitResponse(feature);
      const state = await serializeState(a.organizationId, connection.id);
      const listed = state.status === "connected" ? await smartLifeBridge(a.organizationId, connection.id, "devices") : null;
      return json({ ...state, devices: listed?.devices ?? [], switches: listed?.switches ?? [] });
    }
    const connections = await db.smartLifeConnection.findMany({
      where: { organizationId: a.organizationId }, orderBy: { createdAt: "desc" },
      select: { id: true, label: true, status: true, lastSyncAt: true, bindings: {
        select: { id: true, entityId: true, equipmentId: true, lastReadingAt: true, lastValue: true },
      }, switches: {
        select: { id: true, entityId: true, equipmentId: true, scheduleOn: true, scheduleMinutes: true, lastState: true, lastStateAt: true },
      } },
    });
    return json({ connections });
  } catch {
    return json({ error: t("errors.unavailable"), code: "unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  const t = await getTranslations("smartLife");
  const a = await actor();
  if (!a) return json({ error: t("errors.permission") }, 403);
  let action: z.infer<typeof actionSchema>;
  try { action = actionSchema.parse(await request.json()); }
  catch { return json({ error: t("errors.invalid") }, 400); }
  // Учётные данные организации — до любых обращений к провайдеру.
  if (isSmartLifeAccountAction(action.action) && !a.canConnect) return json({ error: t("errors.permission") }, 403);
  let startingConnectionId: string | undefined;
  try {
    const outcome = await withAdvisoryTryLock(`smartlife:org:${a.organizationId}`, async () => {
      const audit = (event: string, connectionId: string, details?: Record<string, unknown>) => recordAuditLog({
        request, session: a.session, organizationId: a.organizationId,
        action: `smartlife.${event}`, entity: "smartlife_connection", entityId: connectionId, details,
      });
      // Resolve ownership before any provider call, including expired and deleted IDs.
      const connection = "connectionId" in action && action.connectionId
        ? await db.smartLifeConnection.findFirst({ where: { id: action.connectionId, organizationId: a.organizationId } }) : null;
      if ("connectionId" in action && action.connectionId && !connection) return json({ error: t("errors.notFound") }, 404);
      if (action.action === "disconnect") {
        // Revoke upstream first; don't falsely report successful disconnection on an outage.
        await smartLifeBridge(a.organizationId, connection!.id, "disconnect");
        await removeBindings(a.organizationId, connection!.id);
        await db.smartLifeSwitchBinding.deleteMany({ where: { connectionId: connection!.id, connection: { organizationId: a.organizationId } } });
        await db.smartLifeSwitchBinding.deleteMany({ where: { connectionId: connection!.id, connection: { organizationId: a.organizationId } } });
        await db.smartLifeConnection.updateMany({ where: { id: connection!.id, organizationId: a.organizationId }, data: { status: "disconnected", qrExpiresAt: null } });
        await audit("disconnect", connection!.id);
        return json({ ok: true });
      }
      if (action.action === "unbind") {
        const binding = await db.smartLifeSensorBinding.findFirst({
          where: { id: action.bindingId, connectionId: connection!.id, connection: { organizationId: a.organizationId } },
        });
        if (!binding) return json({ error: t("errors.notFound") }, 404);
        await removeBindings(a.organizationId, connection!.id, binding.id);
        await audit("unbind", connection!.id, { equipmentId: binding.equipmentId });
        return json({ ok: true });
      }
      if (action.action === "unbindLamp") {
        const removed = await db.smartLifeSwitchBinding.deleteMany({
          where: { id: action.bindingId, connectionId: connection!.id, connection: { organizationId: a.organizationId } },
        });
        if (!removed.count) return json({ error: t("errors.notFound") }, 404);
        await audit("unbindLamp", connection!.id, { bindingId: action.bindingId });
        return json({ ok: true });
      }
      const feature = await checkPlanFeature(a.organizationId, "equipmentConnect", "smartlife");
      if (!feature.ok) return limitResponse(feature);
      if (action.action === "lampSchedule") {
        const off = action.scheduleOn === null || action.scheduleMinutes === null;
        if (!off && !validLampSchedule(action.scheduleOn!, action.scheduleMinutes!)) return json({ error: t("errors.invalid") }, 400);
        const updated = await db.smartLifeSwitchBinding.updateMany({
          where: { id: action.bindingId, connectionId: connection!.id, connection: { organizationId: a.organizationId } },
          data: off ? { scheduleOn: null, scheduleMinutes: null } : { scheduleOn: action.scheduleOn, scheduleMinutes: action.scheduleMinutes },
        });
        if (!updated.count) return json({ error: t("errors.notFound") }, 404);
        await audit("lampSchedule", connection!.id, { bindingId: action.bindingId, scheduleOn: action.scheduleOn, scheduleMinutes: action.scheduleMinutes });
        return json({ ok: true });
      }
      if (action.action === "lampPower") {
        if (connection!.status !== "connected") return json({ error: t("errors.notConnected") }, 409);
        const result = await commandLampPlug({ organizationId: a.organizationId, bindingId: action.bindingId, on: action.on, actorId: a.session.user.id });
        if (!result.ok) return json({ error: t(`errors.${result.code}`) }, result.code === "notFound" ? 404 : 409);
        await audit("lampPower", connection!.id, { bindingId: action.bindingId, on: action.on });
        return json({ ok: true });
      }
      if (action.action === "bindLamp") {
        if (connection!.status !== "connected") return json({ error: t("errors.notConnected") }, 409);
        const lamp = await db.equipment.findFirst({ where: { id: action.equipmentId, area: { organizationId: a.organizationId } }, include: { area: true } });
        if (!lamp || !await objectVisibleToSession(a.session, lamp.area.buildingId)) return json({ error: t("errors.notFound") }, 404);
        if (!isUvLampEquipment(lamp)) return json({ error: t("errors.invalid") }, 400);
        const { switches = [] } = await smartLifeBridge(a.organizationId, connection!.id, "devices");
        const plug = switches.find((item) => item.entityId === action.entityId);
        if (!plug) return json({ error: t("errors.notFound") }, 404);
        await db.smartLifeSwitchBinding.create({ data: {
          connectionId: connection!.id, equipmentId: lamp.id, entityId: plug.entityId, createdById: a.session.user.id,
          lastState: plug.state, lastStateAt: new Date(),
        } });
        await audit("bindLamp", connection!.id, { equipmentId: lamp.id, entityId: plug.entityId });
        return json({ ok: true });
      }
      if (action.action === "start") {
      if (connection && ["connected", "reauth"].includes(connection.status)) return json({ error: connection.status === "reauth" ? t("reauthHint") : t("errors.alreadyConnected") }, 409);
        const count = await db.smartLifeConnection.count({ where: { organizationId: a.organizationId, status: { not: "disconnected" } } });
        if (!connection && count >= 10) return json({ error: t("errors.limit") }, 409);
        const record = connection ?? await db.smartLifeConnection.create({ data: { organizationId: a.organizationId, label: action.label } });
      startingConnectionId = record.id;
        await smartLifeBridge(a.organizationId, record.id, "start", action.userCode);
        await audit("start", record.id);
        return json({ connectionId: record.id, ...await serializeState(a.organizationId, record.id) });
      }
      if (action.action === "confirm") {
        if (smartLifeQrExpired(connection!.qrExpiresAt)) return json({ error: t("errors.expired"), code: "expired" }, 410);
        const result = await smartLifeBridge(a.organizationId, connection!.id, "confirm");
        await db.smartLifeConnection.updateMany({ where: { id: connection!.id, organizationId: a.organizationId }, data: { status: result.status } });
        if (result.status === "connected") await audit("connected", connection!.id);
        return json(await serializeState(a.organizationId, connection!.id));
      }
      if (connection!.status !== "connected") return json({ error: t("errors.notConnected") }, 409);
      const equipment = await db.equipment.findFirst({ where: { id: action.equipmentId, area: { organizationId: a.organizationId } }, include: { area: true } });
      if (!equipment || !await objectVisibleToSession(a.session, equipment.area.buildingId)) return json({ error: t("errors.notFound") }, 404);
      if (isUvLampEquipment(equipment) || !["fridge", "refrigerator", "freezer"].includes(equipment.type)) return json({ error: t("errors.invalid") }, 400);
      if (equipment.tuyaDeviceId) return json({ error: t("errors.legacyConflict") }, 409);
      const { devices = [] } = await smartLifeBridge(a.organizationId, connection!.id, "devices");
      const device = devices.find((device) => device.entityId === action.entityId);
      if (!device) return json({ error: t("errors.notFound") }, 404);
      const reading = smartLifeTemperature(device);
      const snapshot = reading ? { lastReadingAt: new Date(reading.timestamp), lastValue: reading.value } : {};
      await db.$transaction(async (tx) => {
        const template = await tx.journalTemplate.findUniqueOrThrow({ where: { code: "cold_equipment_control" }, select: { id: true } });
        const key = { equipmentId: equipment.id, templateId: template.id, fieldKey: "temperature" };
        const existing = await tx.equipmentSensorMapping.findUnique({ where: { equipmentId_templateId_fieldKey: key } });
        const mapping = existing ?? await tx.equipmentSensorMapping.create({ data: { ...key, readingType: "temperature",
          ...(reading ? { lastReadingAt: new Date(reading.timestamp), lastValue: String(reading.value) } : {}),
        } });
        await tx.smartLifeSensorBinding.create({ data: {
          connectionId: connection!.id, equipmentId: equipment.id, entityId: action.entityId,
          sensorMappingId: existing ? null : mapping.id,
          ...snapshot,
        } });
      });
      await audit("bind", connection!.id, { equipmentId: equipment.id, entityId: action.entityId });
      return json({ ok: true });
    }, { attempts: 1, timeoutMs: 150_000 });
    return outcome.acquired ? outcome.value : json({ error: t("errors.pending") }, 409);
  } catch (error) {
    if (startingConnectionId) await db.smartLifeConnection.updateMany({
      where: { id: startingConnectionId, organizationId: a.organizationId, status: { in: ["preparing", "expired", "unavailable", "disconnected", "invalid_code"] } },
      data: { status: "unavailable" },
    }).catch(() => {});
    const retry = startingConnectionId ? { connectionId: startingConnectionId } : {};
    if (error instanceof SmartLifeProviderError) return json({ error: t(`errors.${error.code}`), code: error.code, ...retry }, error.code === "expired" ? 410 : 503);
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return json({ error: t("errors.bindingConflict") }, 409);
    return json({ error: t("errors.unavailable"), ...retry }, 503);
  }
}
