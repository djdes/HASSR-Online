import { NextResponse } from "next/server";
import { effectiveJournalSlots } from "@/lib/journal-responsibles-points";

import { deliverableEmail, notifyCoreJournalRecipients } from "@/lib/core-journal-keepers";
import { checkCronSecret } from "@/lib/cron-auth";
import { db } from "@/lib/db";
import { escapeHtml } from "@/lib/html-escape";
import { getPrimarySlotId } from "@/lib/journal-responsible-schemas";
import { filterRecipientsByPlace } from "@/lib/place-recipients";
import { syncAllPointDocumentRows } from "@/lib/point-document-rows-sync";
import { syncAllUvDocumentPoints } from "@/lib/uv-document-points";
import { UV_LAMP_RUNTIME_TEMPLATE_CODE } from "@/lib/uv-lamp-runtime-document";
import { silencedOrganizationIds } from "@/lib/org-trial.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FORGOTTEN_AFTER_MS = 12 * 60 * 60 * 1000;

/**
 * GET|POST /api/cron/uv-lamp-running?secret=… — раз в час (2026-09-22).
 * УФ-лампа «включена» дольше 12 часов — вероятно, забыли нажать «Я
 * выключил». Ответственному журнала УФ-ламп (или руководству) —
 * напоминание, по разу на каждое включение. Сами сеансы не закрываем:
 * настоящее время выключения знает только человек.
 */
async function handle(request: Request) {
  const denied = checkCronSecret(request);
  if (denied) return denied;
  // Журналы ламп — на точках их цехов (2026-10-30): старые документы без
  // точки висели во всех точках. Раз в час по всем организациям.
  const movedDocuments = await syncAllUvDocumentPoints().catch((error) => {
    console.warn("[uv-document-points]", error);
    return 0;
  });
  // Там же — документы точек без оборудования и помещений других точек.
  const trimmedPointDocuments = await syncAllPointDocumentRows().catch((error) => {
    console.warn("[point-document-rows]", error);
    return 0;
  });
  const lamps = await db.equipment.findMany({
    where: { runningSince: { lt: new Date(Date.now() - FORGOTTEN_AFTER_MS) } },
    select: { id: true, name: true, runningSince: true, area: { select: { organizationId: true, buildingId: true } } },
  });
  let notified = 0;
  const locked = await silencedOrganizationIds();
  for (const lamp of lamps) {
    const organizationId = lamp.area.organizationId;
    // Закрытая после своих 14 дней организация — задач и напоминаний не получает (org-trial.server.ts).
    if (locked.has(organizationId)) continue;
    // Ответственный журнала УФ-ламп на точке цеха лампы (2026-10-31).
    const slots = await effectiveJournalSlots(organizationId, lamp.area.buildingId, UV_LAMP_RUNTIME_TEMPLATE_CODE);
    const responsibleId = slots[getPrimarySlotId(UV_LAMP_RUNTIME_TEMPLATE_CODE)] ?? null;
    const select = { id: true, name: true, email: true, contactEmail: true, buildingIds: true } as const;
    const users = responsibleId
      ? await db.user.findMany({ where: { id: responsibleId, organizationId, isActive: true }, select })
      : // Без ответственного — руководство точки лампы и офис, не вся сеть (2026-11-01).
        await filterRecipientsByPlace(
          organizationId,
          await db.user.findMany({
            where: { organizationId, isActive: true, archivedAt: null, isRoot: false, role: { in: ["manager", "head_chef", "owner", "technologist"] } },
            select,
          }),
          lamp.area.buildingId,
        );
    const dedupeKey = `uv-lamp-running:${lamp.id}:${lamp.runningSince?.toISOString() ?? ""}`;
    const already = await db.notification.findFirst({ where: { organizationId, dedupeKey }, select: { id: true } });
    if (already) continue;
    const hours = Math.floor((Date.now() - (lamp.runningSince?.getTime() ?? Date.now())) / 3_600_000);
    const title = `${lamp.name}: облучатель включён уже ${hours} ч — не забыли выключить?`;
    await notifyCoreJournalRecipients({
      organizationId,
      recipients: users.map((user) => ({ id: user.id, name: user.name, email: deliverableEmail(user) })),
      kind: "uv-lamp-running",
      // Один раз на каждое включение.
      dedupeKey,
      title,
      items: [{ id: lamp.id, label: lamp.name, hint: `включён ${hours} ч` }],
      linkHref: "/settings/equipment",
      linkLabel: "Открыть оборудование",
      telegramText: `💡 ${title}\nЕсли облучатель выключен — нажмите «Я выключил» на наклейке лампы, время можно поправить в журнале.`,
      emailSubject: title,
      emailHeading: "Не забудьте выключить лампу",
      emailBodyHtml: `<p>${escapeHtml(lamp.name)}: облучатель включён уже ${hours} ч.</p><p>Если облучатель уже выключен — нажмите «Я выключил» на наклейке лампы; фактическое время можно поправить в журнале учёта работы.</p>`,
    }).catch(() => null);
    notified += 1;
  }
  return NextResponse.json({ ok: true, lamps: lamps.length, notified, movedDocuments, trimmedPointDocuments });
}

export const GET = handle;
export const POST = handle;
