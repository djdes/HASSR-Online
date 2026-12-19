import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Бывшая матрица «Права доступа». Снята (AC15, 2026-12-18): права задаёт
 * «Роль» сотрудника (`POST /api/staff/[id]/preset`). Отвечаем 410 до чтения
 * сессии — снаружи видно только, что адреса больше нет.
 */
const RETIRED = {
  error: "Страницы «Права доступа» больше нет: права задаёт «Роль» сотрудника в «Права и доступ»",
};

export async function GET() {
  return NextResponse.json(RETIRED, { status: 410 });
}

export async function PUT() {
  return NextResponse.json(RETIRED, { status: 410 });
}
