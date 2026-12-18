import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit-helper";
import { requireRoot } from "@/lib/auth-helpers";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { applyGglAutomationToggle, GGL_AUTOMATIONS, type GglAutomationId } from "@/lib/seo/gogetlinks-automation";
import {
  readGglAutomationRuns,
  readGglAutomationSettings,
  writeGglAutomationSettings,
} from "@/lib/seo/gogetlinks-automation.server";
import { readGglAutopilotState } from "@/lib/seo/gogetlinks-autopilot.server";
import { resolveGglActorFromSession } from "@/lib/seo/gogetlinks-orders.server";
import { readGglAutoAccept } from "@/lib/seo/gogetlinks-watch-settings.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const platformOrgId = () => process.env.PLATFORM_ORG_ID?.trim() || "platform";
const IDS = GGL_AUTOMATIONS.map((a) => a.id) as [GglAutomationId, ...GglAutomationId[]];

const patchSchema = z
  .object({
    paused: z.boolean().optional(),
    id: z.enum(IDS).optional(),
    on: z.boolean().optional(),
  })
  .refine((v) => v.paused !== undefined || (v.id !== undefined && v.on !== undefined), { message: "Нечего сохранять" });

async function snapshot() {
  const [settings, runs, autopilot, autoAccept] = await Promise.all([
    readGglAutomationSettings(),
    readGglAutomationRuns(),
    readGglAutopilotState(),
    readGglAutoAccept(),
  ]);
  const scheduled = Object.values(autopilot.slots).filter((s) => s.status === "scheduled").length;
  return { settings, runs, autopilot: { config: autopilot.config, scheduled }, autoAccept };
}

/** GET /api/root/gogetlinks/automation — switches, last runs, autopilot and auto-accept state. */
export async function GET() {
  await requireRoot();
  return NextResponse.json(await snapshot(), { headers: { "Cache-Control": "no-store" } });
}

/**
 * PATCH — anyone with access may pause or switch a step off (it only stops actions);
 * resuming or switching on is for platform administrators.
 */
export async function PATCH(request: Request) {
  const session = await requireRoot();
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректный запрос" }, { status: 400 });
  }
  const patch = parsed.data;
  const enabling = patch.paused === false || patch.on === true;
  const actor = await resolveGglActorFromSession(session);
  if (enabling && !isPlatformAdministrator(actor)) {
    return NextResponse.json({ error: "Включать автоматику может только администратор платформы" }, { status: 403 });
  }
  const current = await readGglAutomationSettings();
  const next = applyGglAutomationToggle(current, patch, actor.name, new Date());
  await writeGglAutomationSettings(next);
  await audit({
    orgId: platformOrgId(),
    action: patch.paused !== undefined ? (patch.paused ? "ggl.automation.pause" : "ggl.automation.resume") : "ggl.automation.toggle",
    entity: "PlatformSetting",
    entityId: "ggl:automation",
    actor: { id: actor.id, name: actor.name },
    details: { ...patch },
  }).catch(() => null);
  return NextResponse.json(await snapshot());
}
