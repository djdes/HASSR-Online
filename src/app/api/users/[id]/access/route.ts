import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { isManagementRole } from "@/lib/user-roles";
import { canManageWorkspace } from "@/lib/role-access";
import { loadStaffTargetFacts, staffTargetRefusal } from "@/lib/staff-target-guard.server";
import { staffAccessPermissions, staffSignInFields } from "@/lib/staff-access-view";
import { JOURNAL_ACCESS_CATALOG } from "@/lib/journal-access-catalog";
import { escapeTelegramHtml, notifyEmployee } from "@/lib/telegram";
import { orgLoginPrefix } from "@/lib/login-prefix";
import { autoPresetFor, savedPresetChoice } from "@/lib/staff-preset-change";
import {
  ALL_PRESETS,
  effectivePreset,
  isValidPreset,
  presetCapabilitiesFor,
} from "@/lib/permission-presets";
import { staffOutOfScopeResponse } from "@/lib/point-scope.server";
import { isPointScoped } from "@/lib/point-scope";
import { OBSERVER_SECTION_KEYS, parseObserverSections, resolveObserverSections } from "@/lib/observer-access";
import { isPositionJournalsAuto } from "@/lib/position-journals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string }> };

const VALID_CODES = new Set<string>(
  JOURNAL_ACCESS_CATALOG.map((item) => item.code)
);

/**
 * GET /api/users/[id]/access — returns the current journal ACL rows for the
 * target user. Requires manager on the target user's org (or root).
 */
export async function GET(_request: Request, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const { id } = await params;
  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      organizationId: true,
      journalAccessMigrated: true,
      positionTitle: true,
      phone: true,
      contactEmail: true,
      telegramChatId: true,
      passwordHash: true,
      jobPositionId: true,
      permissionPreset: true,
      isRoot: true,
      qrAccess: true,
      observerSections: true,
      jobPosition: { select: { id: true, name: true, categoryKey: true, journalsAuto: true } },
    },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }

  const activeOrg = getActiveOrgId(session);
  if (!session.user.isRoot && user.organizationId !== activeOrg) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  // Карточку человека другой точки руководитель точки не открывает (как и правку).
  const outOfScope = await staffOutOfScopeResponse(session, id);
  if (outOfScope) return outOfScope;

  const rows = await db.userJournalAccess.findMany({
    where: { userId: id },
    select: {
      templateCode: true,
      canRead: true,
      canWrite: true,
      canFinalize: true,
    },
  });

  // Показываем только журналы из набора организации: выключенные она не
  // ведёт, и предлагать на них доступ — значит спрашивать про то, чего
  // в кабинете нет.
  const organization = await db.organization.findUnique({
    where: { id: user.organizationId },
    select: { disabledJournalCodes: true, orgNo: true, observerSections: true },
  });
  const disabled = new Set(
    Array.isArray(organization?.disabledJournalCodes)
      ? (organization.disabledJournalCodes as string[]).filter(
          (code): code is string => typeof code === "string"
        )
      : []
  );

  const catalog = JOURNAL_ACCESS_CATALOG.filter(
    (item) => !disabled.has(item.code)
  );

  // Набор, уже настроенный для должности сотрудника. Если организация
  // разложила журналы по должностям, это самый точный пресет — точнее
  // любых ключевых слов.
  const positionAccess = user.jobPositionId
    ? await db.jobPositionJournalAccess.findMany({
        where: { jobPositionId: user.jobPositionId },
        select: { template: { select: { code: true } } },
      })
    : [];
  const activeCodes = new Set<string>(catalog.map((item) => item.code));
  // Все журналы должности, и выключенные: «авто» и строка «Журналы должности»
  // считаются по ним, а не по оставшимся (2026-12-17).
  const positionJournalCodes = positionAccess
    .map((row) => row.template?.code)
    .filter((code): code is string => Boolean(code));
  const positionPresetCodes = positionJournalCodes.filter((code) => activeCodes.has(code));

  // «Роль»: явная (null — «по должности»), действующая и что даёт каждая
  // роль в этой организации (с учётом настройки организации).
  const explicitPreset =
    user.permissionPreset && isValidPreset(user.permissionPreset) ? user.permissionPreset : null;
  const orgOverrides = session.user.orgPresetOverrides ?? null;
  // Что смотрящему можно с человеком — то же правило, что у маршрутов
  // (этап 3, AC17): окно прячет то, что сервер отклонит.
  const { allowed, canChangePreset } = staffAccessPermissions(
    session.user,
    await loadStaffTargetFacts(user.organizationId, user.id),
  );
  // Логин, почта входа и Telegram — только с правом «вход» (P3-R21).
  const signIn = staffSignInFields(allowed, user);

  return NextResponse.json({
    loginPrefix: orgLoginPrefix(organization?.orgNo ?? 0),
    positionPresetCodes,
    permissionPreset: explicitPreset,
    /** Что окно показывает сохранённым (null — «по должности»), см. `savedPresetChoice`. */
    savedPreset: savedPresetChoice({
      role: user.role,
      isRoot: user.isRoot,
      permissionPreset: explicitPreset,
      positionCategoryKey: user.jobPosition?.categoryKey ?? null,
    }),
    effectivePreset: effectivePreset({ permissionPreset: explicitPreset, role: user.role, isRoot: user.isRoot }),
    /** Роль «по должности (автоматически)» — из рубрики должности. */
    defaultPreset: autoPresetFor({
      currentRole: user.role,
      positionCategoryKey: user.jobPosition?.categoryKey ?? null,
      actor: session.user,
    }),
    presets: ALL_PRESETS.map((value) => ({
      value,
      capabilities: presetCapabilitiesFor(value, orgOverrides),
    })),
    /**
     * Менять роль может только «Администратор» (`canAdministerOrganization`) и
     * только тому, кого ему можно уволить (не ROOT, не чужой владелец аккаунта).
     */
    canChangePreset,
    /** Кнопки окна: вход и Telegram — `access`, «Доступ к QR» — `edit`. */
    allowed,
    /**
     * «Наблюдатель» (2026-12-16): свои разделы человека (null — как у роли),
     * разделы роли и все варианты выбора.
     */
    observer: {
      sections: parseObserverSections(user.observerSections),
      roleSections: resolveObserverSections(null, organization?.observerSections),
      options: OBSERVER_SECTION_KEYS,
    },
    /**
     * Должность и её журналы (2026-12-15): журналы сотрудника задаются
     * должностью, окно показывает их со ссылкой «Настроить».
     */
    position: user.jobPosition
      ? {
          id: user.jobPosition.id,
          name: user.jobPosition.name,
          categoryKey: user.jobPosition.categoryKey,
          journalCodes: positionJournalCodes,
          journalsAuto: isPositionJournalsAuto(user.jobPosition.journalsAuto, positionAccess.length),
        }
      : null,
    /** Править должности может руководство компании, не руководитель точки. */
    canEditPositions: !isPointScoped(session.user),
    isSelf: user.id === session.user.id,
    user: {
      id: user.id,
      name: user.name,
      email: signIn.email,
      role: user.role,
      positionTitle: user.positionTitle,
      phone: user.phone,
      contactEmail: user.contactEmail,
      journalAccessMigrated: user.journalAccessMigrated,
      qrAccess: user.qrAccess,
      // Каналы доступа: что уже выдано. Пароль наружу не отдаём — только
      // факт, что вход в браузер вообще возможен. Без права «вход» — null.
      hasBrowserAccess: signIn.hasBrowserAccess,
      hasTelegramAccess: signIn.hasTelegramAccess,
      /** Текущий логин — показываем, когда доступ уже выдан. */
      login: signIn.login,
    },
    catalog,
    access: rows,
  });
}

/**
 * PUT /api/users/[id]/access — replace the ACL set for the target user.
 * Body: { access: [{ templateCode, canRead, canWrite, canFinalize }] }
 * Flips `journalAccessMigrated = true` on first save.
 */
export async function PUT(request: Request, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  }
  // Менять журналы человека может руководство, которое ведёт кабинет, а не
  // только смотрит (этап 3, AC17).
  if (!canManageWorkspace(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const { id } = await params;
  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, organizationId: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }
  const activeOrg = getActiveOrgId(session);
  if (!session.user.isRoot && user.organizationId !== activeOrg) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  const outOfScope = await staffOutOfScopeResponse(session, id);
  if (outOfScope) return outOfScope;
  // Журналы руководителя — только тому, кто выдаёт руководителя; владельца
  // аккаунта — только он сам (P3-R22: правило сервера = правило кнопок).
  const rankRefusal = await staffTargetRefusal(session, id, "access");
  if (rankRefusal) return rankRefusal;

  const body = await request.json().catch(() => null);
  const rawAccess = Array.isArray(body?.access) ? body.access : [];

  type AclIn = Record<string, unknown>;
  const sanitised = (rawAccess as unknown[])
    .filter(
      (item): item is AclIn => typeof item === "object" && item !== null
    )
    .map((item) => ({
      templateCode: String(item.templateCode ?? ""),
      canRead: item.canRead === true,
      canWrite: item.canWrite === true,
      canFinalize: item.canFinalize === true,
    }))
    .filter((item) => VALID_CODES.has(item.templateCode))
    .filter((item) => item.canRead || item.canWrite || item.canFinalize);

  // Capture the previous grants before we wipe them so we know which codes
  // are *newly* granted — only those produce a Telegram ping.
  const previous = await db.userJournalAccess.findMany({
    where: { userId: id },
    select: { templateCode: true, canRead: true },
  });
  const previouslyReadable = new Set(
    previous.filter((row) => row.canRead).map((row) => row.templateCode)
  );

  await db.$transaction([
    db.userJournalAccess.deleteMany({ where: { userId: id } }),
    ...sanitised.map(
      (row: {
        templateCode: string;
        canRead: boolean;
        canWrite: boolean;
        canFinalize: boolean;
      }) =>
        db.userJournalAccess.create({
          data: {
            userId: id,
            templateCode: row.templateCode,
            canRead: row.canRead,
            canWrite: row.canWrite,
            canFinalize: row.canFinalize,
          },
        })
    ),
    db.user.update({
      where: { id },
      data: { journalAccessMigrated: true },
    }),
  ]);

  invalidateJournalAcl(id);

  // Fire-and-forget Telegram notification for newly granted read access.
  // Filters out cases where canRead was already granted to avoid spamming.
  const newlyGranted = sanitised.filter(
    (row) => row.canRead && !previouslyReadable.has(row.templateCode)
  );
  if (newlyGranted.length > 0) {
    const target = await db.user.findUnique({
      where: { id },
      select: { telegramChatId: true, notificationPrefs: true },
    });
    const prefs = (target?.notificationPrefs as
      | Record<string, boolean>
      | null) ?? {};
    if (target && prefs.assignments !== false) {
      const codeToName = new Map<string, string>(
        JOURNAL_ACCESS_CATALOG.map((item) => [item.code, item.name])
      );
      const names = newlyGranted
        .map((row) => codeToName.get(row.templateCode) ?? row.templateCode)
        .map((name) => `• ${escapeTelegramHtml(name)}`)
        .join("\n");
      const body = `<b>Вам назначены журналы:</b>\n${names}`;
      // Личное сообщение — через notifyEmployee: Telegram и push в
      // приложение (и тем, у кого нет Telegram), тихие часы и snooze —
      // ночью оба канала откладываются до утра.
      notifyEmployee(id, body, { label: "Открыть журналы", miniAppUrl: "/journals" }).catch(
        (err) => console.error("assignment notify failed", err)
      );
    }
  }

  return NextResponse.json({ ok: true, count: sanitised.length });
}
