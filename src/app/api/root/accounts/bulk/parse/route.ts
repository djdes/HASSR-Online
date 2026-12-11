import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { parseBulkSheet, parseCsv, type BulkRow } from "@/lib/root-account-bulk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * POST /api/root/accounts/bulk/parse — файл списка (xlsx или csv) → строки
 * с ошибками для предпросмотра. Ничего не создаёт; занятые почты отмечает
 * ошибкой `emailTaken`. Только суперадмин.
 */
export async function POST(request: Request) {
  await requireSuperRoot();
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "noFile" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "tooLarge" }, { status: 413 });

  let table: unknown[][];
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith(".csv") || file.type === "text/csv") {
      table = parseCsv(await file.text());
    } else {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet = workbook.worksheets[0];
      if (!sheet) return NextResponse.json({ error: "empty" }, { status: 400 });
      table = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        // ExcelJS отдаёт values с единицы — нулевой элемент всегда пустой.
        table.push((row.values as unknown[]).slice(1));
      });
    }
  } catch {
    return NextResponse.json({ error: "unreadable" }, { status: 400 });
  }

  const parsed = parseBulkSheet(table);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, missing: parsed.missing ?? [] }, { status: 400 });

  const emails = parsed.rows.map((row) => row.email).filter(Boolean);
  const taken = emails.length
    ? await db.user.findMany({
        where: { OR: emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) },
        select: { email: true },
      })
    : [];
  const takenSet = new Set(taken.map((user) => user.email.toLowerCase()));
  const rows: BulkRow[] = parsed.rows.map((row) =>
    takenSet.has(row.email) && !row.errors.includes("email") ? { ...row, errors: [...row.errors, "emailTaken"] } : row,
  );
  return NextResponse.json({ ok: true, rows });
}
