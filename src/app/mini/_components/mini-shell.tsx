"use client";

import Link from "next/link";
import { PartnerHint } from "@/components/partner/partner-hint";
import type { PartnerHintRates } from "@/lib/partners/partner-hint";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ArrowLeft, MapPin, Settings } from "lucide-react";
import { BrandLogo, BrandMark } from "@/components/brand/logo";
import { NotificationsBell } from "@/components/layout/notifications-bell";
import { MaxConnectButton } from "@/components/max/max-connect-button";
import { UndoRedoButtons } from "@/components/journals/undo-redo-buttons";
import { useHeaderUndo } from "@/components/journals/journal-undo-slot";
import { getDynamicRouteTitle, getRouteTitle, type RouteTitleTranslator } from "@/lib/route-titles";
import type { MessageContract } from "@/i18n/message-contract";
import { customSectionTitleForPath } from "@/lib/custom-names";
import { useCustomNames } from "@/components/shared/custom-names-provider";
import {
  buildMiniShellClearCookie,
  buildMiniShellCookie,
  hasMiniShellCookie,
  isMiniPath,
  reloadWhenLoaded,
  shouldDropMiniShell,
  shouldSetMiniShell,
} from "@/lib/mini-shell-cookie";
import { isInsideMobileApp } from "@/lib/mobile-app";
import type { MiniRoleGroup } from "@/lib/mini-role";
import { getTelegramWebApp, isInsideTelegram } from "./telegram-web-app";
import { haptic } from "./use-haptic";
import { KioskBackButton, KioskBrand } from "@/components/kiosk/kiosk-brand";
import { useKioskDevice } from "@/components/kiosk/kiosk-device-store";
import { KioskStatus } from "@/components/kiosk/kiosk-status";
import { MINI_HERO_COLOR, miniBackgroundColor, useMiniTheme } from "./mini-theme";

// Собственных экранов у приложения осталось немного: остальные адреса
// `/mini/*` только перекидывают на страницы кабинета, и их подписи
// берутся из хлебных крошек сайта (`titleForSitePath`).
type MiniTitleTranslator = (key: keyof MessageContract["navigation"]["mini"]) => string;
const SECTION_TITLES: Array<[string, string, Parameters<MiniTitleTranslator>[0]]> = [
  ["/mini/me", "Профиль", "profile"],
  ["/mini/bonus", "Премия", "bonus"],
  ["/mini/today", "Сегодня", "today"],
  ["/mini/outbox", "Не отправлено", "outbox"],
  ["/mini/claim", "Задача", "task"],
  ["/mini/sections", "Все разделы", "sections"],
];

/**
 * Экраны, с которых «назад» вести некуда.
 *
 * Корень приложения — домашний адрес кабинета (`/dashboard` или
 * `/journals`), а `/mini` — экран входа, который сам уводит домой.
 */
// `/control-board` и `/mini/today` — тоже «дом»: сайт сам приводит туда
// заведующую и сотрудника без списка журналов, и возвращаться им некуда.
const ROOT_PATHS = [
  "/mini",
  // Вход — первый экран приложения: возвращаться с него некуда, стрелка
  // «назад» там лишняя, а кнопка «назад» Android сворачивает приложение.
  "/mini/login",
  "/dashboard",
  "/journals",
  "/control-board",
  "/mini/today",
  // Главный экран общего планшета: дальше него ходить некуда.
  "/mini/kiosk",
] as const;

/**
 * Общий планшет (2026-12-14) — «сканировалка» на кухне: в шапке только
 * знак и название, без ссылок в кабинет, MAX и подсказок. Иначе через них
 * уходили на вход и в разделы, а планшет не должен вести никуда, кроме
 * QR-кодов и «Пришла проверка».
 */
export function isKioskHomePath(pathname: string | null | undefined): boolean {
  return (pathname ?? "").replace(/\/+$/, "") === "/mini/kiosk";
}

/** Экраны общего планшета: главный и «Пришла проверка» — своя шапка, без меню. */
export function isKioskPath(pathname: string | null | undefined): boolean {
  const path = (pathname ?? "").replace(/\/+$/, "");
  return path === "/mini/kiosk" || path.startsWith("/mini/kiosk/");
}

export function isMiniRootPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return ROOT_PATHS.some((path) => path === normalized);
}

/**
 * Подпись страницы сайта, открытой в оболочке мини-приложения.
 *
 * Источник тот же, что у хлебных крошек сайта (`route-titles.ts`).
 * Динамических сегментов там нет, поэтому для `/journals/xxx/documents/1`
 * поднимаемся по пути вверх до ближайшего известного раздела.
 */
export function titleForSitePath(pathname: string, tRoutes?: RouteTitleTranslator, tMini?: MiniTitleTranslator): string {
  const dynamicTitle = getDynamicRouteTitle(pathname, tRoutes);
  if (dynamicTitle) return dynamicTitle;
  let path = pathname.replace(/\/+$/, "") || "/";
  while (path.length > 1) {
    const title = getRouteTitle(path, tRoutes);
    if (title) return title;
    path = path.slice(0, path.lastIndexOf("/")) || "/";
  }
  return tMini ? tMini("workspace") : "Кабинет";
}

export function titleForPath(pathname: string, tRoutes?: RouteTitleTranslator, tMini?: MiniTitleTranslator): string {
  if (pathname === "/mini" || pathname === "/mini/login") return tMini ? tMini("login") : "Вход";
  if (pathname.startsWith("/mini/o/")) return tMini ? tMini("task") : "Задача";
  if (!isMiniPath(pathname)) return titleForSitePath(pathname, tRoutes, tMini);
  const section = SECTION_TITLES.find(([prefix]) => pathname.startsWith(prefix));
  return section ? (tMini ? tMini(section[2]) : section[1]) : "WeSetup";
}

/** Приложение установлено на домашний экран (без адресной строки). */
export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const iosStandalone =
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (iosStandalone) return true;
  try {
    return window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

export function MiniTelegramRuntime({ homeHref }: { homeHref: string }) {
  const { theme } = useMiniTheme();
  const pathname = usePathname();
  const router = useRouter();

  // Режим оболочки (кука `ws-shell=mini`). Ставим, когда человек явно
  // в приложении: внутри Telegram, в приложении WeSetup для телефона, в
  // установленном на домашний экран приложении или просто на экране
  // `/mini/*`. Снимаем, когда он на широком экране открыл страницу
  // сайта — там оболочка с нижним меню не нужна. Правила и формат куки — в `lib/mini-shell-cookie.ts`.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const env = {
      pathname,
      insideTelegram: isInsideTelegram(),
      standalone: isStandaloneDisplay(),
      insideApp: isInsideMobileApp(),
      viewportWidth: window.innerWidth,
    };
    const secure = window.location.protocol === "https:";
    const present = hasMiniShellCookie(document.cookie);

    if (shouldDropMiniShell(env)) {
      if (!present) return;
      document.cookie = buildMiniShellClearCookie(secure);
      // Хром страницы рисует сервер — без перезагрузки человек остался
      // бы в мобильной оболочке до следующего полного захода. Ждём конца
      // загрузки документа: перезагрузка посреди потока (`/reports`) роняла
      // React с ошибкой #419 (P2-K). Отмену из эффекта не возвращаем: кука
      // уже снята, и повторный проход эффекта перезагрузку не поставит.
      reloadWhenLoaded(document, window);
      return;
    }
    if (shouldSetMiniShell(env) && !present) {
      document.cookie = buildMiniShellCookie(secure);
    }
  }, [pathname]);

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg) return;

    try {
      tg.ready();
      tg.expand();
      tg.enableClosingConfirmation?.();
      // Свайп вниз по полотну Telegram сворачивает Mini App — и делает
      // это раньше, чем до жеста доберётся наш «потянуть, чтобы
      // обновить» (`pull-to-refresh.tsx`). То есть главный мобильный
      // жест сейчас закрывает приложение вместо обновления списка.
      tg.disableVerticalSwipes?.();
    } catch {
      /* Older Telegram clients expose only part of the WebApp API. */
    }

    return () => {
      // Состояние живёт на уровне WebApp, а не страницы: не вернув его,
      // мы бы оставили свайп выключенным и для следующего открытия.
      try {
        tg.enableVerticalSwipes?.();
      } catch {
        /* old client — silent */
      }
    };
  }, []);

  // Синхронизируем Telegram chrome с оформлением Mini App. Шапка Telegram
  // того же тёмно-синего, что и наша шапка (как `theme-color` QR-страниц),
  // — они сливаются в одну полосу; фон под экраном — по теме. Без этого
  // при переключении dark↔light у пользователя оставался старый цвет до
  // следующего открытия бота — выглядит как баг.
  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg) return;
    try {
      tg.setHeaderColor?.(MINI_HERO_COLOR);
      tg.setBackgroundColor?.(miniBackgroundColor(theme));
    } catch {
      /* old client — silent */
    }
  }, [theme]);

  // Telegram-native «<» кнопка в шапке. Показываем на всех вложенных
  // экранах, кроме корневых: корень — это домашний адрес кабинета
  // (`/dashboard` или `/journals`) и экран входа `/mini`. На iOS
  // Telegram WebApp нет системной back-кнопки внутри iframe — без
  // BackButton человек застревает на форме, когда клавиатура закрывает
  // наш собственный <ArrowLeft>.
  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.BackButton) return;
    const isRoot = isMiniRootPath(pathname);
    const handler = () => {
      try {
        tg.HapticFeedback?.impactOccurred("light");
      } catch {
        /* old client */
      }
      // Если history-stack пустой (пришли по deep-link), router.back()
      // ничего не сделает — уводим домой. window.history.length
      // включает initial entry, так что 1 == «нет куда возвращаться».
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
      } else {
        router.push(homeHref);
      }
    };
    if (isRoot) {
      try {
        tg.BackButton.hide();
      } catch {
        /* */
      }
      return;
    }
    try {
      tg.BackButton.onClick(handler);
      tg.BackButton.show();
    } catch {
      /* */
    }
    return () => {
      try {
        tg.BackButton?.offClick(handler);
        tg.BackButton?.hide();
      } catch {
        /* */
      }
    };
  }, [homeHref, pathname, router]);

  return null;
}

/**
 * Нужна ли собственная кнопка «назад».
 *
 * В Telegram её рисует сам клиент (`tg.BackButton` выше), в обычной
 * вкладке есть кнопка браузера. А вот в установленном на домашний экран
 * приложении нет ни того, ни другого: адресной строки нет, системного
 * жеста на iOS в standalone тоже нет — и человек застревает на экране
 * заполнения без единого выхода. То же в приложении WeSetup: адресной
 * строки нет, а на iOS нет и системной кнопки «назад».
 */
function useNeedsOwnBackButton(pathname: string, initialInApp: boolean): boolean {
  // Приложение WeSetup сервер узнаёт по User-Agent (`MiniAppShell`): стрелка
  // есть уже в серверной разметке, а не появляется после загрузки скриптов
  // (владелец, 2026-12-17: «кнопка назад у логотипа не всегда появляется»).
  const [standalone, setStandalone] = useState(initialInApp);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // Именно «внутри Telegram», а не «скрипт Telegram загрузился»: в
    // установленном на домашний экран приложении объект тоже есть, и
    // раньше из-за этого своя кнопка «назад» не появлялась никогда.
    if (isInsideTelegram()) return;

    const query = window.matchMedia("(display-mode: standalone)");
    // `navigator.standalone` — способ iOS: там media-query до сих пор
    // срабатывает не во всех версиях.
    const iosStandalone =
      (navigator as unknown as { standalone?: boolean }).standalone === true;

    const inApp = isInsideMobileApp() || initialInApp;
    const sync = () => setStandalone(query.matches || iosStandalone || inApp);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [initialInApp]);

  return standalone && !isMiniRootPath(pathname);
}

export function MiniTopBar({
  homeHref,
  partnerHint = null,
  locationName = null,
  showNotifications = false,
  roleGroup = null,
  inApp = false,
}: {
  /** «Корень» приложения: домашний адрес кабинета. */
  homeHref: string;
  /** Страница открыта в приложении WeSetup (сервер знает по User-Agent). */
  inApp?: boolean;
  /** Ставки для иконки «партнёрская программа» в шапке; null — скрыть. */
  partnerHint?: PartnerHintRates | null;
  /** Активная точка (режим точек включён); null — не показывать. */
  locationName?: string | null;
  /** Колокольчик уведомлений — зеркало шапки сайта; только вошедшим. */
  showNotifications?: boolean;
  /** Группа роли кабинета (`manager` | `staff`); null — не показывать. */
  roleGroup?: MiniRoleGroup | null;
}) {
  const pathname = usePathname();
  const tRoutes = useTranslations("navigation.routes");
  const tMini = useTranslations("navigation.mini");
  const tCommon = useTranslations("common");
  // Своё название раздела организации (провайдер — в оболочке кабинета).
  const title = customSectionTitleForPath(useCustomNames(), pathname) ?? titleForPath(pathname, tRoutes, tMini);
  const router = useRouter();
  const showBack = useNeedsOwnBackButton(pathname, inApp);
  const kioskHome = isKioskHomePath(pathname);
  // Шестерёнка — только у привязанного планшета: без привязки на главной вход,
  // настраивать нечего. Пока список грузится, её нет — не мелькает у непривязанного.
  const kioskLinked = useKioskDevice()?.linked === true;
  // Кнопки «отменить / повторить» открытого журнала — тот же слот, что
  // в шапке сайта. Пока документ не открыт, слот пуст и места не занимает.
  const headerUndo = useHeaderUndo();

  // Общий планшет (владелец, 2026-12-15, 2026-12-17): слева крупное «сетап»
  // без иконки — на главный экран планшета, перед ним на остальных экранах —
  // «назад»; справа крупно «Готова к работе» с галочкой, ↻ и временем
  // обновления (`KioskStatus`). На телефоне состояние — второй строкой шапки:
  // рядом с крупным знаком ему не хватает места. Больше в шапке ничего:
  // «Домой», «Проверка» и «Сканировать QR» — в панели внизу (`kiosk-dock.tsx`).
  if (isKioskPath(pathname)) {
    return (
      <header
        className="mini-topbar mini-topbar--kiosk sticky top-0"
        style={{ zIndex: "var(--mini-z-topbar)" }}
        data-testid="kiosk-topbar"
      >
        <div className="mini-topbar-row mx-auto flex w-full max-w-[1120px] flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-2.5 pt-1.5 min-[600px]:flex-nowrap min-[600px]:gap-x-5 min-[600px]:px-8 min-[600px]:py-3">
          {kioskHome ? null : <KioskBackButton />}
          <KioskBrand />
          <span className="min-w-0 flex-1" />
          <div className="min-w-0 empty:hidden max-[599px]:order-last max-[599px]:w-full">
            <KioskStatus />
          </div>
          {/* Настройки планшета (выбор объекта, данные без интернета, отвязать) — шестерёнкой. */}
          {kioskHome && kioskLinked ? (
            <Link href="/mini/kiosk/settings" aria-label={tMini("kioskSettings")} className="mini-topbar-btn mini-press -mr-1" data-testid="kiosk-settings-link">
              <Settings />
            </Link>
          ) : null}
        </div>
      </header>
    );
  }

  // Шапка как у QR-страниц (`QR_FILL_CSS` → `.hero`): тёмно-синий
  // градиент, плитка слева, «WESETUP» капсом и название раздела. Одна в
  // обеих темах, высотой 56px — ниже, чем прежняя 69px. Цвета и размеры —
  // `.mini-topbar*` в mini-theme.css.
  return (
    <header
      className="mini-topbar sticky top-0"
      style={{ zIndex: "var(--mini-z-topbar)" }}
    >
      <div className="mini-topbar-row mx-auto flex w-full max-w-lg items-center gap-1 px-3">
        {showBack ? (
          <button
            type="button"
            onClick={() => {
              haptic("light");
              // history.length === 1 означает «пришли сразу сюда»
              // (ярлык, ссылка) — возвращать некуда, ведём домой.
              if (window.history.length > 1) router.back();
              else router.push(homeHref);
            }}
            aria-label={tCommon("back")}
            className="mini-topbar-btn mini-press -ml-1"
          >
            <ArrowLeft />
          </button>
        ) : null}
        <Link
          href={kioskHome ? "/mini/kiosk" : homeHref}
          className="mini-topbar-home flex min-h-12 min-w-0 flex-1 items-center gap-2.5 pr-1"
          aria-label={tMini("home")}
        >
          {/* Плитку прячем, когда в шапке кнопки отмены правок: на 360 px
              иначе от названия экрана оставалось «Жу…». */}
          {/* Рядом с «назад» уже есть кнопка слева: на экранах уже 400 px
              плитку прячем (mini-theme.css), иначе «Все разделы» → «Все …». */}
          {headerUndo ? null : (
            <span
              className={showBack ? "mini-topbar-ico mini-topbar-ico--beside-back" : "mini-topbar-ico"}
              aria-hidden
            >
              {/* Актуальный знак — иконка приложения (блокнот «С»), как в
                  фавиконе и PWA-иконках, а не буква «W». */}
              <BrandMark size={36} title="" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            {/* Строка над названием — flex по центру: знак, роль и точка на
                одной оптической линии, между ними `gap` вместо «·».
                Обрезается подпись, а не знак; точка — раньше роли. */}
            <span className="mini-topbar-eyebrow">
              {/* Начертание «сетап» маской: цвет — от `.mini-topbar-wordmark`. */}
              <BrandLogo height={9} title="" className="mini-topbar-wordmark" />
              {roleGroup ? (
                <span className="mini-topbar-meta">
                  {tMini(roleGroup === "manager" ? "roleManager" : "roleStaff")}
                </span>
              ) : null}
              {locationName ? (
                <span className="mini-topbar-place">
                  <MapPin aria-hidden />
                  <span className="mini-topbar-meta">{locationName}</span>
                </span>
              ) : null}
            </span>
            <span className="mini-topbar-title">{title}</span>
          </span>
        </Link>

        {/* Между кнопками 8px — чтобы не промахнуться пальцем. Иконку
            партнёрки прячем на бланке с кнопками отмены: иначе от названия
            экрана на 360 px ничего не оставалось. */}
        {kioskHome ? null : (
        <div className="mini-topbar-actions flex shrink-0 items-center gap-2">
          {/* На экранах уже 400 px иконку партнёрки тоже прячем (mini-theme.css):
              название экрана важнее. */}
          {partnerHint && !headerUndo ? (
            <span className="mini-topbar-partner contents">
              <PartnerHint rates={partnerHint} variant="mini" />
            </span>
          ) : null}
          {/* Отмена/повтор правок журнала — там же, где на сайте. */}
          {headerUndo ? (
            <UndoRedoButtons undo={headerUndo} className="mini-topbar-undo flex items-center gap-2" />
          ) : null}
          {/* Сюда док встраивает кнопку подсказок (см. `FabDockProvider`). */}
          <span id="mini-fab-slot" className="contents" />
          {showNotifications ? <NotificationsBell /> : null}
          <MaxConnectButton dark />
          {/* Кнопки профиля здесь нет: «Профиль» всегда есть в нижнем меню, а в
              шапке она отнимала место у названия экрана. */}
        </div>
        )}
      </div>
    </header>
  );
}
