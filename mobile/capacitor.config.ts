import type { CapacitorConfig } from "@capacitor/cli";

// Версия приложения живёт в mobile/package.json: из неё берутся приписка к
// User-Agent (сайт по ней узнаёт приложение и его версию) и versionName Android.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require("./package.json") as { version: string };

// Только для автотестов в эмуляторе и симуляторе: адрес тестовой копии сайта
// (например http://10.0.2.2:3000/mini?src=app). В сборках для магазинов
// переменная не задаётся — приложение открывает wesetup.ru.
const testUrl = process.env.WESETUP_APP_URL?.trim() || null;
const appUrl = testUrl ?? "https://wesetup.ru/mini?src=app";
const testHost = testUrl ? new URL(testUrl).hostname : null;

const config: CapacitorConfig = {
  appId: "ru.wesetup.app",
  appName: "WeSetup",
  // Обязательная для Capacitor папка веб-файлов. Приложение грузит сайт с
  // сервера (server.url), отсюда берётся только экран «Нет связи».
  webDir: "www",
  backgroundColor: "#0b1024",
  server: {
    url: appUrl,
    // http разрешаем только тестовой копии сайта.
    cleartext: appUrl.startsWith("http://"),
    // Своя страница вместо белого экрана, если сайт не открылся.
    errorPath: "offline.html",
    // Без этого переходы внутри wesetup.ru (кроме /mini?src=app) на iOS
    // уходили бы в Safari: iOS сверяет адрес с server.url по префиксу.
    allowNavigation: ["wesetup.ru", "www.wesetup.ru", ...(testHost ? [testHost] : [])],
  },
  // Платформенные значения перекрывают общее (проверено по исходникам
  // Capacitor 8: CapConfig.java и CAPInstanceDescriptor.swift).
  android: {
    appendUserAgent: `WeSetupApp/${pkg.version} (android)`,
  },
  ios: {
    appendUserAgent: `WeSetupApp/${pkg.version} (ios)`,
    // Отступы под «чёлку» считает сам сайт через env(safe-area-inset-*).
    contentInset: "never",
    // Удержание ссылки показывает системное меню «Открыть в Safari» — в
    // приложении-оболочке это лишнее.
    allowsLinkPreview: false,
  },
  plugins: {
    // Заставка держится, пока страница не готова: сайт сам закрывает её по
    // DOMContentLoaded (src/lib/device-lite.ts, offline.html). Раньше она
    // уходила ровно через 0,8 с и на медленной сети открывала пустой экран;
    // 4 с — потолок на случай, если страница так и не ответила (дальше —
    // полоса загрузки сверху и экран «Нет связи»). Уход — растворение 200 мс.
    SplashScreen: {
      launchShowDuration: 4000,
      launchFadeOutDuration: 200,
      launchAutoHide: true,
      backgroundColor: "#0b1024",
      showSpinner: false,
    },
    // Светлые значки строки состояния с запуска: фон под ними тёмный (заставка,
    // экран «Нет связи», шапка оболочки). Дальше стиль ставит сайт.
    SystemBars: {
      style: "DARK",
    },
    FirebaseMessaging: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
