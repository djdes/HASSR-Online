import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkCronSecret } from "@/lib/cron-auth";
import { withAdvisoryTryLock } from "@/lib/advisory-lock";
import { smartLifeBridge } from "@/lib/smartlife-provider";
import { smartLifeTemperature } from "@/lib/smartlife-policy";
import { isColdSensorAutoFillEnabled } from "@/lib/cold-sensor-autofill.server";
import { hasPlanFeature } from "@/lib/billing.server";
import { lockedOrganizationIds } from "@/lib/org-trial.server";
import { syncLampSwitches } from "@/lib/smartlife-lamp.server";
import { POST as ingestReading } from "@/app/api/external/sensors/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = checkCronSecret(request);
  if (denied) return denied;
  const result = await withAdvisoryTryLock("smartlife:pull", async () => {
    const report = { connections: 0, samples: 0, entries: 0, skipped: 0, errors: 0, lampCommands: 0, lampSessions: 0 };
    const locked = await lockedOrganizationIds(new Date());
    // Platform cron intentionally enumerates tenants; every provider call and
    // downstream write below is narrowed to the connection's organization.
    const connections = await db.smartLifeConnection.findMany({
      where: { status: "connected" }, select: { id: true, organizationId: true },
    });
    for (const connection of connections) {
      const orgId = connection.organizationId;
      if (locked.has(orgId) || !await hasPlanFeature(orgId, "equipmentConnect")) { report.skipped++; continue; }
      try {
        const organizationRun = await withAdvisoryTryLock(`smartlife:org:${orgId}`, async () => {
          const { status, devices = [], switches = [] } = await smartLifeBridge(orgId, connection.id, "devices");
          if (status !== "connected") {
            if (status === "reauth") await db.smartLifeConnection.updateMany({ where: { id: connection.id, organizationId: orgId }, data: { status } });
            report.skipped++; return;
          }
          const enabled = await isColdSensorAutoFillEnabled(orgId);
          const bindings = await db.smartLifeSensorBinding.findMany({
            where: { connectionId: connection.id, connection: { organizationId: orgId }, equipment: { tuyaDeviceId: null, type: { in: ["fridge", "refrigerator", "freezer"] }, area: { organizationId: orgId } } },
          });
          let token: string | null = null;
          for (const binding of bindings) {
            const device = devices.find((item) => item.entityId === binding.entityId);
            const reading = device ? smartLifeTemperature(device) : null;
            if (!reading) { report.skipped++; continue; }
            const at = new Date(reading.timestamp);
            if (!binding.lastReadingAt || at > binding.lastReadingAt) {
              await db.smartLifeSensorBinding.updateMany({
                where: { id: binding.id, connection: { organizationId: orgId } },
                data: { lastReadingAt: at, lastValue: reading.value },
              });
              if (!enabled) await db.equipmentSensorMapping.updateMany({
                where: { equipmentId: binding.equipmentId, readingType: "temperature", equipment: { area: { organizationId: orgId } } },
                data: { lastReadingAt: at, lastValue: String(reading.value) },
              });
              report.samples++;
            }
            if (!enabled || (binding.lastWrittenAt && at <= binding.lastWrittenAt)) { report.skipped++; continue; }
            // Use the existing per-org ingestion ACL, point routing, slot selection,
            // responsible signer and incident deduplication; never the shared sensor key.
            if (!token) {
              let org = await db.organization.findUniqueOrThrow({ where: { id: orgId }, select: { externalApiToken: true } });
              if (!org.externalApiToken) {
                await db.organization.updateMany({ where: { id: orgId, externalApiToken: null }, data: { externalApiToken: randomBytes(32).toString("base64url") } });
                org = await db.organization.findUniqueOrThrow({ where: { id: orgId }, select: { externalApiToken: true } });
              }
              token = org.externalApiToken;
            }
            const response = await ingestReading(new Request("http://localhost/api/external/sensors", {
              method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
              body: JSON.stringify({ equipmentId: binding.equipmentId, type: "temperature", ...reading }),
            }));
            if (!response.ok) { report.errors++; continue; }
            const receipt = await response.json();
            // No active journal or eligible signer: retain the sample for retry.
            if (receipt.entriesWritten > 0) {
              await db.smartLifeSensorBinding.updateMany({
                where: { id: binding.id, connection: { organizationId: orgId } }, data: { lastWrittenAt: at },
              });
              report.entries += receipt.entriesWritten;
            } else report.skipped++;
          }
          // Germicidal lamp plugs: a failure here must not block temperature sync.
          try {
            const lamps = await syncLampSwitches(orgId, connection.id, switches);
            report.lampCommands += lamps.commands; report.lampSessions += lamps.sessions;
          } catch { report.errors++; }
          await db.smartLifeConnection.updateMany({ where: { id: connection.id, organizationId: orgId }, data: { lastSyncAt: new Date() } });
          report.connections++;
        }, { attempts: 1, timeoutMs: 150_000 });
        if (!organizationRun.acquired) report.skipped++;
      } catch { report.errors++; }
    }
    return report;
  }, { attempts: 1, timeoutMs: 180_000 });
  return NextResponse.json(result.acquired ? result.value : { skipped: "already_running" });
}

export const POST = GET;
