import type { Metadata } from "next";

import { BackgroundSyncRunner } from "@/components/offline/background-sync-runner";

/**
 * Невидимая страница фоновой отправки очереди: её открывает Android-приложение
 * в WebView без окна, когда само закрыто, а записи без связи ещё не ушли
 * (mobile/android BackgroundSyncPage). Ничего не показывает; вне этого WebView
 * ничего не делает. Как и `/mini-offline`, без сессии и персональных данных в
 * HTML: очередь читается на устройстве из IndexedDB.
 */
export const metadata: Metadata = {
  title: "WeSetup",
  robots: { index: false, follow: false },
};

export default function MiniOfflineSyncPage() {
  return <BackgroundSyncRunner />;
}
