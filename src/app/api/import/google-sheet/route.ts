import { NextResponse } from "next/server";

import { requireApiAuth } from "@/lib/auth-helpers";
import { downloadGoogleSheet } from "@/lib/timesheet-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MESSAGES = {
  badUrl: "Нужна ссылка на Google Таблицу",
  notPublic: "Таблица закрыта — откройте доступ по ссылке",
  unavailable: "Не удалось скачать таблицу",
  tooLarge: "Таблица больше 10 МБ",
} as const;

/**
 * POST /api/import/google-sheet { url } — открытая Google Таблица как .xlsx
 * (2026-12-15). Окна загрузки (сотрудники, продукты) превращают ответ в
 * файл и дальше работают как с выбранным .xlsx. Ходим только на
 * docs.google.com/spreadsheets (`downloadGoogleSheet`), с пределом размера.
 */
export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const download = await downloadGoogleSheet(typeof body?.url === "string" ? body.url : "");
  if (!download.ok) {
    return NextResponse.json(
      { error: MESSAGES[download.code], errorCode: download.code },
      { status: download.code === "tooLarge" ? 413 : 400 },
    );
  }
  return new NextResponse(new Uint8Array(download.buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Cache-Control": "no-store",
    },
  });
}
