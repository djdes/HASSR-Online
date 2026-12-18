import type { NextAuthOptions, Session } from "next-auth";
import { decode } from "next-auth/jwt";
import { cookies } from "next/headers";
import { pickSessionCookie } from "@/lib/auth-cookies";
import { evaluatePartnerRequest } from "@/lib/partners/access-guard";
import { evaluatePointScopeRequest } from "@/lib/point-scope";
import { evaluateObserverRequest, parseObserverSections } from "@/lib/observer-access";
import { controlGroupGuardApplies, evaluateControlGroupRequest } from "@/lib/control-group-guard";
import { isSessionVersionCurrent } from "@/lib/session-version";
import { PARTNER_HEADER_METHOD, PARTNER_HEADER_PATH } from "@/lib/partners/request-context";

export async function getServerSession(
  options?: NextAuthOptions
): Promise<Session | null> {
  const cookieStore = await cookies();
  // Та же кука, что у proxy и next-auth (`useSession`): актуальное имя,
  // прочие — только если его нет (`lib/auth-cookies.ts`).
  const rawToken = pickSessionCookie((name) => cookieStore.get(name)?.value)?.value;

  if (!rawToken) {
    return null;
  }

  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET;
  if (!secret) {
    return null;
  }

  const token = await decode({
    token: rawToken,
    secret,
  });

  if (!token) {
    return null;
  }
  // Общий планшет: киоск-сессия живёт до `lockAt`. После бездействия (или
  // явного выхода) сервер её не видит — киоск требует ПИН заново, и «повар
  // второй смены» не допишет журнал под именем первого. Срабатывает только
  // при клейме `kiosk`; обычные сессии сюда не попадают.
  if (token.kiosk === true) {
    const lockAt = typeof token.lockAt === "number" ? token.lockAt : 0;
    if (!lockAt || lockAt < Date.now()) {
      return null;
    }
  }
  // Сессия отозвана («Завершить все сессии») — для сервера её нет.
  const tokenUserId = typeof token.id === "string" ? token.id : String(token.sub ?? "");
  if (!(await isSessionVersionCurrent(tokenUserId, token.sv))) {
    return null;
  }

  const session: Session = {
    user: {
      id: typeof token.id === "string" ? token.id : String(token.sub ?? ""),
      role: typeof token.role === "string" ? token.role : "",
      organizationId:
        typeof token.organizationId === "string" ? token.organizationId : "",
      organizationName:
        typeof token.organizationName === "string"
          ? token.organizationName
          : "",
      isRoot: token.isRoot === true,
      actingAsOrganizationId:
        typeof token.actingAsOrganizationId === "string"
          ? token.actingAsOrganizationId
          : null,
      permissionPreset:
        typeof token.permissionPreset === "string"
          ? token.permissionPreset
          : null,
      orgPresetOverrides: null,
      kioskDeviceId:
        token.kiosk === true && typeof token.deviceId === "string" ? token.deviceId : null,
      name: typeof token.name === "string" ? token.name : null,
      email: typeof token.email === "string" ? token.email : null,
      image: null,
    },
    expires:
      typeof token.exp === "number"
        ? new Date(token.exp * 1000).toISOString()
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  };

  if (options?.callbacks?.session) {
    const callback = options.callbacks.session as (
      ...args: unknown[]
    ) => Promise<Session> | Session;
    const resolved = await callback({ session, token });
    return enforceControlGroupGuard(
      await enforceObserverGuard(await enforcePointScopeGuard(await enforcePartnerWriteGuard(resolved)))
    );
  }

  return session;
}

/**
 * Второй рубеж для «Наблюдателя» (2026-12-16). Proxy режет изменения по
 * разделам из cookie, а здесь — по роли, перечитанной из БД в
 * session-callback: роль только что поставили, а токен ещё старый —
 * изменяющий запрос всё равно не получит сессию (обработчик ответит 401).
 */
async function enforceObserverGuard(session: Session | null): Promise<Session | null> {
  const sections = session?.user?.observerSections;
  if (!session || !sections) return session;
  const { headers } = await import("next/headers");
  const requestHeaders = await headers().catch(() => null);
  if (!requestHeaders) return session;
  const method = requestHeaders.get(PARTNER_HEADER_METHOD);
  const pathname = requestHeaders.get(PARTNER_HEADER_PATH);
  if (!method || !pathname) return session;
  const verdict = evaluateObserverRequest({ method, pathname, sections: parseObserverSections(sections) ?? [] });
  return verdict.action === "deny" ? null : session;
}

/**
 * Второй рубеж для контроль-группы (ревью ролей 2026-12-17): пресет только
 * что поставили, а в токене старый — изменяющий запрос мимо своей работы
 * всё равно не получит сессию (обработчик ответит 401).
 */
async function enforceControlGroupGuard(session: Session | null): Promise<Session | null> {
  if (!session?.user) return session;
  const applies = controlGroupGuardApplies({
    permissionPreset: session.user.permissionPreset,
    isRoot: session.user.isRoot === true,
    elevated: Boolean(session.user.actingAsOrganizationId) || Boolean(session.user.partnerAccess),
  });
  if (!applies) return session;
  const { headers } = await import("next/headers");
  const requestHeaders = await headers().catch(() => null);
  if (!requestHeaders) return session;
  const method = requestHeaders.get(PARTNER_HEADER_METHOD);
  const pathname = requestHeaders.get(PARTNER_HEADER_PATH);
  if (!method || !pathname) return session;
  return evaluateControlGroupRequest({ method, pathname }).action === "deny" ? null : session;
}

/**
 * Второй рубеж для руководителя точки (аудит 2026-11-01). Proxy закрывает
 * ему изменения общих разделов компании по `pointScope` из cookie, а здесь —
 * по точкам, перечитанным из БД в session-callback: устаревший или
 * подделанный токен без точек не открывает общие настройки компании.
 * Изменяющий запрос к такому API сессии не получает (как у партнёра ниже).
 */
async function enforcePointScopeGuard(session: Session | null): Promise<Session | null> {
  if (!session?.user?.pointScope?.length) return session;
  const { headers } = await import("next/headers");
  const requestHeaders = await headers().catch(() => null);
  if (!requestHeaders) return session;
  const method = requestHeaders.get(PARTNER_HEADER_METHOD);
  const pathname = requestHeaders.get(PARTNER_HEADER_PATH);
  if (!method || !pathname) return session;
  const verdict = evaluatePointScopeRequest({ method, pathname, pointScope: session.user.pointScope });
  return verdict.action === "deny" ? null : session;
}

/**
 * Второй рубеж для партнёра в кабинете клиента (первый — middleware по
 * claim'у из cookie). Здесь уровень уже перечитан из БД в session-callback:
 * если клиент только что понизил доступ до «просмотр», мутирующий запрос
 * не получит сессию вовсе — обработчик ответит 401/403.
 */
async function enforcePartnerWriteGuard(session: Session | null): Promise<Session | null> {
  const access = session?.user?.partnerAccess;
  if (!session || !access) return session;
  const { headers } = await import("next/headers");
  const requestHeaders = await headers().catch(() => null);
  if (!requestHeaders) return session;
  const method = requestHeaders.get(PARTNER_HEADER_METHOD);
  const pathname = requestHeaders.get(PARTNER_HEADER_PATH);
  if (!method || !pathname) return session;
  const verdict = evaluatePartnerRequest({
    method,
    pathname,
    claim: {
      partnerId: access.partnerId,
      organizationId: access.organizationId,
      level: access.level,
    },
  });
  return verdict.allow ? session : null;
}
