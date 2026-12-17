import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit-helper";
import { requireRoot } from "@/lib/auth-helpers";
import { isPlatformAdministrator } from "@/lib/platform-access";
import {
  cancelGglAutopilotSlot,
  readGglAutopilotState,
  saveGglAutopilotConfig,
} from "@/lib/seo/gogetlinks-autopilot.server";
import { resolveGglActorFromSession } from "@/lib/seo/gogetlinks-orders.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PLATFORM_ORG_ID = (): string => process.env.PLATFORM_ORG_ID?.trim() || "platform";

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  monthlyBudgetRub: z.number().int().min(0).max(10_000_000).optional(),
  maxPriceRub: z.number().int().min(0).max(1_000_000).optional(),
  maxPerDay: z.number().int().min(1).max(20).optional(),
  delayHours: z.number().int().min(0).max(72).optional(),
});

const postSchema = z.object({ action: z.literal("cancel"), slotId: z.string().trim().min(1).max(64) });

export async function GET() {
  await requireRoot();
  const { config, slots } = await readGglAutopilotState();
  return NextResponse.json({ config, slots });
}

/** Turning autopilot on or changing its limits is a spend decision: administrators only. */
export async function PATCH(request: Request) {
  const session = await requireRoot();
  const actor = await resolveGglActorFromSession(session);
  if (!isPlatformAdministrator(actor)) {
    return NextResponse.json({ error: "Менять автопилот может только администратор платформы" }, { status: 403 });
  }
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные настройки" }, { status: 400 });
  }
  const next = parsed.data;
  if (next.enabled) {
    const current = (await readGglAutopilotState()).config;
    const budget = next.monthlyBudgetRub ?? current.monthlyBudgetRub;
    const maxPrice = next.maxPriceRub ?? current.maxPriceRub;
    if (budget <= 0 || maxPrice <= 0) {
      return NextResponse.json({ error: "Укажите бюджет на месяц и максимальную цену ссылки" }, { status: 400 });
    }
  }
  const config = await saveGglAutopilotConfig(next, actor);
  await audit({
    orgId: PLATFORM_ORG_ID(),
    action: "ggl.autopilot.update",
    entity: "PlatformSetting",
    entityId: "ggl:autopilot",
    actor: { id: actor.id, name: actor.name },
    details: { ...next },
  }).catch(() => null);
  return NextResponse.json({ config });
}

/** Cancelling a scheduled purchase only prevents spend, so any root SEO viewer may do it. */
export async function POST(request: Request) {
  const session = await requireRoot();
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  await cancelGglAutopilotSlot(parsed.data.slotId);
  await audit({
    orgId: PLATFORM_ORG_ID(),
    action: "ggl.autopilot.cancel",
    entity: "GglPlannedSlot",
    entityId: parsed.data.slotId,
    actor: { id: session.user.id, name: session.user.name?.trim() || "root" },
    details: {},
  }).catch(() => null);
  return NextResponse.json({ ok: true });
}
