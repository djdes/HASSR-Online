import { cookies } from "next/headers";

import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";

import { KioskScreen } from "./kiosk-screen";

export const dynamic = "force-dynamic";

/**
 * Общий планшет: главный экран — «Помощник СЕТАП», «Пришла проверка» и
 * «Сканировать QR». Доступен по device-cookie `wesetup.kiosk` (страница
 * анонимна на краю, как весь /mini; данные отдаёт /api/kiosk/roster только
 * валидному киоску). Словарь и общий каркас — `layout.tsx`.
 */
export default async function MiniKioskPage() {
  // Кука устройства есть — это уже был общий планшет: вход по почте на нём
  // привяжет его сам (`tablet-auto-bind.ts`). Сама кука httpOnly — видна серверу.
  const hadDevice = Boolean((await cookies()).get(KIOSK_DEVICE_COOKIE)?.value);
  return <KioskScreen hadDevice={hadDevice} />;
}
