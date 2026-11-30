import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoot } from "@/lib/auth-helpers";
import { startTextJob, readTextJob, codexGatewayConfigured } from "@/lib/codex-gateway";
import { BRAND } from "@/lib/smm/service.server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ brief: z.string().trim().max(6000).default(""), text: z.string().max(4000).default(""), mode: z.enum(["write", "improve", "review"]) }).refine(input => input.mode === "write" ? input.brief.length >= 10 : input.text.trim().length >= 10, "Добавьте бриф или текст не короче 10 символов");
export async function POST(request: Request) {
  await requireRoot();
  if (!codexGatewayConfigured()) return NextResponse.json({ error: "Шлюз ИИ не настроен" }, { status: 503 });
  try {
    const input = schema.parse(await request.json());
    const job = await startTextJob(JSON.stringify(input), `Ты редактор WeSetup. Бренд ${JSON.stringify(BRAND).slice(0, 9000)}. Режим write: напиши пост по брифу. improve: улучши переданный текст. review: дай только краткую рецензию. На русском. Не придумывай факты. Верни простой текст до 4000 символов, без JSON.`);
    return NextResponse.json({ job });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Ошибка ИИ" }, { status: 400 }); }
}
export async function GET(request: Request) {
  await requireRoot();
  const job = new URL(request.url).searchParams.get("job") || "";
  if (!/^[\w-]{4,80}$/.test(job)) return NextResponse.json({ error: "Нет задачи" }, { status: 400 });
  try { return NextResponse.json(await readTextJob(job)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Ошибка ИИ" }, { status: 502 }); }
}
