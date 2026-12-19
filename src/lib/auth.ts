import { type NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { clientIpFromHeaderBag } from "@/lib/client-ip";
import { recordLogin } from "@/lib/login-trace";
import { getSessionVersion, isSessionVersionCurrent } from "@/lib/session-version";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { getPermissionRole } from "@/lib/user-roles";
import { verifyTelegramInitData } from "@/lib/telegram-init-data";
import { telegramSignInMessageFor } from "@/lib/telegram-auth-messages";
import { sessionCookieName } from "@/lib/auth-cookies";
import { parsePointScope } from "@/lib/point-scope";
import { canEnterClientCabinetsAsUser, effectivePlatformSections } from "@/lib/platform-access";
import { twoFactorRequired } from "@/lib/two-factor";

/** User-Agent из мешка заголовков NextAuth (настоящего Request здесь нет). */
function userAgentFromHeaderBag(headers: unknown): string | null {
  if (!headers || typeof headers !== "object") return null;
  const value = (headers as Record<string, unknown>)["user-agent"];
  return typeof value === "string" ? value : null;
}

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
    maxAge: 365 * 24 * 60 * 60,
    updateAge: 24 * 60 * 60,
  },
  jwt: {
    maxAge: 365 * 24 * 60 * 60,
  },
  cookies: {
    sessionToken: {
      // Одно имя на всё приложение: его же ставят свои входы
      // (`issue-session.ts`) и читают proxy и `getServerSession` проекта.
      name: sessionCookieName(),
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
        secure: process.env.NODE_ENV === "production",
      },
    },
    csrfToken: {
      name:
        process.env.NODE_ENV === "production"
          ? "__Host-haccp-online.csrf-token"
          : "haccp-online.csrf-token",
      options: {
        httpOnly: false,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
    callbackUrl: {
      name:
        process.env.NODE_ENV === "production"
          ? "__Secure-haccp-online.callback-url"
          : "haccp-online.callback-url",
      options: {
        httpOnly: false,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Введите email и пароль");
        }

        // Защита от brute-force: 5 попыток на email за 5 минут.
        // Lazy-import — rate-limit Map не должна быть в server bundle
        // если функция не вызвана.
        const { loginRateLimiter } = await import("@/lib/rate-limit");
        const emailKey = `login:${credentials.email.toLowerCase().trim()}`;
        if (!loginRateLimiter.consume(emailKey)) {
          throw new Error(
            "Слишком много попыток входа. Подождите 5 минут или восстановите пароль."
          );
        }

        const user = await db.user.findUnique({
          where: { email: credentials.email },
          include: { organization: true },
        });

        // Anti-enumeration: всегда делаем bcrypt.compare, даже если
        // юзер не найден или неактивен. Иначе атакующий замеряет
        // timing — отсутствующий email отвечает за <5 ms, существующий
        // ~100 ms — и enumerate'ит реестр email'ов через NextAuth-провайдер.
        // То же поведение, что в /api/auth/login (которое уже было
        // hardened DUMMY_BCRYPT_HASH'ом).
        const DUMMY_BCRYPT_HASH =
          "$2a$10$CwTycUXWue0Thq9StjUM0uJ8.lllkbczy3.0qVxgApY/I5p9mElqS";
        const passwordHashToCheck = user?.passwordHash ?? DUMMY_BCRYPT_HASH;
        const isPasswordValid = await bcrypt.compare(
          credentials.password,
          passwordHashToCheck
        );

        // Сотрудник в архиве не входит (как в verifyEmailPassword): раньше
        // уволенный с флагом isActive входил этим провайдером (ревью 2026-12-17).
        if (!user || !user.isActive || user.archivedAt || !isPasswordValid) {
          throw new Error("Неверный email или пароль");
        }

        // Вход с кодом из Telegram идёт только через форму входа
        // (/api/auth/login и /api/mini/login спрашивают код). Этот
        // провайдер кода не спрашивает — без проверки он пускал по
        // одному паролю в аккаунт, где включено подтверждение входа.
        if (twoFactorRequired(user)) {
          throw new Error(
            "Для этого аккаунта вход подтверждается кодом в Telegram — войдите через форму входа"
          );
        }

        // Отметка о входе для /root/metrics. NextAuth не даёт сюда
        // настоящий Request — только мешок заголовков от адаптера.
        await recordLogin(user.id, clientIpFromHeaderBag(req?.headers), {
          userAgent: userAgentFromHeaderBag(req?.headers),
          method: "password",
        });

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: getPermissionRole(user.role),
          organizationId: user.organizationId,
          organizationName: user.organization.name,
          isRoot: user.isRoot === true,
          permissionPreset: user.permissionPreset ?? null,
        };
      },
    }),
    // Second CredentialsProvider: Telegram Mini App sign-in. The client sends
    // the raw `window.Telegram.WebApp.initData` string as the sole credential;
    // we verify its HMAC against TELEGRAM_BOT_TOKEN and map the TG user id to
    // an existing User via `telegramChatId`. No auto-provisioning — the bot's
    // `/start inv_<token>` handler is the only place that binds new users.
    CredentialsProvider({
      id: "telegram",
      name: "Telegram",
      credentials: {
        initData: { label: "initData", type: "text" },
      },
      async authorize(credentials, req) {
        const initData = credentials?.initData;
        if (!initData) {
          throw new Error("Не найдены данные Telegram");
        }
        const verified = verifyTelegramInitData(initData);
        if (!verified.ok) {
          // Разные причины — разные действия человека. Просроченная
          // подпись (приложение висело открытым больше суток) лечится
          // повторным открытием из бота, а не кнопкой «ещё раз»;
          // несошедшаяся подпись — тем же самым, но текст другой.
          throw new Error(telegramSignInMessageFor(verified.error));
        }
        const chatIdStr = String(verified.data.user.id);
        // Сбой базы не должен долетать до экрана входа как есть: next-auth
        // отдаёт текст исключения клиенту, и человек видел сырое
        // «Invalid `db.user.findFirst()` invocation…» вместо объяснения.
        const user = await db.user
          .findFirst({
            where: { telegramChatId: chatIdStr, isActive: true, archivedAt: null },
            include: { organization: true },
          })
          .catch((error: unknown) => {
            console.error("[auth:telegram] user lookup failed", error);
            throw new Error(
              "Не удалось проверить вход — сервис временно недоступен. Попробуйте ещё раз через минуту."
            );
          });
        if (!user) {
          throw new Error(
            "Аккаунт не связан с Telegram. Получите приглашение у руководителя."
          );
        }
        await recordLogin(user.id, clientIpFromHeaderBag(req?.headers), {
          userAgent: userAgentFromHeaderBag(req?.headers),
          method: "telegram",
        });
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: getPermissionRole(user.role),
          organizationId: user.organizationId,
          organizationName: user.organization.name,
          isRoot: user.isRoot === true,
          permissionPreset: user.permissionPreset ?? null,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        const u = user as {
          id: string;
          role: string;
          organizationId: string;
          organizationName: string;
          isRoot?: boolean;
          permissionPreset?: string | null;
        };
        token.id = u.id;
        token.role = u.role;
        token.organizationId = u.organizationId;
        token.organizationName = u.organizationName;
        token.isRoot = u.isRoot === true;
        token.permissionPreset = u.permissionPreset ?? null;
        token.actingAsOrganizationId = null;
        // Организация, в которой человек работал в прошлый раз. Членство
        // проверяем при переключении (POST /api/me/active-organization),
        // а здесь — при входе: доступ могли отозвать, пока он был офлайн.
        token.activeOrganizationId = await resolveActiveOrganizationId(
          u.id,
          u.organizationId,
        );
        token.sv = await getSessionVersion(u.id);
      }
      // «Разрешение менять настройки» (2026-09-22) перечитываем на каждом
      // обращении: руководитель выдал или снял галку — действует сразу, без
      // перевхода (в т.ч. для proxy, который читает только токен).
      if (token.id) {
        try {
          const { db } = await import("@/lib/db");
          const flags = await db.user.findUnique({
            where: { id: String(token.id) },
            select: {
              canManageSettings: true,
              organizationId: true,
              buildingIds: true,
              managedBuildingIds: true,
              platformSections: true,
              canEditTranslations: true,
              permissionPreset: true,
              observerSections: true,
              organization: { select: { observerSections: true } },
            },
          });
          token.canManageSettings = flags?.canManageSettings === true;
          // Роль-пресет тоже свежая: proxy закрывает запись контроль-группе
          // по claim'у токена (ревью ролей 2026-12-17).
          if (flags) token.permissionPreset = flags.permissionPreset ?? null;
          // Разделы панели платформы (/root), выданные владельцем, и «Переводы»
          // переводчика: proxy читает только токен, поэтому кладём их сюда;
          // requireRoot() сверяет с БД.
          token.platformSections = flags ? effectivePlatformSections(flags) : [];
          // Домашняя организация сменилась (организацию слили в точку
          // другой — OrganizationMerge): токен переезжает следом, без
          // перевхода. Прежняя организация больше не активна.
          if (flags?.organizationId && flags.organizationId !== token.organizationId) {
            if (token.activeOrganizationId === token.organizationId) token.activeOrganizationId = null;
            token.organizationId = flags.organizationId;
          }
          // Руководитель точки (фаза 2 «Офис и точки»): только в домашней
          // организации — в чужой человек работает по членству, а ROOT и
          // партнёр видят всё.
          const home =
            token.isRoot !== true &&
            !token.actingAsOrganizationId &&
            !token.partnerAccess &&
            (!token.activeOrganizationId || token.activeOrganizationId === token.organizationId);
          const { computePointScope } = await import("@/lib/point-scope.server");
          token.pointScope = home && flags ? await computePointScope(flags) : null;
          // «Наблюдатель» (2026-12-16): proxy читает только токен — кладём
          // сюда его разделы; null — не наблюдатель. Партнёр в кабинете
          // клиента и администратор платформы по «Войти» — руководство.
          const { sessionObserverSections } = await import("@/lib/observer-access");
          const partnerInClient =
            !!token.partnerAccess &&
            typeof token.activeOrganizationId === "string" &&
            token.activeOrganizationId === token.partnerAccess.organizationId;
          token.observerSections = flags
            ? sessionObserverSections({
                permissionPreset: flags.permissionPreset,
                isRoot: token.isRoot === true,
                elevated: Boolean(token.actingAsOrganizationId) || partnerInClient,
                userSections: flags.observerSections,
                orgSections: flags.organization?.observerSections,
              })
            : null;
        } catch {
          /* оставляем прежнее значение */
        }
      }
      // Переключение организации и вход партнёра пишут claim'ы на сервере,
      // после проверки членства и привязки (`rewriteSessionClaims`,
      // lib/session-token.ts). Из `update()` клиента (`POST /api/auth/session`)
      // `activeOrganizationId` и `partnerAccess` не берём (аудит 2026-11-01):
      // тело запроса пишет сам человек, и вписанный claim снимал с
      // руководителя точки `pointScope` — proxy переставал закрывать ему
      // общие разделы компании.
      // Impersonation: root clicks "View as <org>" or "Stop" and the
      // client calls `update({ actingAsOrganizationId: ... })`. NextAuth v4
      // routes that through the jwt callback with trigger === "update".
      if (trigger === "update" && session && typeof session === "object") {
        // Только владелец: администратор входит через /api/root/impersonate,
        // где проверка прав и запись в аудит, а не через update() клиента.
        if ("actingAsOrganizationId" in session && token.isRoot) {
          const next = session.actingAsOrganizationId;
          token.actingAsOrganizationId =
            typeof next === "string" && next.length > 0 ? next : null;
        }
      }
      // Мастер-кабинет справочников: вид активной организации — в токен
      // (вход, смена организации, каждое обновление сессии). Proxy читает
      // только токен и по нему пускает сессию кабинета лишь в /master.
      try {
        const { readOrgKind } = await import("@/lib/master-directory");
        const { tokenActiveOrgId } = await import("@/lib/master-directory-access");
        token.orgKind = await readOrgKind(tokenActiveOrgId(token));
      } catch {
        /* оставляем прежнее значение */
      }
      return token;
    },
    async session({ session, token }) {
      // «Завершить все сессии»: токен старой версии больше не сессия.
      // null — клиент (useSession) считает себя разлогиненным.
      if (!(await isSessionVersionCurrent(String(token.id ?? token.sub ?? ""), token.sv))) {
        return null as unknown as typeof session;
      }
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.organizationId = token.organizationId as string;
        session.user.organizationName = token.organizationName as string;
        session.user.isRoot = token.isRoot === true;
        session.user.permissionPreset =
          typeof token.permissionPreset === "string" ? token.permissionPreset : null;
        session.user.actingAsOrganizationId =
          typeof token.actingAsOrganizationId === "string"
            ? token.actingAsOrganizationId
            : null;
        session.user.activeOrganizationId =
          typeof token.activeOrganizationId === "string"
            ? token.activeOrganizationId
            : null;
        session.user.partnerAccess = null;
        session.user.orgPresetOverrides = null;
        // «Войти» в кабинет клиента — владельцу и администратору платформы
        // (все разделы панели). Администратора перепроверяем по БД на каждом
        // запросе: сняли разделы — claim гаснет сразу, без перевхода.
        if (session.user.actingAsOrganizationId && !session.user.isRoot) {
          const admin = await db.user
            .findUnique({
              where: { id: session.user.id },
              select: {
                platformSections: true,
                canEditTranslations: true,
                isActive: true,
                archivedAt: true,
                platformRole: { select: { scope: true } },
              },
            })
            .catch(() => null);
          // Та же проверка, что и у кнопки «Войти» в панели.
          if (!admin || !canEnterClientCabinetsAsUser(admin)) {
            session.user.actingAsOrganizationId = null;
          }
        }
        session.user.kioskDeviceId =
          token.kiosk === true && typeof token.deviceId === "string" ? token.deviceId : null;
        session.user.canManageSettings = token.canManageSettings === true;
        session.user.platformSections = Array.isArray(token.platformSections)
          ? token.platformSections.filter((item): item is string => typeof item === "string")
          : [];
        session.user.orgKind = token.orgKind === "directory" ? "directory" : "regular";
        session.user.pointScope = parsePointScope(token.pointScope);
        // «Наблюдатель»: из токена, если БД ниже не ответит.
        session.user.observerSections = Array.isArray(token.observerSections)
          ? token.observerSections.filter((item): item is string => typeof item === "string")
          : null;
        // Галка «Разрешение менять настройки» = права руководителя в своей
        // организации: одна галка вместо уровней доступа.
        if (token.canManageSettings === true && !session.user.isRoot) {
          const { isManagementRole: isMgmt } = await import("@/lib/user-roles");
          if (!isMgmt(session.user.role)) session.user.role = "owner";
        }

        let observerSource: { userSections: unknown; orgSections: unknown } | null = null;
        // Рабочая организация сети (не мастер-кабинет): «Роль» там — домашняя.
        let viaRegularMember = false;
        // Live-refresh organizationName + permissionPreset из БД. JWT
        // кэширует на момент login и больше не обновляется, поэтому
        // переименование org или смена preset'а админом «прилипает» к
        // юзеру до релогина. Один запрос (org + user fields) решает.
        try {
          const { db } = await import("@/lib/db");
          // Членство перепроверяем на КАЖДОМ запросе, а не только при
          // логине: доступ к соседней точке могли отозвать минуту назад,
          // а cookie с claim'ом живёт неделями. Не сошлось — молча
          // возвращаем человека в домашнюю организацию.
          if (
            session.user.activeOrganizationId &&
            session.user.activeOrganizationId !== session.user.organizationId
          ) {
            // Членство в соседней организации даёт права руководства, только
            // пока человек — руководство дома (как при выдаче членства):
            // понизили до повара — там он больше не руководитель (ревью
            // 2026-12-17). Роль в токене свежая — смена роли завершает сессии
            // (bumpSessionVersion). Мастер-кабинет справочников — не то:
            // доступ туда владелец даёт любому сотруднику объекта.
            // Одно правило для всех каналов (`lib/org-membership.ts`).
            const { decideOrgMembership } = await import("@/lib/org-membership");
            const member = await db.organizationMember.findUnique({
              where: {
                userId_organizationId: {
                  userId: session.user.id,
                  organizationId: session.user.activeOrganizationId,
                },
              },
              select: { organization: { select: { kind: true } } },
            });
            const decision = decideOrgMembership({
              homeOrganizationId: session.user.organizationId,
              organizationId: session.user.activeOrganizationId,
              homeRole: typeof token.role === "string" ? token.role : null,
              membership: member ? { organizationKind: member.organization.kind } : null,
            });
            if (!decision.ok) {
              // Не член — возможно, это партнёр, открывший кабинет
              // клиента. Привязку и уровень перечитываем из БД на каждый
              // запрос: клиент мог отвязать консультанта минуту назад.
              const { parsePartnerAccessClaim } = await import(
                "@/lib/partners/access-guard"
              );
              const { resolvePartnerSessionAccess } = await import(
                "@/lib/partners/session-access"
              );
              const claim = parsePartnerAccessClaim(token.partnerAccess);
              const partnerAccess =
                claim && claim.organizationId === session.user.activeOrganizationId
                  ? await resolvePartnerSessionAccess(session.user.id, claim)
                  : null;
              if (partnerAccess) {
                session.user.partnerAccess = partnerAccess;
                session.user.role = "owner";
              } else {
                session.user.activeOrganizationId = null;
              }
            } else {
              // Права в чужой организации берём из членства, а не из
              // домашней роли: и владелец сети, и приглашённый
              // руководитель работают там как руководство. В сессии
              // роль руководителя называется "owner"
              // (см. getPermissionRole в lib/user-roles.ts).
              session.user.role = "owner";
              viaRegularMember = decision.via === "member" && !decision.directory;
            }
          }
          const activeOrgId =
            typeof session.user.actingAsOrganizationId === "string" &&
            session.user.actingAsOrganizationId.length > 0
              ? session.user.actingAsOrganizationId
              : session.user.activeOrganizationId ||
                session.user.organizationId;
          if (activeOrgId) {
            const fresh = await db.organization.findUnique({
              where: { id: activeOrgId },
              select: { name: true, presetCapabilitiesJson: true, kind: true, locale: true },
            });
            if (fresh?.name) {
              session.user.organizationName = fresh.name;
            }
            if (fresh) {
              session.user.organizationLocale = fresh.locale;
              session.user.orgKind = fresh.kind === "directory" ? "directory" : "regular";
            }
            session.user.orgPresetOverrides =
              fresh?.presetCapabilitiesJson &&
              typeof fresh.presetCapabilitiesJson === "object" &&
              !Array.isArray(fresh.presetCapabilitiesJson)
                ? (fresh.presetCapabilitiesJson as Record<string, string[]>)
                : null;
          } else {
            session.user.orgPresetOverrides = null;
          }
          if (session.user.id) {
            const freshUser = await db.user.findUnique({
              where: { id: session.user.id },
              select: {
                permissionPreset: true,
                locale: true,
                organizationId: true,
                buildingIds: true,
                managedBuildingIds: true,
                observerSections: true,
                organization: { select: { observerSections: true } },
              },
            });
            if (freshUser) {
              session.user.locale = freshUser.locale;
              // В рабочей организации сети «Роль» — домашняя (явная или по
              // домашней роли), а не «По должности» от роли `owner`:
              // заведующий там не становится «Администратором» (2026-12-18).
              if (viaRegularMember) {
                const { memberPresetFor } = await import("@/lib/effective-actor");
                session.user.permissionPreset = memberPresetFor({
                  permissionPreset: freshUser.permissionPreset,
                  homeRole: typeof token.role === "string" ? token.role : null,
                });
              } else {
                session.user.permissionPreset = freshUser.permissionPreset ?? null;
              }
              // Руководитель точки (фаза 2 «Офис и точки») — свежо на каждый
              // запрос: страницы и меню не ждут перевыпуска токена. Proxy
              // читает те же точки из токена (выдаются при входе).
              const home =
                !session.user.isRoot &&
                !session.user.actingAsOrganizationId &&
                !session.user.partnerAccess &&
                (!session.user.activeOrganizationId ||
                  session.user.activeOrganizationId === session.user.organizationId);
              const { computePointScope } = await import("@/lib/point-scope.server");
              session.user.pointScope = home ? await computePointScope(freshUser) : null;
              observerSource = {
                userSections: freshUser.observerSections,
                orgSections: freshUser.organization?.observerSections,
              };
            }
          }
          // В кабинете клиента партнёр видит всё как руководитель;
          // запись при level=view режут middleware и getServerSession.
          if (session.user.partnerAccess) {
            session.user.permissionPreset = "admin";
          }
          // Администратор платформы в кабинете клиента — как руководитель
          // (владелец там и так всё видит через isRoot).
          if (session.user.actingAsOrganizationId && !session.user.isRoot) {
            session.user.role = "owner";
            session.user.permissionPreset = "admin";
          }
          // «Наблюдатель» (2026-12-16) — свежо на каждый запрос: роль сняли
          // или поменяли разделы — действует сразу. Партнёр и администратор
          // платформы выше уже получили пресет admin.
          if (observerSource) {
            const { sessionObserverSections } = await import("@/lib/observer-access");
            session.user.observerSections = sessionObserverSections({
              permissionPreset: session.user.permissionPreset,
              isRoot: session.user.isRoot,
              ...observerSource,
            });
          }
        } catch {
          /* fall back to cached token values */
        }
        // Наблюдатель смотрит как руководство (все журналы и сотрудники в
        // своих разделах); любые изменения режут proxy и getServerSession
        // (lib/observer-access.ts), ACL журналов даёт ему только чтение.
        if (session.user.observerSections) session.user.role = "owner";
      }
      return session;
    },
  },
  events: {
    /**
     * Уведомление руководству при первом входе нового сотрудника.
     * Дедупликация через AuditLog (action="user.first_login") — повторные
     * логины не пингают повторно. Fire-and-forget: ошибка нотификации
     * не должна ломать сам логин.
     */
    async signIn({ user }) {
      const u = user as { id?: string; organizationId?: string; name?: string };
      if (!u?.id || !u.organizationId) return;
      try {
        const { db } = await import("@/lib/db");
        const existing = await db.auditLog.findFirst({
          where: {
            organizationId: u.organizationId,
            action: "user.first_login",
            entityId: u.id,
          },
          select: { id: true },
        });
        if (existing) return;

        await db.auditLog.create({
          data: {
            organizationId: u.organizationId,
            userId: u.id,
            userName: u.name ?? null,
            action: "user.first_login",
            entity: "user",
            entityId: u.id,
          },
        });

        // Не пингаем для root и management — они себя сами регистрируют
        // и не интересны как «новенький».
        const { notifyOrganization, escapeTelegramHtml: esc } = await import(
          "@/lib/telegram"
        );
        const { isManagementRole } = await import("@/lib/user-roles");
        const u2 = user as { role?: string; isRoot?: boolean };
        if (u2?.isRoot || isManagementRole(u2?.role)) return;

        const message =
          `👋 <b>Новенький в команде</b>\n\n` +
          `${esc(u.name ?? "Сотрудник")} зашёл в систему первый раз. ` +
          `Проверьте права доступа и медкнижку, прежде чем выпускать на смену.`;
        // Новенький точки — её руководителям и офису (2026-11-01).
        const { placeOfEvent } = await import("@/lib/place-recipients");
        await notifyOrganization(u.organizationId, message, ["owner"], undefined, undefined, {
          buildingId: await placeOfEvent(u.organizationId, { userId: u.id }),
        });
      } catch (err) {
        console.warn("[auth/signIn] first-login notify failed", err);
      }
    },
  },
};

/**
 * Какая организация должна стать активной при входе.
 *
 * Берём последнюю, где человек работал, но только если членство ещё в
 * силе: доступ могли отозвать, пока он был офлайн, и тогда он обязан
 * вернуться в свою домашнюю организацию, а не в чужую.
 */
async function resolveActiveOrganizationId(
  userId: string,
  homeOrganizationId: string,
): Promise<string> {
  try {
    const { db } = await import("@/lib/db");
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { lastActiveOrganizationId: true },
    });
    const last = user?.lastActiveOrganizationId;
    if (!last || last === homeOrganizationId) return homeOrganizationId;
    // То же правило членства, что и на каждом запросе сессии.
    const { assertOrgMembership } = await import("@/lib/organization-access");
    return (await assertOrgMembership(userId, last)) ? last : homeOrganizationId;
  } catch {
    return homeOrganizationId;
  }
}
