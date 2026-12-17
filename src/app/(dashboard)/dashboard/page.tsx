import Link from "next/link";
import { TodayStatus, TodayTabBadge } from "@/components/today/today-status";
import { dayDeadline } from "@/lib/day-deadline";
import { PpkTodayCard } from "@/components/production-control/ppk-today-card";
import { OwnJournalsTodayCard } from "@/components/own-journals/own-journals-today-card";
import { ownJournalsToday } from "@/lib/own-journal-schedule.server";
import { CHECKLIST_CODE } from "@/lib/custom-checklists";
import { hasJournalAccess } from "@/lib/journal-acl";
import { loadPpkTodaySummary } from "@/lib/ppk/today.server";
import { LiveRefresh } from "@/components/live/live-refresh";
import { redirect } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  History,
  Inbox,
  ListChecks,
  SlidersHorizontal,
  Sparkles,
  User as UserIcon,
  Wifi,
} from "lucide-react";
import { AlertPill } from "@/components/dashboard/alert-pill";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { canManageWorkspace, hasFullWorkspaceAccess } from "@/lib/role-access";
import { hasCapability } from "@/lib/permission-presets";
import { CloseDayCard } from "@/components/dashboard/close-day-card";
import { closeDayNeedsPoint } from "@/lib/close-day-point";
import { automationOn } from "@/lib/journal-controls";
import { getJournalControls } from "@/lib/journal-controls.server";
import { SAMPLE_JOURNAL_CODES } from "@/lib/journal-sample-fixtures";
import { DashboardJournalsGrid } from "@/components/dashboard/dashboard-journals-grid";
import { getJournalPreviewMap } from "@/lib/journal-preview/service";
import { LiveClaimsCard } from "@/components/dashboard/live-claims-card";
import {
  DashboardSection,
  DashboardSectionPersistScript,
} from "@/components/dashboard/dashboard-section";
import { SuperUserDevTools } from "@/components/dashboard/super-user-dev-tools";
import { isSuperUser } from "@/lib/super-user";
import { getTemplatesFilledToday } from "@/lib/today-compliance";
import { getActiveBuildingId, getViewedPointId, loadBuildingContext } from "@/lib/active-building";
import { journalEntryPointWhere } from "@/lib/point-filters";
import { normalizeSphere } from "@/lib/org-profile";
import { paperJournalsFor } from "@/lib/sphere-journal-rules";
import { getDisabledJournalCodes, getDisabledPaperJournalIds, parseDisabledCodes } from "@/lib/disabled-journals";
import { journalDisplayName } from "@/lib/custom-names";
import { getOrgCustomNames } from "@/lib/org-custom-names";
import { PausedBanner } from "@/components/dashboard/paused-banner";
import { getLocale, getTranslations } from "next-intl/server";
import { FORMAT_LOCALES, type Locale } from "@/i18n/locales";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import { DENIED_PARAM, keepDeniedParam } from "@/lib/denied-notice";
import { ppkScopeForSession } from "@/lib/ppk/scope.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function formatTime(date: Date, locale: string): string {
  return date.toLocaleString(FORMAT_LOCALES[locale as Locale] ?? FORMAT_LOCALES.ru, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type DashboardTranslate = Awaited<
  ReturnType<typeof getTranslations<"dashboardUi.dashboardPage">>
>;

function formatRelativeTime(date: Date, tDash: DashboardTranslate): string {
  const diff = new Date().getTime() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return tDash("justNow");
  if (minutes < 60) return tDash("minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tDash("hoursAgo", { count: hours });
  return tDash("daysAgo", { count: Math.floor(hours / 24) });
}

type EntryData = Record<string, unknown>;
function getEntryData(data: unknown): EntryData {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as EntryData;
  }
  return {};
}

/** Журналы, для которых есть готовое превью бланка. */
const SAMPLE_CODES = new Set<string>(SAMPLE_JOURNAL_CODES);

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const tDash = await getTranslations("dashboardUi.dashboardPage");
  const locale = await getLocale();
  const session = await requireAuth();
  // Заведующая (head_chef) и не-admin'ы не должны видеть «журналы» —
  // редирект на control-board или mini-app. Это маршрут к своей домашней,
  // а не отказ; метку `?denied=` (сюда увёл proxy) несём дальше.
  const denied = (await searchParams)[DENIED_PARAM];
  if (!hasCapability(session.user, "journals.view")) {
    if (hasCapability(session.user, "tasks.verify")) {
      redirect(keepDeniedParam("/control-board", denied));
    }
    redirect(keepDeniedParam("/mini/today", denied));
  }
  if (!hasFullWorkspaceAccess(session.user)) {
    redirect(keepDeniedParam("/journals", denied));
  }
  // Наблюдатель видит «Сегодня», но без кнопок, которые что-то меняют или
  // заполняют (2026-12-17).
  const canManage = canManageWorkspace(session.user);
  const organizationId = getActiveOrgId(session);
  // Точки: «сегодня» — по точке из шапки, «Вся организация» — по всем
  // точкам (аудит 2026-11-01: считалось только по офису или первой точке,
  // как на «Все журналы» до #91). Миниатюры — снимки активной точки.
  const activeBuildingId = await getActiveBuildingId(session);
  const viewedPoint = await getViewedPointId(session);
  // «Ждут подтверждения» и записи за 48 ч — по объекту из шапки
  // (2026-10-31): записи её цехов и оборудования и без цеха.
  const entryAtPoint = journalEntryPointWhere(viewedPoint);
  // «Автозаполнить» на уровне организации просит выбрать точку (2026-11-01).
  const closeDayPointRequired = closeDayNeedsPoint(await loadBuildingContext(session));
  // «Догнать пропуски» — только при галочке спецрежима (2026-11-05).
  const catchUpOn = automationOn(await getJournalControls(organizationId), "catchUp");

  const now = new Date();
  const cutoff48h = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  const [
    pendingApproval,
    recentEntries,
    templates,
    org,
    ppkToday,
    ownToday,
  ] = await Promise.all([
    db.journalEntry.count({
      where: { organizationId, status: "submitted", ...entryAtPoint },
    }),
    db.journalEntry.findMany({
      where: { organizationId, createdAt: { gte: cutoff48h }, ...entryAtPoint },
      orderBy: { createdAt: "desc" },
      take: 40,
      include: {
        template: { select: { name: true, code: true } },
        filledBy: { select: { name: true } },
        area: { select: { name: true } },
        equipment: { select: { name: true } },
      },
    }),
    db.journalTemplate.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    }),
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        disabledJournalCodes: true,
        disabledPaperJournalIds: true,
        type: true,
        subscriptionPlan: true,
        // «До конца дня»: час конца смены в часовом поясе организации.
        timezone: true,
        shiftEndHour: true,
      },
    }),
    // Плашка «Производственный контроль»: сбой загрузки её скрывает, главная не ломается.
    // ППК точки из шапки или организации (2026-11-01, «ППК на точку»).
    ppkScopeForSession(session).then(loadPpkTodaySummary).catch(() => null),
    // «Свои журналы сегодня» (2026-12-08): журналы с расписанием. Без доступа к
    // журналу чек-листов их не открыть — и не показываем; сбой плашку скрывает.
    hasJournalAccess(session.user, CHECKLIST_CODE)
      .then((allowed) => (allowed ? ownJournalsToday(session, organizationId, now) : []))
      .catch(() => []),
  ]);

  // Selected journal set comes from organization settings:
  // active templates minus disabled journal codes.
  // У точки со своим набором журналов (слитая организация) — её набор.
  const disabledCodes = await getDisabledJournalCodes(organizationId, viewedPoint);
  // Бумажные журналы сферы. Отдельный список: они не участвуют ни в
  // счётчике «N из M», ни в проценте готовности — заполняются ручкой,
  // и «недозаполненными» в системе быть не могут по определению.
  const sphere = normalizeSphere(org?.type);
  // Скрытые в /settings/journals бланки на дашборд не выводим: человек
  // сказал, что этот журнал он не ведёт, — напоминать больше не о чем.
  const disabledPaper = viewedPoint
    ? await getDisabledPaperJournalIds(organizationId, viewedPoint)
    : parseDisabledCodes(org?.disabledPaperJournalIds);
  const paperItems = paperJournalsFor(sphere).filter(
    (paper) => !disabledPaper.has(paper.id)
  );

  const filledTodayIds = await getTemplatesFilledToday(
    organizationId,
    now,
    templates.map((t) => ({ id: t.id, code: t.code })),
    disabledCodes,
    { treatAperiodicAsFilled: false, buildingId: viewedPoint }
  );

  // Treat every enabled journal as required for today. This keeps the
  // dashboard and the TasksFlow fan-out on the same selected count.
  const selectedEnabledTemplates = templates.filter(
    (t) => !disabledCodes.has(t.code)
  );
  // Снимки реальных документов (cron journal-previews). Нет снимка —
  // карточка показывает стандартный образец, ждать нечего.
  const previewUrls = await getJournalPreviewMap(organizationId, activeBuildingId);
  const complianceItems = selectedEnabledTemplates.map((t) => ({
    id: t.id,
    name: t.name,
    code: t.code,
    filled: filledTodayIds.has(t.id),
    isSanpin: t.isMandatorySanpin,
    isHaccp: t.isMandatoryHaccp,
    previewUrl: previewUrls.get(t.code) ?? null,
  }));
  // Отключённые журналы нужны только поиску на дашборде: без запроса они
  // не рисуются, но найти и включить их надо уметь отсюда.
  const disabledItems = templates
    .filter((t) => disabledCodes.has(t.code))
    .map((t) => ({ id: t.id, name: t.name, code: t.code, description: t.description }));
  const unfilledCount = complianceItems.filter((c) => !c.filled).length;
  const filledCount = complianceItems.length - unfilledCount;
  // Свои названия журналов — для ленты последних записей (карточки
  // журналов берут их сами, из CustomNamesProvider).
  const customNames = await getOrgCustomNames(organizationId);
  const tLeads = await getTranslations("navigation.shell.leads");
  // Граница дня для «До конца дня» — на сервере, остаток считает клиент.
  const deadline = dayDeadline({ timezone: org?.timezone, shiftEndHour: org?.shiftEndHour, now });
  return (
    <div className="space-y-5">
      {/* Видимый заголовок «Сегодня» (название пункта меню) и что здесь
          делать — раньше экран начинался сразу с подзаголовка «Обязательные
          журналы», и было непонятно, где ты. */}
      <SectionPageHeader
        description={tLeads("today")}
        actions={
          complianceItems.length > 0 ? (
            <TodayStatus
              deadlineIso={deadline.deadline.toISOString()}
              closeLabel={deadline.label}
              unfilled={unfilledCount}
              rollsOverAtDeadline={deadline.label === "00:00"}
            />
          ) : null
        }
      />
      {/* Число незаполненных — во вкладке браузера и на значке приложения. */}
      <TodayTabBadge unfilled={unfilledCount} />
      {/* «Журналы → Сегодня» (меню кабинета 2026-10-16): только то, что
          нужно сделать сегодня. Остальные блоки бывшей главной переехали
          в свои разделы: медкнижки и обучение — «Сотрудники», датчики и
          принтер — «Объекты», готовность к проверке — «Пришла
          проверка», нарушения и партии — «Остальное», быстрый старт —
          «Моя компания». */}
      {/* Сотрудник отметился с телефона — «сегодня осталось» и карточки
          журналов обновляются сами, без F5 (событие `journal`). */}
      <LiveRefresh />
      {/* Persist для DashboardSection (collapsible-блоки): inline-script
          читает localStorage и настраивает initial open state. */}
      <DashboardSectionPersistScript />

      {/* Super-user dev-tools (видны ТОЛЬКО специальному dev-аккаунту,
          см. src/lib/super-user.ts). Очистка журналов + force-bulk-assign
          в TF без time-фильтра — для итеративного тестирования. */}
      <SuperUserDevTools enabled={isSuperUser(session)} />

      {org?.subscriptionPlan === "paused" ? <PausedBanner /> : null}

      <section className="space-y-4">
          {complianceItems.length > 0 && (
            <DashboardSection
              storageKey="compliance-grid"
              title={tDash("requiredJournals")}
              // Без карточки, во всю ширину, по умолчанию развёрнута
              // (владелец, 2026-09-27: «без блока-кругляшка… а то
              // прямоугольник в прямоугольнике»). Строка заголовка —
              // название со счётчиком N/M и настройка; кнопки
              // «Автозаполнить» / «QR-коды» — в панели с поиском.
              // Всегда раскрыта, свернуть нельзя (владелец, 2026-11-23).
              flat
              defaultOpen={true}
              collapsible={false}
              titleAside={
                // Тихие иконки без рамки: догнать пропуски и выбрать набор
                // журналов. «Новая» тема — светлые кнопки с цветной рамкой:
                // голубая — догнать пропуски, розовая — какие журналы включены.
                <>
                {catchUpOn && canManage ? (
                <Link
                  href="/dashboard/catch-up"
                  title={tDash("catchUp")}
                  aria-label={tDash("catchUp")}
                  className="inline-flex size-10 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 hover:bg-[#f5f6ff] hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 newd:rounded-[10px] newd:border newd:border-[#b6d6f0] newd:bg-white newd:text-[#2f80c9] newd:hover:bg-[#eef6fd]"
                >
                  <History className="size-[18px] newd:stroke-[1.75]" />
                </Link>
                ) : null}
                {canManage ? (
                <Link
                  href="/settings/journals"
                  title={tDash("chooseJournals")}
                  aria-label={tDash("journalSettings")}
                  className="inline-flex size-10 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 hover:bg-[#f5f6ff] hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 newd:rounded-[10px] newd:border newd:border-[#f2c1d9] newd:bg-white newd:text-[#d6408a] newd:hover:bg-[#fdf2f7]"
                >
                  <SlidersHorizontal className="size-[18px] newd:hidden" />
                  <ListChecks className="hidden size-[18px] stroke-[1.75] newd:block" />
                </Link>
                ) : null}
                </>
              }
              badge={
                unfilledCount > 0
                  ? {
                      text: `${filledCount}/${complianceItems.length}`,
                      tone: unfilledCount === complianceItems.length ? "danger" : "warn",
                    }
                  : { text: tDash("allDone"), tone: "ok" }
              }
            >
              {/* Сетка и поиск над ней — клиентский компонент: фильтрация
                  идёт на месте, и в результатах показываются в том числе
                  отключённые журналы с кнопкой «Включить». */}
              <DashboardJournalsGrid
                items={complianceItems}
                paperItems={paperItems.map((paper) => ({ id: paper.id, name: paper.name }))}
                disabledItems={disabledItems}
                disabledCodes={[...disabledCodes]}
                sampleCodes={[...SAMPLE_CODES]}
                canToggle={canManage}
                actions={canManage ? <CloseDayCard pointRequired={closeDayPointRequired} /> : null}
              />
            </DashboardSection>
          )}

          {pendingApproval > 0 && (
            <AlertPill
              // На точке «Все журналы» — страница всей организации: записи
              // на проверке смотрят в «Проверке записей» (2026-11-11).
              href={viewedPoint ? "/verifications" : "/journals"}
              tone="indigo"
              icon={AlertTriangle}
              value={pendingApproval}
              label={tDash("pendingReview")}
            />
          )}

          <OwnJournalsTodayCard rows={ownToday} />

          {ppkToday ? <PpkTodayCard summary={ppkToday} /> : null}

          <DashboardSection
            storageKey="live-claims"
            title={tDash("liveFeedTitle")}
            subtitle={tDash("liveFeedSubtitle")}
            icon={Inbox}
            defaultOpen={false}
          >
            <LiveClaimsCard />
          </DashboardSection>
      </section>

      {/* Recent activity table */}
      <section className="overflow-hidden rounded-3xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ececf4] px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#f5f6ff] text-[#5566f6]">
              <Activity className="size-5" />
            </span>
            <div>
              <h2 className="text-[18px] font-semibold text-[#0b1024]">
                {tDash("recentEntries")}
              </h2>
              <p className="mt-0.5 text-[13px] text-[#6f7282]">
                {tDash("last48h", { count: recentEntries.length })}
              </p>
            </div>
          </div>
          {/* «Все журналы» — про всю организацию: на точке ссылки нет. */}
          {viewedPoint ? null : (
          <Link
            href="/journals"
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[#5566f6] transition-colors hover:bg-[#f5f6ff]"
          >
            {tDash("allJournals")}
            <ArrowRight className="size-4" />
          </Link>
          )}
        </div>

        {recentEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-[#f5f6ff] text-[#9b9fb3]">
              <Sparkles className="size-7" />
            </span>
            <p className="mt-2 text-[15px] font-medium text-[#0b1024]">
              {tDash("noEntries")}
            </p>
            <p className="text-[13px] text-[#6f7282]">
              {tDash("noEntriesHint")}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead>
                <tr className="bg-[#fafbff] text-[12px] uppercase tracking-wider text-[#9b9fb3]">
                  <th className="px-5 py-3 text-left font-medium">{tDash("colWhen")}</th>
                  <th className="px-5 py-3 text-left font-medium">{tDash("colJournal")}</th>
                  <th className="px-5 py-3 text-left font-medium">{tDash("colDetails")}</th>
                  <th className="px-5 py-3 text-left font-medium">{tDash("colArea")}</th>
                  <th className="px-5 py-3 text-left font-medium">{tDash("colWho")}</th>
                  <th className="px-5 py-3 text-left font-medium">{tDash("colSource")}</th>
                </tr>
              </thead>
              <tbody>
                {recentEntries.slice(0, 12).map((entry) => {
                  const data = getEntryData(entry.data);
                  const source = data.source as string | undefined;
                  const isIoT = source === "tuya_auto" || source === "tuya_sensor";
                  const temp = data.temperature as number | undefined;
                  const isTempControl = entry.template.code === "temp_control";
                  return (
                    <tr key={entry.id} className="border-t border-[#ececf4]">
                      <td className="whitespace-nowrap px-5 py-3">
                        <div className="font-medium text-[#0b1024]">
                          {formatTime(entry.createdAt, locale)}
                        </div>
                        <div className="text-[11px] text-[#9b9fb3]">
                          {formatRelativeTime(entry.createdAt, tDash)}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <Link
                          href={`/journals/${entry.template.code}`}
                          className="font-medium text-[#5566f6] hover:underline"
                        >
                          {journalDisplayName(customNames, entry.template.code, entry.template.name)}
                        </Link>
                      </td>
                      <td className="px-5 py-3">
                        {isTempControl && temp != null ? (
                          <div className="space-y-0.5">
                            {entry.equipment && (
                              <div className="text-[11px] text-[#9b9fb3]">
                                {entry.equipment.name}
                              </div>
                            )}
                            <span className="font-mono font-semibold text-[#0b1024]">
                              {temp}°C
                            </span>
                          </div>
                        ) : entry.equipment ? (
                          <span>{entry.equipment.name}</span>
                        ) : (
                          <span className="text-[#c7ccea]">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-[#6f7282]">
                        {entry.area?.name ?? "—"}
                      </td>
                      <td className="px-5 py-3">
                        <span className="inline-flex items-center gap-1.5 text-[#0b1024]">
                          <UserIcon className="size-3 text-[#9b9fb3]" />
                          {entry.filledBy.name}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        {isIoT ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f7ff] px-2 py-0.5 text-[11px] font-medium text-[#0b7ea1]">
                            <Wifi className="size-3" />
                            {source === "tuya_auto" ? tDash("sourceAuto") : tDash("sourceSensor")}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#9b9fb3]">{tDash("sourceManual")}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
