import {createHash} from "node:crypto";
import { withDirectory } from "@/lib/imports/directory";
import { canManageWorkspace } from "@/lib/role-access";
import { isPointScoped } from "@/lib/point-scope";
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
  status:z.enum(["all","active","new","dismissed","linkOnly"]).default("active"),
  name:z.string().max(200).default(""),
  position:z.string().max(200).default(""),
  version:z.string().optional(),
  confirmDismiss:z.boolean().default(false),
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
  if(!canManageWorkspace(session.user)||isPointScoped(session.user)) return NextResponse.json({ok:false},{status:403});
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

  const changed=new Error("preview changed");
  let version="";
  try {
    const creds = JSON.parse(decryptSecret(row.credentialsEnc)) as IikoStoredCredentials;
    const serverUrl = await assertPublicServerUrl(creds.serverUrl);
    const { employees, roles } = await createIikoClient({ ...creds, serverUrl }).withSession(async s=>{const iiko=withDirectory(s,organizationId,row.credentialsEnc,mode==="apply");return {
      // По очереди: одна сессия iiko — один запрос за раз.
      employees: await iiko.employees(),
      roles: await iiko.roles(),
    };});
    const input = iikoEmployeesToHr(employees, roles, positions);
    const selected = input.employees.filter(e=>
        (parsed.data.status==="all" || Boolean(e.archived)===(parsed.data.status==="dismissed")) &&
        e.fullName.toLowerCase().includes(parsed.data.name.trim().toLowerCase()) &&
        (!parsed.data.position.trim() || e.position?.toLowerCase().includes(parsed.data.position.trim().toLowerCase()))).sort((a,b)=>a.externalId.localeCompare(b.externalId));
    const result = await runHrSync({
      organizationId,
      employees:selected,roster:input.employees,
      only:parsed.data.status==="new"?"hire":parsed.data.status==="linkOnly"?"link":undefined,
      verifyPlan(actions){
        version=createHash("sha256").update(JSON.stringify([organizationId,session.user.id,actions])).digest("hex");
        if(mode==="apply" && (parsed.data.version!==version || (!parsed.data.confirmDismiss && actions.some(a=>a.kind==="dismiss"))))throw changed;
      },
      mode,
      defaultPositionId: defaultPositionId ?? null,
      actor: { id: session.user.id, name: session.user.name ?? null },
      source: "iiko",
    });
    return NextResponse.json({ ...result,version, unmatchedRoles: parsed.data.status==="linkOnly"?[]:input.unmatchedRoles, total:["new","linkOnly"].includes(parsed.data.status)?result.actions.length:selected.length });
  } catch (error) {
    if(error===changed)return NextResponse.json({ok:false},{status:409});
    if (error instanceof IikoError || error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
