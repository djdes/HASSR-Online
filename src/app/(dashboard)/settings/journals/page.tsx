import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { OFFICE_BUILDING_KIND, buildingWhere } from "@/lib/building-scope";
import { journalSettingsPointId } from "@/lib/journal-settings-target";
import { db } from "@/lib/db";
import { applyOrgJournalOverrides } from "@/lib/org-journal-settings";
import { sortJournalsByName } from "@/lib/journal-sort";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { isPointScoped } from "@/lib/point-scope";
import { getDisabledJournalCodes, getDisabledPaperJournalIds, parseDisabledCodes } from "@/lib/disabled-journals";
import { getFillMode } from "@/lib/journal-routing";
import { JournalsSettingsClient } from "./journals-settings-client";
import { PageGuide } from "@/components/ui/page-guide";
import { normalizeSphere } from "@/lib/org-profile";
import { PAPER_JOURNALS } from "@/lib/sphere-journal-rules";
import { organizationRuleSpheres, normalizeObjectCategory, resolveSphereForCategory } from "@/lib/object-categories";
import { mergedRulesFor } from "@/lib/object-category-journals";
import type { JournalRulesScope } from "./journals-settings-client";
import { SAMPLE_JOURNAL_CODES } from "@/lib/journal-sample-fixtures";
import { getJournalPreviewMap } from "@/lib/journal-preview/service";
import { COLD_SENSOR_JOURNAL_CODE } from "@/lib/cold-sensor-autofill";
import { getColdSensorAutoFillStatus } from "@/lib/cold-sensor-autofill.server";

export const dynamic = "force-dynamic";

export default async function JournalsSettingsPage() {
  const t = await getTranslations("settingsUi.journalsPage");
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  // «Распределение» (кто ведёт журнал) — на всю организацию: руководителю
  // точки его не показываем и людей всей компании не отдаём (аудит 2026-11-01).
  const canEditDistribution = !isPointScoped(session.user);

  const [templateRows, organization, positions, users, positionAccess] =
    await Promise.all([
      db.journalTemplate.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isMandatorySanpin: true,
          isMandatoryHaccp: true,
          fillMode: true,
          defaultAssigneeId: true,
          bonusAmountKopecks: true,
        },
      }),
      db.organization.findUnique({
        where: { id: organizationId },
        select: {
          disabledJournalCodes: true,
          disabledPaperJournalIds: true,
          type: true,
        },
      }),
      db.jobPosition.findMany({
        where: { organizationId },
        orderBy: [{ categoryKey: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true, categoryKey: true },
      }),
      canEditDistribution
        ? db.user.findMany({
            where: {
              organizationId,
              isActive: true,
              archivedAt: null,
              isRoot: false,
            },
            orderBy: [{ name: "asc" }],
            select: { id: true, name: true, jobPositionId: true },
          })
        : Promise.resolve([]),
      db.jobPositionJournalAccess.findMany({
        where: { organizationId },
        select: { templateId: true, jobPositionId: true },
      }),
    ]);
  // Распределение, исполнитель и бонус — свои у организации (`OrganizationJournalSetting`).
  const templates = await applyOrgJournalOverrides(organizationId, templateRows);

  // Точка из шапки — её набор журналов; «Вся организация» — набор всех точек.
  const pointId = await journalSettingsPointId(session);

  // Сколько активных документов у каждого журнала: выключение прячет их
  // из всех списков, и человек должен увидеть число заранее.
  const activeDocuments = await db.journalDocument.groupBy({
    by: ["templateId"],
    where: { organizationId, status: "active", ...buildingWhere(pointId) },
    _count: { _all: true },
  });
  const activeDocsByTemplate = new Map(
    activeDocuments.map((row) => [row.templateId, row._count._all])
  );

  const disabled = pointId
    ? await getDisabledJournalCodes(organizationId, pointId)
    : parseDisabledCodes(organization?.disabledJournalCodes);
  const disabledPaper = pointId
    ? await getDisabledPaperJournalIds(organizationId, pointId)
    : parseDisabledCodes(organization?.disabledPaperJournalIds);
  const sphere = normalizeSphere(organization?.type);
  // Сферы объектов (2026-11-23): обязательные журналы всей организации —
  // по основной сфере и сферам объектов; объект из шапки — по своей сфере.
  const objects = await db.building.findMany({
    where: { organizationId, kind: { not: OFFICE_BUILDING_KIND } },
    select: { id: true, sphere: true },
  });
  const rulesScope: JournalRulesScope = pointId
    ? { kind: "point", category: objects.find((object) => object.id === pointId)?.sphere ?? null }
    : { kind: "organization", objectCategories: objects.map((object) => object.sphere).filter((value): value is string => Boolean(value)) };
  const pointCategory = rulesScope.kind === "point" ? normalizeObjectCategory(rulesScope.category) : null;
  const ruleSpheres =
    rulesScope.kind === "point"
      ? [pointCategory ? resolveSphereForCategory(sphere, pointCategory) : sphere]
      : organizationRuleSpheres(sphere, rulesScope.objectCategories);
  const paperRequired = mergedRulesFor(ruleSpheres).paperRequired;
  const accessByTemplate = new Map<string, string[]>();
  for (const row of positionAccess) {
    const list = accessByTemplate.get(row.templateId) ?? [];
    list.push(row.jobPositionId);
    accessByTemplate.set(row.templateId, list);
  }

  // Снимки реальных документов — те же, что на дашборде и в /journals.
  const [previewUrls, coldSensorStatus] = await Promise.all([
    getJournalPreviewMap(organizationId, pointId),
    getColdSensorAutoFillStatus(organizationId),
  ]);

  // Журналы по алфавиту: клиент раскладывает их по группам
  // («обязательные», «рекомендуем», остальные) с сохранением порядка.
  const items = sortJournalsByName(templates, (t) => t.name).map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    description: t.description,
    isMandatorySanpin: t.isMandatorySanpin,
    isMandatoryHaccp: t.isMandatoryHaccp,
    previewUrl: previewUrls.get(t.code) ?? null,
    enabled: !disabled.has(t.code),
    fillMode: getFillMode(t),
    sensorAvailable:
      t.code === COLD_SENSOR_JOURNAL_CODE
        ? coldSensorStatus.connectedDevices.length > 0
        : true,
    defaultAssigneeId: t.defaultAssigneeId,
    allowedPositionIds: accessByTemplate.get(t.id) ?? [],
    bonusAmountKopecks: t.bonusAmountKopecks,
    activeDocumentCount: activeDocsByTemplate.get(t.id) ?? 0,
  }));

  // Бумажные бланки сферы с тем же признаком enabled, что у
  // электронных: хранение негативное, поэтому новый бланк в каталоге
  // сразу включён.
  const paperJournals = paperRequired
    .map((id) => PAPER_JOURNALS.find((journal) => journal.id === id))
    .filter((journal): journal is (typeof PAPER_JOURNALS)[number] => Boolean(journal));
  const paperItems = sortJournalsByName(paperJournals, (j) => j.name).map((journal) => ({
    ...journal,
    enabled: !disabledPaper.has(journal.id),
  }));

  return (
    <div className="space-y-5">
      <PageGuide
        title={t("guideTitle")}
        storageKey="settings-journals-v2"
        bullets={[
          { title: t("b1Title"), body: t("b1Body") },
          { title: t("b2Title"), body: t("b2Body") },
          { title: t("b3Title"), body: t("b3Body") },
        ]}
        qa={[
          { q: t("q1"), a: t("a1") },
          { q: t("q2"), a: t("a2") },
          { q: t("q3"), a: t("a3") },
          { q: t("q4"), a: t("a4") },
        ]}
      />
      <JournalsSettingsClient
        items={items}
        paperItems={paperItems}
        sampleCodes={SAMPLE_JOURNAL_CODES}
        positions={positions}
        users={users}
        canEditDistribution={canEditDistribution}
        sphere={sphere}
        rulesScope={rulesScope}
      />
    </div>
  );
}
