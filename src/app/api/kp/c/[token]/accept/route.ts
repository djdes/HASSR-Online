import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import { hasPlatformPanel } from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { acceptProposal } from "@/lib/proposal/accept.server";
import { INDIVIDUAL_FROM_MAX } from "@/lib/proposal/individual";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const OBJECTS_ERROR = `Сколько объектов подключаете — целое число от 1 до ${INDIVIDUAL_FROM_MAX}`;
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

const schema = z.object({
  objects: z.number({ error: OBJECTS_ERROR }).int(OBJECTS_ERROR).min(1, OBJECTS_ERROR).max(INDIVIDUAL_FROM_MAX, OBJECTS_ERROR),
  cycle: z.enum(["month", "year"]).default("month"),
  name: text(120),
  phone: text(40),
  comment: text(1000),
});

/**
 * POST — «Принять предложение» в веб-версии КП (2026-12-10): счёт по ценам
 * КП и задача отправителю (`acceptProposal`). Сотрудник панели, открывший КП
 * для проверки, принять его не может — 403. Повторно — то же принятие, 200.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getServerSession(authOptions).catch(() => null);
  if (session?.user?.id && (session.user.isRoot === true || hasPlatformPanel(await platformViewerForSession(session)))) {
    return NextResponse.json({ error: "Это КП открыто сотрудником СЕТАП — принять его может только клиент" }, { status: 403, headers: NO_STORE });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400, headers: NO_STORE });
  const result = await acceptProposal(token, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
  return NextResponse.json({ ...result.state, created: result.created }, { headers: NO_STORE });
}
