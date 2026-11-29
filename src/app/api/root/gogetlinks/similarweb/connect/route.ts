import { NextRequest, NextResponse } from "next/server";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { closeSimilarwebLogin, finishSimilarwebLogin, SimilarwebLoginError, startSimilarwebLogin, withSimilarwebLogin } from "@/lib/seo/similarweb-browser.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const idSchema = z.string().regex(/^[a-f0-9]{48}$/);
const inputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("finish"), id: idSchema }),
  z.object({ action: z.literal("cancel"), id: idSchema }),
  z.object({ action: z.literal("click"), id: idSchema, x: z.number().int().min(0).max(1279), y: z.number().int().min(0).max(799) }),
  z.object({ action: z.literal("text"), id: idSchema, text: z.string().min(1).max(2000) }),
  z.object({ action: z.literal("key"), id: idSchema, key: z.enum(["Enter", "Tab", "Shift+Tab", "Backspace", "Delete", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "ControlOrMeta+A"]) }),
  z.object({ action: z.literal("scroll"), id: idSchema, delta: z.number().int().min(-800).max(800) }),
]);

async function rootOwner() {
  const session = await requireRoot();
  if (!session.user.isRoot) notFound();
  return session.user.id;
}

export async function GET(req: NextRequest) {
  const owner = await rootOwner();
  const parsed = idSchema.safeParse(req.nextUrl.searchParams.get("id"));
  if (!parsed.success) return NextResponse.json({ error: "Окно не найдено" }, { status: 400, headers });
  try {
    const jpeg = await withSimilarwebLogin(parsed.data, owner, s => s.page.screenshot({ type: "jpeg", quality: 75, timeout: 10000 }));
    return new NextResponse(new Uint8Array(jpeg), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch {
    return NextResponse.json({ error: "Окно закрыто или время входа истекло. Откройте его снова." }, { status: 410, headers });
  }
}

export async function POST(req: NextRequest) {
  const owner = await rootOwner();
  const origin = req.headers.get("origin");
  let sameOrigin = false;
  try { sameOrigin = Boolean(origin && new URL(origin).host === req.headers.get("host") && /^https?:$/.test(new URL(origin).protocol)); } catch { /* Reject malformed origins. */ }
  if (!sameOrigin) return NextResponse.json({ error: "Запрос отклонён" }, { status: 403, headers });
  let body: string;
  try { body = await req.text(); } catch { return NextResponse.json({ error: "Неверный запрос" }, { status: 400, headers }); }
  if (body.length > 16000) return NextResponse.json({ error: "Слишком большой запрос" }, { status: 413, headers });
  let parsed;
  try { parsed = inputSchema.safeParse(JSON.parse(body)); } catch { /* Invalid JSON */ }
  if (!parsed?.success) return NextResponse.json({ error: "Неверный запрос" }, { status: 400, headers });
  const input = parsed.data;
  try {
    if (input.action === "start") return NextResponse.json(await startSimilarwebLogin(owner), { headers });
    if (input.action === "finish") return NextResponse.json(await finishSimilarwebLogin(input.id, owner), { headers });
    if (input.action === "cancel") { await closeSimilarwebLogin(input.id, owner); return NextResponse.json({ ok: true }, { headers }); }
    await withSimilarwebLogin(input.id, owner, async s => {
      switch (input.action) {
        case "click": await s.page.mouse.click(input.x, input.y); break;
        case "text": await s.page.keyboard.insertText(input.text); break;
        case "key": await s.page.keyboard.press(input.key); break;
        case "scroll": await s.page.mouse.wheel(0, input.delta); break;
      }
    });
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) {
    // Only application messages are safe: Playwright errors may include entered credentials.
    const message = error instanceof SimilarwebLoginError
      ? error.message : "Не удалось выполнить действие. Обновите окно и повторите попытку.";
    return NextResponse.json({ error: message }, { status: 400, headers });
  }
}
