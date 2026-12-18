import { NextResponse } from "next/server";

import { withAdvisoryTryLock } from "@/lib/advisory-lock";
import { checkCronSecret } from "@/lib/cron-auth";
import { billRentals } from "@/lib/equipment-rentals.server";
import { refreshOpenShipments, retryPaidShipments } from "@/lib/equipment-shipments.server";
import { checkSensorHealth, processKitReturns } from "@/lib/kit-devices.server";
import { recordCronRun } from "@/lib/platform-alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET/POST /api/cron/equipment-ops — оборудование ВИП (2026-12-18), раз в
 * 30 минут (scripts/install-equipment-ops-cron.sh ставит строку crontab):
 *  - статусы отправок, о которых СДЭК не сообщил вебхуком;
 *  - повтор накладных, которые не создались (СДЭК был недоступен);
 *  - датчики комплекта, которые молчат дольше 3 часов;
 *  - возврат комплекта после ВИП: срок, напоминания, штраф;
 *  - счета за аренду на следующий месяц.
 * Каждый шаг независим: сбой одного не останавливает остальные.
 */
async function handle(request: Request) {
  const cronAuth = checkCronSecret(request);
  if (cronAuth) return cronAuth;
  const outcome = await withAdvisoryTryLock("cron:equipment-ops", async () => {
    const result: Record<string, unknown> = {};
    const errors: string[] = [];
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        result[name] = await fn();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${name}: ${message}`);
        console.error(`[equipment-ops] ${name} failed`, error);
      }
    };
    await step("shipments", () => refreshOpenShipments());
    await step("retry", () => retryPaidShipments());
    await step("health", () => checkSensorHealth());
    await step("returns", () => processKitReturns());
    await step("rentals", () => billRentals());
    return { result, errors };
  }, { attempts: 1, timeoutMs: 600_000 });
  if (!outcome.acquired) return NextResponse.json({ ok: true, skipped: "locked" });
  const { result, errors } = outcome.value;
  await recordCronRun({ job: "equipment-ops", ok: errors.length === 0, error: errors.join("; ") || undefined });
  return NextResponse.json({ ok: errors.length === 0, ...result, errors }, { status: errors.length === 0 ? 200 : 500 });
}

export const GET = handle;
export const POST = handle;
