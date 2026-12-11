import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { hasPlatformPanel } from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { proposalConnectSchema } from "@/lib/proposal/connect";
import { connectFromProposal } from "@/lib/proposal/connect.server";
import { PROPOSAL_TOKEN_MAX_LENGTH } from "@/lib/proposal/token";
import { kpConnectRateLimiter } from "@/lib/rate-limit";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" };
const schema = proposalConnectSchema.extend({ token: z.string().min(10).max(PROPOSAL_TOKEN_MAX_LENGTH * 3) });

/**
 * POST — «Подключиться» в веб-КП (`/kp/<токен>`, 2026-12-11): кабинет по сфере
 * КП, счёт по ценам КП, ссылка входа на почту, задача отправителю КП
 * (`connectFromProposal`). Без входа; три заявки за десять минут на IP.
 * Сотрудник панели, открывший КП для проверки, подключиться не может — 403.
 */
export async function POST(request: Request) {
  const session = await getServerSession(authOptions).catch(() => null);
  if (session?.user?.id && (session.user.isRoot === true || hasPlatformPanel(await platformViewerForSession(session)))) {
    return NextResponse.json({ error: "Это КП открыто сотрудником СЕТАП — подключиться может только клиент" }, { status: 403, headers: NO_STORE });
  }
  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (raw) {
    if (typeof raw.email === "string") raw.email = raw.email.trim().toLowerCase();
    if (typeof raw.inn === "string") raw.inn = raw.inn.replace(/\D/g, "");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Проверьте данные" }, { status: 400, headers: NO_STORE });
  }
  // Лимит — на проверенные заявки: опечатка в ИНН попытку не сжигает.
  if (!kpConnectRateLimiter.consume(`kp-connect:${clientIp(request) ?? "unknown"}`)) {
    return NextResponse.json({ error: "Слишком много попыток — подождите десять минут или позвоните нам" }, { status: 429, headers: NO_STORE });
  }
  const { token, ...input } = parsed.data;
  try {
    const result = await connectFromProposal(token, input, request);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json(result.state, { headers: NO_STORE });
  } catch (error) {
    console.error("[kp-connect] failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Не получилось подключить — попробуйте ещё раз или позвоните нам" }, { status: 500, headers: NO_STORE });
  }
}
