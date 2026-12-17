import { NextResponse, type NextRequest } from "next/server";
import { recordAdCampaignVisit } from "@/lib/ad-campaign.server";
import { seoRedirectTarget } from "@/content/seo-redirects";
import { decode } from "next-auth/jwt";
import { applyVisitorCookie, pageNavigationGuard } from "@/lib/page-navigation-guard";
import { isIndexedLocale, publicLocaleRoute, SITE_LOCALE_COOKIE, SITE_LOCALE_HEADER } from "@/i18n/site-locale";
import { pickSessionCookie } from "@/lib/auth-cookies";
import { prefersMarkdown, resolvePromoMarkdownTarget } from "@/lib/promo-cache/markdown-negotiation";
import { isPublicCacheablePage } from "@/lib/robots-txt";
import {
  canAccessWebPath,
  hasFullWorkspaceAccess,
  isStaffRestrictedWebPath,
} from "@/lib/role-access";
import { evaluateDirectoryRequest } from "@/lib/master-directory-access";
import { canAccessPlatformPath, canImpersonateFromToken, hasPlatformPanel, normalizePlatformSections, platformHomeHref } from "@/lib/platform-access";
import { evaluatePointScopeRequest } from "@/lib/point-scope";
import { evaluateObserverRequest, parseObserverSections } from "@/lib/observer-access";
import { controlGroupGuardApplies, evaluateControlGroupRequest } from "@/lib/control-group-guard";
import { deniedRedirectLocation } from "@/lib/denied-notice";
import {
  MINI_SHELL_COOKIE,
  MINI_SHELL_VALUE,
  isBackgroundNextRequest,
  isMiniPath,
  isMiniShellValue,
  miniShellSignInHref,
} from "@/lib/mini-shell-cookie";
import { appColdStartRedirect, appLoginHref, isMobileAppUserAgent } from "@/lib/mobile-app";
import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";
import { ownJournalSignInHref } from "@/lib/own-journal-sign-in";
import { APP_MARKER_COOKIE, userAgentWithAppMarker } from "@/lib/offline/app-marker";
import {
  evaluatePartnerRequest,
  parsePartnerAccessClaim,
  type PartnerAccessClaim,
} from "@/lib/partners/access-guard";
import {
  PARTNER_HEADER_METHOD,
  PARTNER_HEADER_PARTNER_ID,
  PARTNER_HEADER_PATH,
  PARTNER_REQUEST_HEADERS,
} from "@/lib/partners/request-context";

/**
 * Прокидываем в обработчики метод/путь запроса и id партнёра. Клиентские
 * значения этих заголовков всегда затираются — им доверяет getServerSession.
 */
/**
 * User-Agent запроса с меткой приложения WeSetup. Страница, которую в
 * приложении запросил service worker, приходит без приписки `WeSetupApp/…`
 * (Android WebView добавляет её только к запросам самой страницы) — тогда
 * метку берём из куки, которую ставит страница (`lib/offline/app-marker.ts`).
 */
function requestUserAgent(req: NextRequest): string | null {
  return userAgentWithAppMarker(req.headers.get("user-agent"), req.cookies.get(APP_MARKER_COOKIE)?.value);
}

/**
 * QR-код своего журнала без входа: на вход с возвратом к окну записи (кабинет
 * сам уводит на `/login` без адреса возврата). Общий планшет идёт своим путём —
 * к списку сотрудников.
 */
function ownJournalSignIn(req: NextRequest, pathname: string): NextResponse | null {
  if (req.method !== "GET" || req.cookies.get(KIOSK_DEVICE_COOKIE)?.value) return null;
  const href = ownJournalSignInHref(pathname, req.nextUrl.search);
  return href ? NextResponse.redirect(new URL(href, req.url)) : null;
}

async function withRequestContext(
  req: NextRequest,
  claim: PartnerAccessClaim | null,
  verifiedUserId?: unknown,
): Promise<NextResponse> {
  const guard = await pageNavigationGuard(req, verifiedUserId);
  if (guard.limited) return guard.limited;
  const headers = new Headers(req.headers);
  const localized = publicLocaleRoute(req.nextUrl.pathname);
  // Never trust a locale header supplied by the client. Only explicitly
  // translated public paths can select English; private routes stay unchanged.
  headers.set(SITE_LOCALE_HEADER, localized?.locale ?? "ru");
  // Обработчики и layout читают User-Agent сами — отдаём им уже с меткой приложения.
  const userAgent = requestUserAgent(req);
  if (userAgent) headers.set("user-agent", userAgent);
  for (const name of PARTNER_REQUEST_HEADERS) headers.delete(name);
  headers.set(PARTNER_HEADER_METHOD, req.method);
  headers.set(PARTNER_HEADER_PATH, req.nextUrl.pathname);
  if (claim) headers.set(PARTNER_HEADER_PARTNER_ID, claim.partnerId);
  // Приложение WeSetup пришло без куки оболочки (первый запуск, ссылка
  // из уведомления сразу на страницу кабинета): кука в ответе доедет
  // только до следующего запроса, а layout читает её уже сейчас.
  // Подкладываем её и в сам запрос — первый же экран будет в оболочке.
  if (
    isMobileAppUserAgent(requestUserAgent(req)) &&
    !isMiniShellValue(req.cookies.get(MINI_SHELL_COOKIE)?.value)
  ) {
    const cookie = headers.get("cookie");
    headers.set(
      "cookie",
      `${cookie ? `${cookie}; ` : ""}${MINI_SHELL_COOKIE}=${MINI_SHELL_VALUE}`
    );
  }
  const res = NextResponse.next({ request: { headers } });
  if (guard.visitorCookie) applyVisitorCookie(res, req, guard.visitorCookie);
  if (localized && req.headers.get("sec-fetch-dest") !== "empty") {
    res.cookies.set(SITE_LOCALE_COOKIE, localized.locale, {
      path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: req.nextUrl.protocol === "https:",
    });
  }
  markMiniShell(req, res);
  // /tg, /hy, /ky, /de, /fr переведены частично (остальное — ru/en): для людей
  // работают, но в индекс не идут, иначе поисковик видит дубли русских и
  // английских страниц. Ссылки по ним поисковик пусть проходит (follow).
  if (localized && !isIndexedLocale(localized.locale)) res.headers.set("X-Robots-Tag", "noindex, follow");
  // Страницы кабинета не кэшируем (раньше это делал отдельный корневой
  // middleware.ts, который в dev перекрывал этот файл целиком — и guard
  // партнёра там не работал). Для публичных маркетинговых и SEO-страниц
  // анонимным посетителям разрешаем короткий публичный кэш и bfcache.
  const { pathname } = req.nextUrl;
  // `/og/*` и `/og-default` — картинки для соцсетей без расширения в пути:
  // маршруты сами ставят публичный кэш, иначе превью генерировалось бы
  // заново на каждый показ ссылки.
  const isPublicImageRoute = pathname.startsWith("/og/") || pathname === "/og-default";
  const isAppPage =
    !pathname.startsWith("/_next") &&
    !pathname.startsWith("/api") &&
    !pathname.startsWith("/favicon") &&
    !isPublicImageRoute &&
    !pathname.includes(".");
  if (isAppPage) {
    const hasSessionCookie = Boolean(pickSessionCookie((name) => req.cookies.get(name)?.value)?.value);
    const isMini = isMiniShellValue(req.cookies.get(MINI_SHELL_COOKIE)?.value) || isMobileAppUserAgent(userAgent);
    if (!verifiedUserId && !hasSessionCookie && !isMini && isPublicCacheablePage(pathname)) {
      res.headers.set("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
      res.headers.set("Vary", "Accept");
    } else {
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0");
      res.headers.set("Pragma", "no-cache");
      res.headers.set("Expires", "0");
    }
  }
  await recordAdCampaignVisit(req, res);
  return res;
}

/**
 * Включить режим оболочки для адресов самого мини-приложения.
 *
 * Правило то же, что у клиента (`shouldSetMiniShell`: путь `/mini/*` —
 * значит человек в приложении), но поставить куку обязан сервер.
 * Экраны `/mini/*`, которые теперь просто перекидывают на страницу
 * кабинета (`/mini/journals/hygiene` → `/journals/hygiene`), делают это
 * серверным редиректом — клиентский код там не успевает выполниться, и
 * без этой куки человек, пришедший по ссылке из бота первый раз,
 * получил бы внутри Telegram широкий хром сайта.
 *
 * Приложению WeSetup (приписка `WeSetupApp/…` в User-Agent) кука
 * ставится на любом пути: первый же ответ на `/mini?src=app` и любая
 * страница кабинета после него — в оболочке, без перезагрузки.
 */
function markMiniShell(req: NextRequest, res: NextResponse): void {
  const { pathname } = req.nextUrl;
  const app = isMobileAppUserAgent(requestUserAgent(req));
  if (!isMiniPath(pathname) && !app) {
    return;
  }
  // По фоновым подгрузкам `/mini/*` с монитора — не ставим (`isBackgroundNextRequest`).
  if (!app && isBackgroundNextRequest(req.headers, req.nextUrl.search)) return;
  if (isMiniShellValue(req.cookies.get(MINI_SHELL_COOKIE)?.value)) return;

  // Telegram открывает мини-приложение во фрейме: на https кука доедет
  // только с `SameSite=None; Secure` (см. lib/mini-shell-cookie.ts).
  const secure =
    (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol).startsWith(
      "https"
    );
  res.cookies.set({
    name: MINI_SHELL_COOKIE,
    value: MINI_SHELL_VALUE,
    path: "/",
    sameSite: secure ? "none" : "lax",
    secure,
  });
}

function partnerDenied(req: NextRequest, reason: string): NextResponse {
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: reason, code: "partner_access_denied" },
      { status: 403 },
    );
  }
  const url = new URL("/partner/denied", req.url);
  url.searchParams.set("reason", reason);
  url.searchParams.set("from", req.nextUrl.pathname);
  return NextResponse.redirect(url);
}


/**
 * Global proxy (Next 16: файл `proxy.ts`, раньше — `middleware.ts`;
 * на dev-сервере устаревшая конвенция не выполнялась вовсе, и guard
 * партнёра там не срабатывал).
 *
 * 1. `/root/*` is the platform superadmin area. Non-root requests get a plain
 *    404 so customer users can't even probe for the URL's existence (we
 *    intentionally don't redirect — a 302 back to /dashboard would reveal the
 *    route exists). Anonymous requests also 404: if there's no session, they
 *    aren't root either, and we still don't want to leak.
 *
 * 2. `/api/root/*` is the matching API surface; same 404 policy.
 *
 * We decode the JWT manually (not via getToken) so the fallback cookie names
 * (sessions issued before the single-cookie switch) keep working.
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // www.wesetup.ru → wesetup.ru: один канонический адрес (SEO и cookies).
  // Host берём из заголовка запроса — за nginx `req.nextUrl` может быть localhost.
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  if (host.startsWith("www.")) {
    const url = new URL(`https://${host.slice(4)}${pathname}${req.nextUrl.search}`);
    return NextResponse.redirect(url, 308);
  }

  // Трейлинг-слеш обрабатываем вручную: автоматический редирект
  // выключен в next.config.ts (`skipTrailingSlashRedirect`), потому что
  // он срабатывал раньше middleware и ломал приём оплаты.
  //
  // ResultURL Робокассы прописан в кабинете как
  // `https://wesetup.ru/payment/`. На редирект 308 Робокасса не идёт —
  // уведомления терялись, и оплаченные заказы навсегда оставались
  // в статусе pending. Этот путь переписываем без редиректа, всем
  // остальным сохраняем прежнее поведение.
  if (pathname === "/payment/") {
    const url = req.nextUrl.clone();
    url.pathname = "/payment";
    return NextResponse.rewrite(url);
  }
  if (pathname.length > 1 && pathname.endsWith("/")) {
    // URL строим из req.url, а не из nextUrl.clone(): клон сохраняет
    // исходный путь со слешем, и редирект зацикливается сам на себя.
    const url = new URL(req.url);
    url.pathname = pathname.replace(/\/+$/, "");
    return NextResponse.redirect(url, 308);
  }

  // Слитые дубли страниц (один запрос — одна страница): постоянный 301,
  // параметры адреса (utm и т. п.) сохраняем.
  const seoTarget = seoRedirectTarget(pathname);
  if (seoTarget) {
    const url = new URL(req.url);
    url.pathname = seoTarget;
    return NextResponse.redirect(url, 301);
  }

  // Markdown для ИИ-агентов: явный суффикс `.md` (`/pricing.md`, `/blog/slug.md`,
  // `/baza-znaniy/slug.md`) или контент-негоциация `Accept: text/markdown` на
  // кешируемых промо-страницах. Отдаётся из JSON-кеша без единого SELECT к БД.
  if (req.method === "GET" || req.method === "HEAD") {
    const mdTarget = resolvePromoMarkdownTarget(pathname);
    if (mdTarget) {
      const rewriteUrl = req.nextUrl.clone();
      rewriteUrl.pathname = "/promo-md";
      rewriteUrl.search = "";
      rewriteUrl.searchParams.set("target", mdTarget);
      rewriteUrl.searchParams.set("via", "ext");
      return NextResponse.rewrite(rewriteUrl);
    }
    if (isPublicCacheablePage(pathname) && prefersMarkdown(req.headers.get("accept"))) {
      const rewriteUrl = req.nextUrl.clone();
      rewriteUrl.pathname = "/promo-md";
      rewriteUrl.search = "";
      rewriteUrl.searchParams.set("target", pathname);
      rewriteUrl.searchParams.set("via", "accept");
      return NextResponse.rewrite(rewriteUrl);
    }
  }

  // Та же кука, что у `getServerSession` проекта и next-auth: актуальное
  // имя сессии, устаревшие — только если его нет. Раньше первой шла своя
  // кука входов, и после входа другим аккаунтом через next-auth proxy
  // видел прежнего человека, а страницы — нового.
  const rawToken = pickSessionCookie((name) => req.cookies.get(name)?.value)?.value;

  // Оболочка мини-приложения: страницы кабинета открыты в телефоне.
  // Права она НЕ меняет — меняет только, куда вести отказ: на сайте это
  // `/login` и `/journals`, в приложении — его собственный главный экран.
  // Приложение WeSetup — оболочка всегда, даже на самом первом запросе,
  // когда куки ещё нет.
  const miniShell =
    isMiniShellValue(req.cookies.get(MINI_SHELL_COOKIE)?.value) ||
    isMobileAppUserAgent(requestUserAgent(req));

  if (!rawToken) {
    // Первый запуск приложения без входа — сразу на вход, без «Открываем кабинет…».
    const coldStart = appColdStartRedirect({
      userAgent: requestUserAgent(req),
      pathname,
      search: req.nextUrl.search,
      hasSession: false,
      kioskDevice: Boolean(req.cookies.get(KIOSK_DEVICE_COOKIE)?.value),
    });
    if (coldStart) return NextResponse.redirect(new URL(coldStart, req.url));
    // Приложение на входе сайта (сюда ведут QR-страницы в режиме «через
    // вход»): у приложения свой вход — по телефону или почте, с тем же
    // возвратом. Вход сайта — только по почте, сотрудник с телефоном там
    // застревал.
    if (pathname === "/login" && isMobileAppUserAgent(requestUserAgent(req))) {
      return NextResponse.redirect(
        new URL(
          appLoginHref(
            req.nextUrl.searchParams.get("next") ??
              req.nextUrl.searchParams.get("callbackUrl")
          ),
          req.url
        )
      );
    }
    if (miniShell && isStaffRestrictedWebPath(pathname)) {
      return NextResponse.redirect(
        new URL(miniShellSignInHref(pathname), req.url)
      );
    }
    if (pathname.startsWith("/root") || pathname.startsWith("/api/root")) {
      return NextResponse.rewrite(new URL("/404", req.url), { status: 404 });
    }
    return ownJournalSignIn(req, pathname) ?? withRequestContext(req, null);
  }

  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET;
  if (!secret) {
    if (pathname.startsWith("/root") || pathname.startsWith("/api/root")) {
      return NextResponse.rewrite(new URL("/404", req.url), { status: 404 });
    }
    return withRequestContext(req, null);
  }

  const token = await decode({ token: rawToken, secret }).catch(() => null);
  if (pathname.startsWith("/root") || pathname.startsWith("/api/root")) {
    // Superadmin — everything; delegated staff — their sections only
    // (src/lib/platform-access.ts). requireRoot() re-checks against the DB.
    const viewer = {
      // Администратор платформы (все разделы) — как владелец; охват роли
      // и активность requireRoot()/requireSuperRoot() перепроверяют по БД.
      superadmin: token?.isRoot === true || (token ? canImpersonateFromToken(token) : false),
      sections: normalizePlatformSections(token?.platformSections),
    };
    if (token && !viewer.superadmin && pathname === "/root" && hasPlatformPanel(viewer) && !canAccessPlatformPath(viewer, pathname)) {
      return NextResponse.redirect(new URL(platformHomeHref(viewer), req.url));
    }
    if (!token || !canAccessPlatformPath(viewer, pathname, req.method)) {
      return NextResponse.rewrite(new URL("/404", req.url), { status: 404 });
    }
    return withRequestContext(req, null, token.id ?? token.sub);
  }

  // Мастер-кабинет справочников (orgKind="directory" в токене): сотрудник
  // бэк-офиса видит только /master, остальные страницы → /master, API → 403.
  // Обычной сессии /master закрыт. Решение — чистая функция с тестом.
  if (token) {
    const directory = evaluateDirectoryRequest(pathname, token.orgKind);
    if (directory.action === "deny") {
      return NextResponse.json({ error: directory.error }, { status: directory.status });
    }
    if (directory.action === "redirect") {
      return NextResponse.redirect(new URL(directory.location, req.url));
    }
    // Руководитель точки (фаза 2 «Офис и точки»): общие разделы компании
    // — офису. Решение — чистая функция с тестом (lib/point-scope.ts).
    const scoped = evaluatePointScopeRequest({ method: req.method, pathname, pointScope: token.pointScope });
    if (scoped.action === "deny") {
      return NextResponse.json({ error: scoped.error }, { status: scoped.status });
    }
    if (scoped.action === "redirect") {
      // `?denied=` — «Сегодня» точки один раз объяснит, почему сюда увели.
      return NextResponse.redirect(new URL(deniedRedirectLocation(scoped.location, pathname), req.url));
    }
    // «Наблюдатель» (2026-12-16): только смотрит — изменения 403, страницы
    // чужих разделов уводят на первый свой. Второй рубеж — getServerSession.
    const observerSections = parseObserverSections(token.observerSections);
    if (observerSections) {
      const observed = evaluateObserverRequest({ method: req.method, pathname, sections: observerSections });
      if (observed.action === "deny") {
        return NextResponse.json({ error: observed.error, code: observed.code }, { status: observed.status });
      }
      if (observed.action === "redirect") {
        return NextResponse.redirect(new URL(deniedRedirectLocation(observed.location, pathname), req.url));
      }
    }
    // Контроль-группа (2026-12-17): проверяет и назначает, но не заполняет
    // и не меняет данные — изменения 403, кроме своей работы. Второй рубеж —
    // getServerSession (пресет из БД).
    const controlGroup = controlGroupGuardApplies({
      permissionPreset: token.permissionPreset,
      isRoot: token.isRoot === true,
      elevated:
        (typeof token.actingAsOrganizationId === "string" && token.actingAsOrganizationId.length > 0) ||
        Boolean(token.partnerAccess),
    });
    if (controlGroup) {
      const verdict = evaluateControlGroupRequest({ method: req.method, pathname });
      if (verdict.action === "deny") {
        return NextResponse.json({ error: verdict.error, code: verdict.code }, { status: verdict.status });
      }
    }
  }

  // Партнёр в кабинете клиента: claim действует, только пока активная
  // организация совпадает с организацией из claim'а. Уровень «просмотр»
  // режет мутации здесь (первый слой) и в getServerSession (второй —
  // с живым уровнем из БД).
  const rawClaim = token ? parsePartnerAccessClaim(token.partnerAccess) : null;
  const claim =
    rawClaim &&
    typeof token?.activeOrganizationId === "string" &&
    token.activeOrganizationId === rawClaim.organizationId
      ? rawClaim
      : null;
  if (claim) {
    const verdict = evaluatePartnerRequest({
      method: req.method,
      pathname,
      claim,
    });
    if (!verdict.allow) return partnerDenied(req, verdict.reason);
  }

  if (!token) {
    // Сессия не читается (истекла, чужой ключ) — как без входа.
    return ownJournalSignIn(req, pathname) ?? withRequestContext(req, claim);
  }
  if (!isStaffRestrictedWebPath(pathname)) {
    return withRequestContext(req, claim, token.id ?? token.sub);
  }

  const actor = {
    // В кабинете клиента партнёр работает как руководство независимо
    // от своей роли в домашней организации.
    // «Разрешение менять настройки» — как руководство (2026-09-22).
    // Администратор платформы, вошедший в кабинет клиента («Войти»), — тоже.
    role:
      claim ||
      token.canManageSettings === true ||
      parseObserverSections(token.observerSections) ||
      (typeof token.actingAsOrganizationId === "string" && token.actingAsOrganizationId && canImpersonateFromToken(token))
        ? "owner"
        : typeof token.role === "string"
          ? token.role
          : null,
    isRoot: token.isRoot === true,
  };
  if (hasFullWorkspaceAccess(actor) || canAccessWebPath(actor, pathname)) {
    return withRequestContext(req, claim, token.id ?? token.sub);
  }

  // В приложении «нет прав на раздел» — это возврат на его главный
  // экран: списка журналов сайта там нет, и человек упёрся бы в чужой хром.
  // `?denied=` — страница приземления один раз объяснит, что раздел закрыт
  // (раньше уводили молча, и было непонятно, что произошло).
  return NextResponse.redirect(
    new URL(deniedRedirectLocation(miniShell ? "/mini" : "/journals", pathname), req.url)
  );
}

export const config = {
  // Next.js 16 path-to-regexp misses the bare `/root` and `/api/root/<handler>`
  // segments no matter how we list them (`/root`, `/root/:path*`, `/root{/:path*}`
  // all leak anon probes to the page layer, which then 307s to /login and
  // leaks the section's existence). Catch every request that isn't a Next.js
  // internal asset instead, and let the early `startsWith` check above exit
  // in a single string-compare for the 99.9% of traffic that isn't `/root`.
  matcher: ["/((?!_next/|favicon\\.ico$).*)"],
};
