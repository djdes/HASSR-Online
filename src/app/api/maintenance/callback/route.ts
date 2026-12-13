import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { MaintenanceCallbackError, requestMaintenanceCallback } from "@/lib/maintenance-admin.server";
import type { MaintenanceChannel } from "@/lib/maintenance-mode.server";
import { getServerSession } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS: MaintenanceChannel[] = ["cabinet", "mini", "qr"];

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

/** Ответ обычной форме со страницы QR-журнала: страница без скриптов. */
function htmlAnswer(request: Request, title: string, text: string, status: number): Response {
  const referer = request.headers.get("referer");
  let back = "/";
  try {
    if (referer && new URL(referer).origin === new URL(request.url).origin) back = new URL(referer).pathname + new URL(referer).search;
  } catch {
    back = "/";
  }
  const body = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f4f5fb;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif">
<main style="max-width:480px;margin:0 auto;padding:40px 16px">
<div style="border:1px solid #ececf4;border-radius:24px;background:#fff;padding:24px;text-align:center">
<h1 style="margin:0;font-size:21px;color:#0b1024">${escapeHtml(title)}</h1>
<p style="margin:12px 0 0;font-size:16px;line-height:1.55;color:#3c4053">${escapeHtml(text)}</p>
<a href="${escapeHtml(back)}" style="display:inline-block;margin-top:20px;font-size:15px;color:#3848c7">Вернуться</a>
</div></main></body></html>`;
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/**
 * POST — «Перезвоните мне» с экрана режима работ
 * (`lib/maintenance-admin.server.ts`). Из кабинета и мини-приложения — JSON
 * `{ organizationId, channel, phone? }`; без телефона берём номер из профиля,
 * нет его — 422 `need_phone`. Со страницы QR-журнала — обычная форма, ответ —
 * HTML-страница.
 */
export async function POST(request: Request) {
  const isForm = (request.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded");
  let input: Record<string, unknown> = {};
  if (isForm) {
    const form = await request.formData().catch(() => null);
    if (form) input = Object.fromEntries(form.entries());
  } else {
    input = ((await request.json().catch(() => null)) as Record<string, unknown> | null) ?? {};
  }
  const organizationId = typeof input.organizationId === "string" ? input.organizationId.trim() : "";
  const channel = CHANNELS.includes(input.channel as MaintenanceChannel) ? (input.channel as MaintenanceChannel) : "qr";
  if (!organizationId || organizationId.length > 64) {
    return isForm
      ? htmlAnswer(request, "Не получилось", "Не удалось отправить просьбу — позвоните нам, пожалуйста.", 400)
      : NextResponse.json({ error: "Неверный запрос" }, { status: 400 });
  }

  const session = await getServerSession(authOptions).catch(() => null);
  const ownSession = session?.user && (session.user.organizationId === organizationId || getActiveOrgId(session) === organizationId);

  try {
    const result = await requestMaintenanceCallback({
      organizationId,
      channel,
      userId: ownSession ? session.user.id : null,
      phone: input.phone,
    });
    const text = `Мы перезвоним на ${result.phone} в ближайшее время.`;
    return isForm ? htmlAnswer(request, "Спасибо, заявка принята", text, 200) : NextResponse.json({ ok: true, phone: result.phone });
  } catch (error) {
    if (error instanceof MaintenanceCallbackError) {
      return isForm
        ? htmlAnswer(request, "Не получилось", error.message, error.status)
        : NextResponse.json({ error: error.message, code: error.code ?? null }, { status: error.status });
    }
    console.error("[maintenance] callback failed", { organizationId, error });
    return isForm
      ? htmlAnswer(request, "Не получилось", "Не удалось отправить просьбу — позвоните нам, пожалуйста.", 500)
      : NextResponse.json({ error: "Не удалось отправить — позвоните нам" }, { status: 500 });
  }
}
