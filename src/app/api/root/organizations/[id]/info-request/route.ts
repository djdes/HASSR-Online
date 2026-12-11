import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoot } from "@/lib/auth-helpers";
import { renderClientInfoRequest } from "@/lib/client-documents.server";
import { PROPOSAL_PHONE_MAX } from "@/lib/proposal/vars";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  /** Телефон КП из окна; пусто — телефоны компании, как на сайте. */
  phone: z.string().trim().max(PROPOSAL_PHONE_MAX).nullish().transform((value) => value || null),
});

/**
 * POST /api/root/organizations/[id]/info-request — «Запрос информации» в Excel
 * для этого клиента (2026-12-11): таблица для настройки электронных журналов в
 * стиле КП. Ничего не отправляет.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireRoot();
  const { id } = await params;
  const parsed = schema.safeParse((await request.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const rendered = await renderClientInfoRequest(id, parsed.data.phone);
  if (!rendered) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
  return new Response(new Uint8Array(rendered.bytes), {
    headers: {
      "Content-Type": rendered.contentType,
      "Content-Disposition": `attachment; filename="SETAP-zapros.xlsx"; filename*=UTF-8''${encodeURIComponent(rendered.fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
