import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit-helper";
import { requireRoot } from "@/lib/auth-helpers";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { resolveGglActorFromSession } from "@/lib/seo/gogetlinks-orders.server";
import {
  readGglAutoAccept,
  readGglDonorBlacklist,
  removeGglDonorFromBlacklist,
  writeGglAutoAccept,
} from "@/lib/seo/gogetlinks-watch-settings.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const platformOrgId = () => process.env.PLATFORM_ORG_ID?.trim() || "platform";

const patchSchema = z
  .object({
    autoAccept: z.boolean().optional(),
    removeDomain: z.string().trim().min(1).max(253).optional(),
  })
  .refine(value => value.autoAccept !== undefined || value.removeDomain !== undefined, {
    message: "Нечего сохранять",
  });

async function snapshot() {
  const [autoAccept, blacklist] = await Promise.all([readGglAutoAccept(), readGglDonorBlacklist()]);
  return { autoAccept, blacklist };
}

/** GET /api/root/gogetlinks/watch — auto-accept toggle and donor blacklist. */
export async function GET() {
  await requireRoot();
  return NextResponse.json(await snapshot(), { headers: { "Cache-Control": "no-store" } });
}

/** PATCH /api/root/gogetlinks/watch — platform administrators only. */
export async function PATCH(request: Request) {
  const session = await requireRoot();
  const actor = await resolveGglActorFromSession(session);
  if (!isPlatformAdministrator(actor)) {
    return NextResponse.json({ error: "Менять настройки автоприёмки может только администратор платформы" }, { status: 403 });
  }
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные параметры" }, { status: 400 });
  }
  const actorInfo = { id: actor.id, name: actor.name };
  if (parsed.data.autoAccept !== undefined) {
    await writeGglAutoAccept(parsed.data.autoAccept);
    await audit({
      orgId: platformOrgId(), action: "ggl.settings.auto_accept", entity: "PlatformSetting",
      entityId: "ggl:auto-accept-placements", actor: actorInfo, details: { enabled: parsed.data.autoAccept },
    });
  }
  if (parsed.data.removeDomain !== undefined) {
    const removed = await removeGglDonorFromBlacklist(parsed.data.removeDomain);
    if (removed) {
      await audit({
        orgId: platformOrgId(), action: "ggl.donor_blacklist.remove", entity: "PlatformSetting",
        entityId: "ggl:donor-blacklist", actor: actorInfo, details: { domain: parsed.data.removeDomain },
      });
    }
  }
  return NextResponse.json(await snapshot());
}
