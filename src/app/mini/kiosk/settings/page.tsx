import { KioskSettings } from "../kiosk-settings";

export const dynamic = "force-dynamic";

/**
 * Настройки общего планшета (владелец, 2026-12-15): что это за планшет, с
 * каким объектом он работает, что скачано для работы без интернета и
 * «Отвязать планшет». Вход — шестерёнкой в шапке планшета.
 */
export default function KioskSettingsPage() {
  return <KioskSettings />;
}
