import { KioskScreen } from "./kiosk-screen";

export const dynamic = "force-dynamic";

/**
 * Общий планшет: главный экран — «Помощник СЕТАП», «Пришла проверка» и
 * «Сканировать QR». Доступен по device-cookie `wesetup.kiosk` (страница
 * анонимна на краю, как весь /mini; данные отдаёт /api/kiosk/roster только
 * валидному киоску). Словарь и общий каркас — `layout.tsx`.
 */
export default function MiniKioskPage() {
  return <KioskScreen />;
}
