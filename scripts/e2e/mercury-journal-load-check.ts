/*
 * Загрузка ВСД из Меркурия в журналы приёмки на настоящей базе (спека
 * mercury-journal-load-2026-12-04, AC2–AC8): строки в колонках журнала сырья и продукции, партия,
 * связь ВСД ↔ строка, без дублей (повтор, параллельная загрузка, «Оформить приёмку» по уже
 * внесённому), чужая точка и организация, удалённая строка, отказ без причины, закрытый журнал,
 * гашение из журнала и с «Входящих ВСД», «Обновить» под моком и в боевом режиме без ключа.
 * Настоящие серверные функции, мок Меркурия в памяти. Строит свои организации и удаляет их.
 *
 *   npx tsx scripts/e2e/mercury-journal-load-check.ts
 */
import "./env";

import { db } from "@/lib/db";
import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import {
  JournalLoadError,
  listLoadableVetDocuments,
  loadVetDocumentsIntoJournal,
  refreshMercuryForPoint,
  withdrawJournalVetDocument,
} from "@/lib/mercury/journal-load.server";
import { loaderVsdFromRecord, vsdFormFill } from "@/lib/mercury/journal-load";
import { processIncomingVetDocument } from "@/lib/mercury/process-incoming";

// Мок Меркурия: без ключа и вне продакшена — как в dev. Боевой режим включается в своей проверке.
delete process.env.MERCURY_API_KEY;
delete process.env.MERCURY_MODE;

const TAG = `mjl${Date.now().toString(36)}`;
const orgIds: string[] = [];
let failed = 0;

function check(label: string, ok: boolean, extra?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
}

/** Код отказа загрузки или текст другой ошибки. */
async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "ok";
  } catch (error) {
    return error instanceof JournalLoadError ? error.code : `error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

type StoredRow = Record<string, unknown> & { id: string };

async function docState(id: string) {
  const doc = await db.journalDocument.findUniqueOrThrow({ where: { id }, select: { config: true } });
  const config = (doc.config ?? {}) as Record<string, unknown>;
  return {
    config,
    rows: (Array.isArray(config.rows) ? config.rows : []) as StoredRow[],
    list: (key: string) => (Array.isArray(config[key]) ? (config[key] as string[]) : []),
  };
}

async function setRows(id: string, rows: StoredRow[]) {
  const { config } = await docState(id);
  await db.journalDocument.update({ where: { id }, data: { config: { ...config, rows } } });
}

const vsdById = (id: string) => db.mercuryVetDocument.findUniqueOrThrow({ where: { id } });
const commandsFor = (vetDocumentId: string) =>
  db.mercuryOutbox.findMany({ where: { vetDocumentId, isCommand: true }, orderBy: { createdAt: "asc" } });

async function main() {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));

  // Организация как после регистрации (пробный — Меркурий в нём есть), с двумя точками.
  const org = await db.organization.create({
    data: {
      name: `Смоук Меркурий ${TAG}`,
      type: "restaurant",
      subscriptionPlan: "free",
      perLocationJournals: true,
      journalAutomationJson: defaultJournalAutomationJson(),
      disabledJournalCodes: [...DEFAULT_OFF_JOURNAL_CODES],
    },
  });
  orgIds.push(org.id);
  const pointA = await db.building.create({ data: { organizationId: org.id, name: "Точка А", sortOrder: 0 } });
  const pointB = await db.building.create({ data: { organizationId: org.id, name: "Точка Б", sortOrder: 1 } });
  const manager = await db.user.create({
    data: { email: `${TAG}-m@example.test`, name: "Руководитель Смоук", passwordHash: "x", role: "manager", organizationId: org.id },
  });
  const cook = await db.user.create({
    data: { email: `${TAG}-c@example.test`, name: "Повар Смоук", passwordHash: "x", role: "cook", organizationId: org.id },
  });

  const templates = await db.journalTemplate.findMany({
    where: { code: { in: ["incoming_raw_materials_control", "incoming_control", "hygiene"] } },
    select: { id: true, code: true },
  });
  const templateId = (code: string) => {
    const found = templates.find((template) => template.code === code);
    if (!found) throw new Error(`Нет шаблона ${code} — запустите prisma/seed.ts`);
    return found.id;
  };
  const makeDoc = (code: string, title: string, extra: { status?: string; buildingId?: string | null } = {}) =>
    db.journalDocument.create({
      data: {
        organizationId: org.id,
        templateId: templateId(code),
        title,
        dateFrom: monthStart,
        dateTo: monthEnd,
        status: extra.status ?? "active",
        buildingId: extra.buildingId === undefined ? pointA.id : extra.buildingId,
        config: {},
      },
    });
  const rawDoc = await makeDoc("incoming_raw_materials_control", "Сырьё — точка А");
  const productDoc = await makeDoc("incoming_control", "Продукция — точка А");
  const closedDoc = await makeDoc("incoming_raw_materials_control", "Сырьё — закрыт", { status: "closed" });
  const hygieneDoc = await makeDoc("hygiene", "Гигиена — точка А");

  const integration = await db.mercuryIntegration.create({
    data: { organizationId: org.id, issuerGuid: `issuer-${TAG}`, initiatorLogin: "smoke-login", enabled: true },
  });
  const enterprise = await db.mercuryEnterprise.create({
    data: {
      integrationId: integration.id,
      organizationId: org.id,
      buildingId: pointA.id,
      enterpriseGuid: `ent-${TAG}`,
      name: "Площадка точки А",
    },
  });

  const day = 86_400_000;
  const vsd = (n: number, extra: Record<string, unknown> = {}) => ({
    integrationId: integration.id,
    organizationId: org.id,
    enterpriseId: enterprise.id,
    buildingId: pointA.id,
    uuid: `${TAG}-${n}`,
    number: `55${n}0${n}`,
    remoteStatus: "CONFIRMED",
    localStatus: "new",
    deliveryDate: new Date(now.getTime() - day),
    processingDueAt: new Date(now.getTime() + day),
    productName: `Продукт ${n}`,
    manufacturerName: `Завод ${n}`,
    consignorName: n <= 3 ? "ООО «Мясной двор»" : "АО «Молочный край»",
    volume: 10 + n,
    unit: "kg",
    batchNumber: `П-${n}`,
    expiryDate: new Date(now.getTime() + 10 * day),
    accompanyingDocs: `ТТН № ${700 + (n <= 3 ? 1 : 2)} от ${now.toISOString().slice(0, 10)}`,
    raw: {},
    lastSyncedAt: now,
    ...extra,
  });
  const created = await Promise.all([
    db.mercuryVetDocument.create({ data: vsd(1) }),
    db.mercuryVetDocument.create({ data: vsd(2, { buildingId: null }) }),
    db.mercuryVetDocument.create({ data: vsd(3) }),
    db.mercuryVetDocument.create({ data: vsd(4) }),
    db.mercuryVetDocument.create({ data: vsd(5) }),
    db.mercuryVetDocument.create({ data: vsd(6) }),
    db.mercuryVetDocument.create({ data: vsd(7, { buildingId: pointB.id }) }),
    db.mercuryVetDocument.create({ data: vsd(8, { localStatus: "processed" }) }),
    db.mercuryVetDocument.create({ data: vsd(9, { localStatus: "irrelevant" }) }),
  ]);
  const [v1, v2, v3, v4, v5, v6, vOther, vDone, vIrrelevant] = created;
  const cookActor = { id: cook.id, name: cook.name };
  const managerActor = { id: manager.id, name: manager.name };

  // ── AC2: что окно показывает ──
  const listed = new Set((await listLoadableVetDocuments({ organizationId: org.id, document: rawDoc })).map((item) => item.id));
  check(
    "список: ВСД точки и общие, без чужой точки, погашенных и неактуальных",
    [v1, v2, v3, v4, v5, v6].every((item) => listed.has(item.id)) &&
      ![vOther, vDone, vIrrelevant].some((item) => listed.has(item.id)),
    [...listed],
  );

  // ── AC3 + AC5: сотрудник вносит две позиции в журнал сырья, без гашения ──
  const batchesBefore = await db.batch.count({ where: { organizationId: org.id } });
  const rawLoad = await loadVetDocumentsIntoJournal({
    organizationId: org.id,
    documentId: rawDoc.id,
    actor: cookActor,
    withdraw: false,
    items: [
      { vetDocumentId: v1.id, check: { decision: "accept", transportOk: true, documentsOk: true, packagingOk: true, organolepticOk: true, productTemperature: "+2" } },
      {
        vetDocumentId: v2.id,
        check: { decision: "reject", transportOk: true, documentsOk: true, packagingOk: false, organolepticOk: true, reason: "Порвана упаковка" },
      },
    ],
  });
  let raw = await docState(rawDoc.id);
  const row1 = raw.rows.find((row) => row.mercuryVsdUuid === v1.uuid);
  const row2 = raw.rows.find((row) => row.mercuryVsdUuid === v2.uuid);
  check("сырьё: две строки, команд гашения нет", raw.rows.length === 2 && rawLoad.loaded.length === 2 && rawLoad.queued === 0, rawLoad);
  check(
    "сырьё: колонки журнала из ВСД",
    row1?.productName === "Продукт 1" &&
      row1.manufacturer === "Завод 1" &&
      row1.supplier === "ООО «Мясной двор»" &&
      typeof row1.expiryDate === "string" &&
      row1.expiryDate.length > 0 &&
      typeof row1.note === "string" &&
      row1.note.includes("ТТН № 701") &&
      row1.note.includes("П-1") &&
      row1.acceptanceDecision === "accept" &&
      row1.transportCondition === "satisfactory",
    row1,
  );
  check(
    "сырьё: отказ — решение, упаковка и причина в строке",
    row2?.acceptanceDecision === "reject" &&
      row2.packagingCompliance === "non_compliant" &&
      typeof row2.note === "string" &&
      row2.note.includes("Порвана упаковка"),
    row2,
  );
  check(
    "сырьё: справочники журнала пополнены",
    raw.list("products").includes("Продукт 1") &&
      raw.list("manufacturers").includes("Завод 2") &&
      raw.list("suppliers").includes("ООО «Мясной двор»"),
    { products: raw.list("products"), suppliers: raw.list("suppliers") },
  );
  const fresh1 = await vsdById(v1.id);
  const fresh2 = await vsdById(v2.id);
  check(
    "сырьё: ВСД связан со строкой и ждёт гашения (acknowledged)",
    fresh1.localStatus === "acknowledged" &&
      fresh1.journalDocumentId === rawDoc.id &&
      fresh1.journalRowId === row1?.id &&
      fresh2.localStatus === "acknowledged" &&
      fresh2.journalRowId === row2?.id,
    { fresh1: [fresh1.localStatus, fresh1.journalRowId], fresh2: [fresh2.localStatus, fresh2.journalRowId] },
  );
  check("сырьё: общий ВСД стал ВСД точки журнала", fresh2.buildingId === pointA.id, fresh2.buildingId);
  const batch1 = fresh1.batchId ? await db.batch.findUnique({ where: { id: fresh1.batchId } }) : null;
  const batch2 = fresh2.batchId ? await db.batch.findUnique({ where: { id: fresh2.batchId } }) : null;
  check(
    "сырьё: партии заведены и связаны со строкой и ВСД",
    (await db.batch.count({ where: { organizationId: org.id } })) === batchesBefore + 2 &&
      batch1?.status === "received" &&
      batch1.buildingId === pointA.id &&
      row1?.batchId === batch1.id &&
      row1.batchCode === batch1.code &&
      fresh1.batchKey === batch1.code &&
      batch2?.status === "rejected",
    { batch1, batch2, row1: row1 && [row1.batchId, row1.batchCode] },
  );
  check("сырьё: без гашения — команд в очереди нет", (await commandsFor(v1.id)).length === 0 && (await commandsFor(v2.id)).length === 0);

  // ── AC4: без дублей ──
  const beforeRepeat = { rows: raw.rows.length, batches: await db.batch.count({ where: { organizationId: org.id } }) };
  const repeat = await refusal(() =>
    loadVetDocumentsIntoJournal({ organizationId: org.id, documentId: rawDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v1.id }] }),
  );
  raw = await docState(rawDoc.id);
  check(
    "повтор того же ВСД — «уже внесён», ничего не записано",
    repeat === "already_loaded" &&
      raw.rows.length === beforeRepeat.rows &&
      (await db.batch.count({ where: { organizationId: org.id } })) === beforeRepeat.batches,
    { repeat },
  );
  const sameTwice = await refusal(() =>
    loadVetDocumentsIntoJournal({
      organizationId: org.id,
      documentId: rawDoc.id,
      actor: cookActor,
      withdraw: false,
      items: [{ vetDocumentId: v3.id }, { vetDocumentId: v3.id }],
    }),
  );
  check("один ВСД дважды в запросе — отказ", sameTwice === "already_loaded", sameTwice);

  const parallel = await Promise.all(
    [rawDoc.id, rawDoc.id, productDoc.id].map((documentId) =>
      refusal(() =>
        loadVetDocumentsIntoJournal({ organizationId: org.id, documentId, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v3.id }] }),
      ),
    ),
  );
  const v3Rows =
    (await docState(rawDoc.id)).rows.filter((row) => row.mercuryVsdUuid === v3.uuid).length +
    (await docState(productDoc.id)).rows.filter((row) => row.mercuryVsdUuid === v3.uuid).length;
  const v3Batches = await db.batch.count({ where: { organizationId: org.id, productName: "Продукт 3" } });
  check(
    "параллельная загрузка одного ВСД в два журнала — одна строка, одна партия",
    parallel.filter((code) => code === "ok").length === 1 &&
      parallel.filter((code) => code === "already_loaded").length === 2 &&
      v3Rows === 1 &&
      v3Batches === 1,
    { parallel, v3Rows, v3Batches },
  );

  // ── AC5: отказы ──
  check(
    "ВСД другой точки в журнал точки А — не найден",
    (await refusal(() =>
      loadVetDocumentsIntoJournal({ organizationId: org.id, documentId: rawDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: vOther.id }] }),
    )) === "not_found",
  );
  const rowsBeforeReason = (await docState(productDoc.id)).rows.length;
  const noReason = await refusal(() =>
    loadVetDocumentsIntoJournal({
      organizationId: org.id,
      documentId: productDoc.id,
      actor: managerActor,
      withdraw: true,
      items: [{ vetDocumentId: v4.id, check: { decision: "reject", transportOk: true, documentsOk: true, packagingOk: true, organolepticOk: false, reason: " " } }],
    }),
  );
  const v4AfterRefusal = await vsdById(v4.id);
  check(
    "отказ без причины — 400 reason_required, ВСД свободен",
    noReason === "reason_required" &&
      v4AfterRefusal.localStatus === "new" &&
      v4AfterRefusal.journalRowId === null &&
      (await docState(productDoc.id)).rows.length === rowsBeforeReason,
    { noReason, status: v4AfterRefusal.localStatus },
  );
  // Журнал сырья: документы и партия, которые Меркурий кладёт в «Примечание», — не причина отказа.
  const rawRowsBeforeReason = (await docState(rawDoc.id)).rows.length;
  const fill4 = vsdFormFill(loaderVsdFromRecord(await vsdById(v4.id)));
  const rawNoReason = [
    await refusal(() =>
      loadVetDocumentsIntoJournal({
        organizationId: org.id,
        documentId: rawDoc.id,
        actor: managerActor,
        withdraw: true,
        items: [{ vetDocumentId: v4.id, check: { decision: "reject", transportOk: true, documentsOk: true, packagingOk: false, organolepticOk: true, reason: "" } }],
      }),
    ),
    await refusal(() =>
      loadVetDocumentsIntoJournal({
        organizationId: org.id,
        documentId: rawDoc.id,
        actor: managerActor,
        withdraw: true,
        items: [
          {
            vetDocumentId: v4.id,
            row: {
              productName: fill4.productName,
              manufacturer: fill4.manufacturer,
              supplier: fill4.supplier,
              packagingCompliance: "non_compliant",
              // Как подставляет окно строки сырья (`applyVsdFill`).
              note: [fill4.accompanyingDocs, fill4.batchInfo].filter(Boolean).join("; "),
            },
          },
        ],
      }),
    ),
  ];
  const v4AfterRaw = await vsdById(v4.id);
  check(
    "сырьё: отказ, где в примечании только документы и партия из Меркурия, — reason_required, ВСД свободен",
    rawNoReason.every((code) => code === "reason_required") &&
      v4AfterRaw.localStatus === "new" &&
      v4AfterRaw.journalRowId === null &&
      (await docState(rawDoc.id)).rows.length === rawRowsBeforeReason &&
      (await commandsFor(v4.id)).length === 0,
    { rawNoReason, status: v4AfterRaw.localStatus },
  );
  check(
    "закрытый журнал — отказ",
    (await refusal(() =>
      loadVetDocumentsIntoJournal({ organizationId: org.id, documentId: closedDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v4.id }] }),
    )) === "document_closed",
  );
  check(
    "не журнал приёмки — отказ",
    (await refusal(() =>
      loadVetDocumentsIntoJournal({ organizationId: org.id, documentId: hygieneDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v4.id }] }),
    )) === "not_acceptance_journal",
  );
  const otherOrg = await db.organization.create({
    data: { name: `Смоук Меркурий чужая ${TAG}`, type: "restaurant", subscriptionPlan: "free" },
  });
  orgIds.push(otherOrg.id);
  await db.mercuryIntegration.create({
    data: { organizationId: otherOrg.id, issuerGuid: `issuer-other-${TAG}`, initiatorLogin: "other", enabled: true },
  });
  check(
    "журнал чужой организации — не найден",
    (await refusal(() =>
      loadVetDocumentsIntoJournal({ organizationId: otherOrg.id, documentId: rawDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v4.id }] }),
    )) === "not_found",
  );

  // ── AC3 + AC6: руководство вносит в журнал продукции и гасит ──
  const productLoad = await loadVetDocumentsIntoJournal({
    organizationId: org.id,
    documentId: productDoc.id,
    actor: managerActor,
    withdraw: true,
    items: [
      { vetDocumentId: v4.id, check: { decision: "accept", transportOk: true, documentsOk: true, packagingOk: true, organolepticOk: true, productTemperature: "+3", deliveryHour: "09", deliveryMinute: "15" } },
      { vetDocumentId: v5.id, check: { decision: "reject", transportOk: false, documentsOk: true, packagingOk: true, organolepticOk: false, reason: "Температура выше нормы" } },
    ],
  });
  const product = await docState(productDoc.id);
  const row4 = product.rows.find((row) => row.mercuryVsdUuid === v4.uuid);
  check(
    "продукция: колонки журнала из ВСД",
    row4?.productName === "Продукт 4" &&
      typeof row4.manufacturerSupplier === "string" &&
      row4.manufacturerSupplier.includes("Завод 4") &&
      typeof row4.accompanyingDocs === "string" &&
      row4.accompanyingDocs.includes("ТТН № 702") &&
      typeof row4.batchInfo === "string" &&
      row4.batchInfo.includes("П-4") &&
      row4.productTemperature === "+3" &&
      row4.deliveryHour === "09" &&
      row4.acceptanceDecision === "accept",
    row4,
  );
  const fresh4 = await vsdById(v4.id);
  const fresh5 = await vsdById(v5.id);
  const [command4] = await commandsFor(v4.id);
  const [command5] = await commandsFor(v5.id);
  const payload4 = (command4?.payload ?? {}) as Record<string, unknown>;
  const payload5 = (command5?.payload ?? {}) as Record<string, unknown>;
  check(
    "руководство с галочкой: ВСД гасятся, по команде на ВСД",
    productLoad.queued === 2 &&
      fresh4.localStatus === "processing" &&
      fresh5.localStatus === "processing" &&
      command4?.action === "processIncomingConsignment" &&
      command5?.action === "processIncomingConsignment",
    { queued: productLoad.queued, statuses: [fresh4.localStatus, fresh5.localStatus] },
  );
  check(
    "команда гашения — данные проверки из строки",
    payload4.decision === "ACCEPT" &&
      payload4.productTemperature === "+3" &&
      payload4.transportConditionOk === true &&
      payload4.discrepancyReason === null &&
      payload4.vetDocumentUuid === v4.uuid &&
      payload4.enterpriseGuid === enterprise.enterpriseGuid &&
      payload4.initiatorLogin === "smoke-login" &&
      payload5.decision === "REJECT" &&
      payload5.transportConditionOk === false &&
      payload5.discrepancyReason === "Температура выше нормы",
    { payload4, payload5 },
  );

  // ── AC8: строка из окна «Заполнить из Меркурия» ──
  const typed = await loadVetDocumentsIntoJournal({
    organizationId: org.id,
    documentId: productDoc.id,
    actor: cookActor,
    withdraw: false,
    items: [
      {
        vetDocumentId: v6.id,
        row: {
          id: "client-row-id",
          batchId: "forged-batch",
          deliveryDate: now.toISOString().slice(0, 10),
          productName: "Продукт 6 (поправлено)",
          manufacturerSupplier: "Завод 6 / АО «Молочный край»",
          acceptanceDecision: "accept",
          productTemperature: "+4",
        },
      },
    ],
  });
  const row6 = (await docState(productDoc.id)).rows.find((row) => row.mercuryVsdUuid === v6.uuid);
  const fresh6 = await vsdById(v6.id);
  check(
    "окно строки: строка человека сохранена, связь и партия — с сервера",
    row6?.productName === "Продукт 6 (поправлено)" &&
      row6.productTemperature === "+4" &&
      row6.id !== "client-row-id" &&
      row6.batchId !== "forged-batch" &&
      row6.batchId === fresh6.batchId &&
      fresh6.journalRowId === row6.id &&
      fresh6.localStatus === "acknowledged" &&
      typed.queued === 0,
    { row6, fresh6: [fresh6.localStatus, fresh6.journalRowId, fresh6.batchId] },
  );

  // ── AC4: «Оформить приёмку» на «Входящих ВСД» по ВСД, уже внесённому в журнал ──
  const viaIncoming = await refusal(() =>
    processIncomingVetDocument({
      vetDocumentId: v2.id,
      organizationId: org.id,
      actor: { id: manager.id, name: manager.name, role: "manager" },
      check: { transportConditionOk: true, packagingOk: true, organolepticOk: true, documentsOk: true, decision: "ACCEPT" },
      withdraw: true,
    }),
  );
  check(
    "«Оформить приёмку» по ВСД со строкой в журнале — «уже внесён», второй строки нет",
    viaIncoming === "already_loaded" &&
      (await docState(productDoc.id)).rows.every((row) => row.mercuryVsdUuid !== v2.uuid) &&
      (await commandsFor(v2.id)).length === 0,
    viaIncoming,
  );

  // ── Р3: строку удалили — ВСД снова можно внести в этот журнал ──
  raw = await docState(rawDoc.id);
  await setRows(rawDoc.id, raw.rows.filter((row) => row.mercuryVsdUuid !== v1.uuid));
  const relisted = (await listLoadableVetDocuments({ organizationId: org.id, document: await db.journalDocument.findUniqueOrThrow({ where: { id: rawDoc.id } }) })).map((item) => item.id);
  const notInOther = (await listLoadableVetDocuments({ organizationId: org.id, document: productDoc })).map((item) => item.id);
  check(
    "удалённая строка: ВСД снова в окне этого журнала, но не другого",
    relisted.includes(v1.id) && !notInOther.includes(v1.id),
    { relisted, notInOther },
  );
  const reload = await refusal(() =>
    loadVetDocumentsIntoJournal({ organizationId: org.id, documentId: rawDoc.id, actor: cookActor, withdraw: false, items: [{ vetDocumentId: v1.id }] }),
  );
  const reloaded1 = await vsdById(v1.id);
  const newRow1 = (await docState(rawDoc.id)).rows.find((row) => row.mercuryVsdUuid === v1.uuid);
  check(
    "удалённая строка: ВСД внесён заново, связан с новой строкой",
    reload === "ok" && Boolean(newRow1) && reloaded1.journalRowId === newRow1?.id && newRow1?.id !== row1?.id,
    { reload, journalRowId: reloaded1.journalRowId },
  );

  // ── AC6: «Погасить в Меркурии» на «Входящих ВСД» ──
  await withdrawJournalVetDocument({ organizationId: org.id, vetDocumentId: v1.id, actor: managerActor });
  const withdrawn1 = await vsdById(v1.id);
  const [command1] = await commandsFor(v1.id);
  const payload1 = (command1?.payload ?? {}) as Record<string, unknown>;
  check(
    "«Погасить в Меркурии»: команда из строки журнала, ВСД гасится",
    withdrawn1.localStatus === "processing" &&
      withdrawn1.processedById === manager.id &&
      command1?.action === "processIncomingConsignment" &&
      payload1.decision === "ACCEPT" &&
      payload1.vetDocumentUuid === v1.uuid &&
      payload1.initiatorLogin === "smoke-login",
    { status: withdrawn1.localStatus, payload1 },
  );
  check(
    "«Погасить в Меркурии» второй раз — отказ, вторая команда не ставится",
    (await refusal(() => withdrawJournalVetDocument({ organizationId: org.id, vetDocumentId: v1.id, actor: managerActor }))) === "not_found" &&
      (await commandsFor(v1.id)).length === 1,
  );
  raw = await docState(rawDoc.id);
  await setRows(rawDoc.id, raw.rows.filter((row) => row.mercuryVsdUuid !== v2.uuid));
  const missing = await refusal(() => withdrawJournalVetDocument({ organizationId: org.id, vetDocumentId: v2.id, actor: managerActor }));
  const back2 = await vsdById(v2.id);
  check(
    "«Погасить в Меркурии» без строки в журнале — 409, ВСД снова новый",
    missing === "row_missing" &&
      back2.localStatus === "new" &&
      back2.journalRowId === null &&
      back2.journalDocumentId === null &&
      (await commandsFor(v2.id)).length === 0,
    { missing, status: back2.localStatus },
  );

  // ── AC7: «Обновить» ──
  const pending = await refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id, deadlineMs: 0, passDelayMs: 50 });
  await refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id, deadlineMs: 0, passDelayMs: 50 });
  const openReads = await db.mercuryOutbox.count({
    where: { integrationId: integration.id, isCommand: false, status: { in: ["pending", "submitted"] } },
  });
  check("«Обновить» дважды подряд — одно чтение в очереди, не два", pending.done === false && openReads === 1, { pending, openReads });

  const vsdBefore = await db.mercuryVetDocument.count({ where: { organizationId: org.id } });
  const mocked = await refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id, deadlineMs: 15_000, passDelayMs: 100 });
  const vsdAfter = await db.mercuryVetDocument.count({ where: { organizationId: org.id } });
  const pulled = await db.mercuryVetDocument.findMany({
    where: { organizationId: org.id, uuid: { notIn: created.map((item) => item.uuid) } },
    select: { buildingId: true, localStatus: true },
  });
  check(
    "«Обновить» под моком: Меркурий ответил, новые ВСД точки пришли",
    mocked.done === true &&
      mocked.lastSyncAt !== null &&
      mocked.lastSyncError === null &&
      vsdAfter > vsdBefore &&
      pulled.every((item) => item.buildingId === pointA.id),
    { mocked, vsdBefore, vsdAfter },
  );
  check(
    "«Обновить»: команды гашения не трогает",
    (await db.mercuryOutbox.count({ where: { integrationId: integration.id, isCommand: true, status: { not: "pending" } } })) === 0,
  );

  process.env.MERCURY_MODE = "live";
  const live = await refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id, deadlineMs: 5_000, passDelayMs: 100 });
  delete process.env.MERCURY_MODE;
  const savedError = (await db.mercuryIntegration.findUniqueOrThrow({ where: { id: integration.id } })).lastSyncError;
  check(
    "«Обновить» в боевом режиме без ключа — причина в lastSyncError",
    typeof live.lastSyncError === "string" && live.lastSyncError.includes("MERCURY_API_KEY") && savedError === live.lastSyncError,
    { live, savedError },
  );
  const recovered = await refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id, deadlineMs: 15_000, passDelayMs: 100 });
  check("«Обновить» снова под моком — ошибка чтения очищена", recovered.done === true && recovered.lastSyncError === null, recovered);

  await db.mercuryIntegration.update({ where: { id: integration.id }, data: { enabled: false } });
  check(
    "Меркурий выключен — «Обновить» и загрузка отказывают",
    (await refusal(() => refreshMercuryForPoint({ organizationId: org.id, buildingId: pointA.id }))) === "not_connected",
  );
}

main()
  .catch((error) => {
    failed += 1;
    console.error("FAIL crash", error);
  })
  .finally(async () => {
    for (const id of orgIds) {
      await db.user.deleteMany({ where: { organizationId: id } }).catch(() => undefined);
      await db.organization.delete({ where: { id } }).catch((error) => console.error("cleanup", id, error));
    }
    console.log(failed === 0 ? "RESULT: all checks passed" : `RESULT: ${failed} check(s) failed`);
    await db.$disconnect().catch(() => undefined);
    process.exit(failed === 0 ? 0 : 1);
  });
