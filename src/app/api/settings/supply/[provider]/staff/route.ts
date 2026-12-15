import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { runHrSync } from "@/lib/hr1c/sync.server";
import { decryptSecret } from "@/lib/integration-crypto";
import type { IikoStoredCredentials } from "@/lib/supply/connections";
import { guardSupply } from "@/lib/supply/guard.server";
import { createIikoClient, IikoError } from "@/lib/supply/iiko";
import { iikoEmployeesToHr } from "@/lib/supply/iiko-staff";
import { assertPublicServerUrl, UnsafeUrlError } from "@/lib/supply/safe-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const bodySchema = z.object({
  mode: z.enum(["preview", "apply"]).default("preview"),
  /** Должность для тех, чью должность iiko не нашли в WeSetup. */
  defaultPositionId: z.string().min(1).max(100).nullish(),
});

/**
 * POST /api/settings/supply/iiko/staff { mode, defaultPositionId } —
 * сотрудники из iiko (2026-12-15): «Проверить» показывает, кого примем,
 * свяжем, обновим и уволим; «Применить» делает то же по-настоящему —
 * тем же путём, что синхронизация с 1С:ЗУП (лимит тарифа, доступы по
 * должности, увольнение с передачей задач).
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { session, organizationId, denied } = await guardSupply();
  if (denied) return denied;
  if ((await params).provider !== "iiko") {
    return NextResponse.json({ error: "Сотрудников забираем только из iiko" }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  const { mode, defaultPositionId } = parsed.data;

  const [row, positions] = await Promise.all([
    db.supplyConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: "iiko" } },
      select: { credentialsEnc: true },
    }),
    db.jobPosition.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]);
  if (!row) return NextResponse.json({ error: "Сначала подключите iiko" }, { status: 400 });
  if (defaultPositionId && !positions.some((position) => position.id === defaultPositionId)) {
    return NextResponse.json({ error: "Такой должности нет в организации" }, { status: 400 });
  }

  try {
    const creds = JSON.parse(decryptSecret(row.credentialsEnc)) as IikoStoredCredentials;
    const serverUrl = await assertPublicServerUrl(creds.serverUrl);
    const { employees, roles } = await createIikoClient({ ...creds, serverUrl }).withSession(async (iiko) => ({
      // По очереди: одна сессия iiko — один запрос за раз.
      employees: await iiko.employees(),
      roles: await iiko.roles(),
    }));
    const input = iikoEmployeesToHr(employees, roles, positions);
    const result = await runHrSync({
      organizationId,
      employees: input.employees,
      mode,
      defaultPositionId: defaultPositionId ?? null,
      actor: { id: session.user.id, name: session.user.name ?? null },
      source: "iiko",
    });
    return NextResponse.json({ ...result, unmatchedRoles: input.unmatchedRoles, total: input.employees.length });
  } catch (error) {
    if (error instanceof IikoError || error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
