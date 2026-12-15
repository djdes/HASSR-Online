import assert from "node:assert/strict";
import test from "node:test";
import { DB_TEST_SKIP, createDbFixture } from "./public-api/db-test-fixtures";

/**
 * Версии документов журналов на живой локальной базе (spec
 * mcp-user-scope-and-journal-versions-2026-12-15, AC4–AC5):
 *
 *   WESETUP_DB_TESTS=1 DATABASE_URL=postgresql://…/wesetup_wt_versions \
 *     node --import tsx --test src/lib/journal-versions.db.test.ts
 */
test("версии документов журналов на живой базе", { skip: DB_TEST_SKIP }, async (t) => {
  const versions = await import("./journal-versions.server");
  const fx = await createDbFixture();
  try {
    const org = await fx.makeOrg();
    const other = await fx.makeOrg("Чужое кафе");
    const manager = await fx.makeUser(org.id, { role: "manager", name: "Руководитель Тест" });
    const anna = await fx.makeUser(org.id, { role: "cook", name: "Иванова Анна" });
    const petr = await fx.makeUser(org.id, { role: "cook", name: "Петров Пётр" });
    const actor = { id: manager.id, name: manager.name };
    const template = await fx.db.journalTemplate.findFirst({ where: { code: "hygiene" }, select: { id: true } });
    if (!template) throw new Error("в базе нет шаблона hygiene — запустите prisma/seed.ts");
    const [pointA, pointB] = await Promise.all([
      fx.db.building.create({ data: { organizationId: org.id, name: "Точка А" }, select: { id: true } }),
      fx.db.building.create({ data: { organizationId: org.id, name: "Точка Б" }, select: { id: true } }),
    ]);
    const day = (n: number) => new Date(Date.UTC(2026, 11, n));

    async function makeDoc(organizationId: string, title: string, buildingId: string | null = pointA.id) {
      return fx.db.journalDocument.create({
        data: { organizationId, templateId: template!.id, title, dateFrom: day(1), dateTo: day(31), buildingId, config: { rows: 2 } },
        select: { id: true },
      });
    }
    async function setCell(documentId: string, employeeId: string, n: number, data: Record<string, string>) {
      await fx.db.journalDocumentEntry.upsert({
        where: { documentId_employeeId_date: { documentId, employeeId, date: day(n) } },
        create: { documentId, employeeId, date: day(n), data },
        update: { data },
      });
    }
    async function cells(documentId: string) {
      const rows = await fx.db.journalDocumentEntry.findMany({ where: { documentId }, orderBy: [{ date: "asc" }, { employeeId: "asc" }] });
      return rows.map((row) => `${row.employeeId === anna.id ? "anna" : row.employeeId === petr.id ? "petr" : "?"}:${row.date.getUTCDate()}:${JSON.stringify(row.data)}`);
    }
    const versionCount = (documentId: string, reason?: string) =>
      fx.db.journalDocumentVersion.count({ where: { documentId, ...(reason ? { reason } : {}) } });

    const doc = await makeDoc(org.id, "Гигиена декабрь");
    await setCell(doc.id, anna.id, 1, { status: "healthy" });
    await setCell(doc.id, petr.id, 1, { status: "healthy" });

    await t.test("ночная копия пишется один раз, пока документ не меняется", async () => {
      const first = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "daily" });
      assert.equal(first.status, "created");
      const again = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "daily" });
      assert.equal(again.status, "unchanged");
      await setCell(doc.id, anna.id, 2, { status: "healthy" });
      const changed = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "daily" });
      assert.equal(changed.status, "created");
      assert.equal(await versionCount(doc.id, "daily"), 2);
      const row = await fx.db.journalDocumentVersion.findFirstOrThrow({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } });
      assert.equal(row.entryCount, 3);
      assert.equal(row.buildingId, pointA.id);
      const payload = await versions.decodeVersionPayload(row.payload);
      assert.equal(payload.entries.length, 3);
      assert.deepEqual(payload.document.config, { rows: 2 });
    });

    await t.test("чужая организация: снимок не находит документ", async () => {
      const result = await versions.snapshotDocument({ documentId: doc.id, organizationId: other.id, reason: "manual" });
      assert.equal(result.status, "missing");
    });

    await t.test("перед записью ИИ: одна точка возврата на человека за 10 минут", async () => {
      await setCell(doc.id, anna.id, 3, { status: "healthy" });
      const first = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "before_ai", actor });
      assert.equal(first.status, "created");
      await setCell(doc.id, anna.id, 4, { status: "healthy" });
      const same = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "before_ai", actor });
      assert.equal(same.status, "unchanged");
      const otherActor = await versions.snapshotDocument({
        documentId: doc.id,
        organizationId: org.id,
        reason: "before_ai",
        actor: { id: anna.id, name: anna.name },
      });
      assert.equal(otherActor.status, "created");
    });

    await t.test("«Сохранить копию сейчас» руководителя точки сохраняет только свои точки", async () => {
      const docB = await makeDoc(org.id, "Гигиена точки Б", pointB.id);
      await setCell(docB.id, petr.id, 1, { status: "healthy" });
      const onlyA = await versions.snapshotChangedDocuments({
        organizationId: org.id,
        reason: "manual",
        actor,
        canSee: (buildingId) => buildingId === pointA.id,
      });
      assert.equal(onlyA.failed, 0);
      assert.equal(await versionCount(docB.id), 0);
      const all = await versions.snapshotChangedDocuments({ organizationId: org.id, reason: "manual", actor });
      assert.equal(all.created >= 1, true);
      assert.equal(await versionCount(docB.id, "manual"), 1);
      const repeat = await versions.snapshotChangedDocuments({ organizationId: org.id, reason: "manual", actor });
      assert.equal(repeat.created, 0);
    });

    await t.test("восстановление: ячейки и шапка как в копии, новые записи остаются, перед этим — копия", async () => {
      const base = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "manual", actor });
      assert.equal(base.status === "created" || base.status === "unchanged", true);
      const baseRow = await fx.db.journalDocumentVersion.findFirstOrThrow({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } });
      const before = await cells(doc.id);

      await setCell(doc.id, anna.id, 1, { status: "sick" });
      await fx.db.journalDocumentEntry.deleteMany({ where: { documentId: doc.id, employeeId: petr.id, date: day(1) } });
      await setCell(doc.id, petr.id, 10, { status: "healthy" });
      await fx.db.journalDocument.update({ where: { id: doc.id }, data: { title: "Испорчено", config: { rows: 9 } } });

      const detail = await versions.getJournalVersionDetail({ organizationId: org.id, versionId: baseRow.id, locale: "ru" });
      assert.ok(detail);
      assert.deepEqual(
        { changed: detail!.diff.changed, missing: detail!.diff.missing, added: detail!.diff.added },
        { changed: 1, missing: 1, added: 1 }
      );
      assert.deepEqual(detail!.diff.changedFields, ["title", "config"]);
      assert.equal(detail!.employees[anna.id], anna.name);

      const result = await versions.restoreJournalVersion({ organizationId: org.id, versionId: baseRow.id, actor, keepNewer: true });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.deepEqual({ created: result.created, updated: result.updated, removed: result.removed, recreated: result.recreated }, {
        created: 1,
        updated: 1,
        removed: 0,
        recreated: false,
      });
      assert.ok(result.backupVersionId);
      assert.deepEqual((await cells(doc.id)).sort(), [...before, `petr:10:${JSON.stringify({ status: "healthy" })}`].sort());
      const restoredDoc = await fx.db.journalDocument.findUniqueOrThrow({ where: { id: doc.id } });
      assert.equal(restoredDoc.title, "Гигиена декабрь");
      assert.deepEqual(restoredDoc.config, { rows: 2 });

      const backup = await fx.db.journalDocumentVersion.findUniqueOrThrow({ where: { id: result.backupVersionId! } });
      assert.equal(backup.reason, "before_restore");
      assert.equal(backup.title, "Испорчено");
      const audit = await fx.db.auditLog.findFirst({ where: { organizationId: org.id, action: "journal_version.restored", entityId: doc.id } });
      assert.ok(audit);

      // Отмена восстановления: вернуть «Испорчено» из копии перед восстановлением.
      const undo = await versions.restoreJournalVersion({ organizationId: org.id, versionId: backup.id, actor, keepNewer: false });
      assert.equal(undo.ok, true);
      const undone = await fx.db.journalDocument.findUniqueOrThrow({ where: { id: doc.id } });
      assert.equal(undone.title, "Испорчено");
      assert.equal((await cells(doc.id)).includes(`anna:1:${JSON.stringify({ status: "sick" })}`), true);
    });

    await t.test("без «оставить новые» записи после копии удаляются", async () => {
      const snap = await versions.snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "manual", actor });
      const versionId =
        snap.status === "created"
          ? snap.id
          : (await fx.db.journalDocumentVersion.findFirstOrThrow({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } })).id;
      const count = (await cells(doc.id)).length;
      await setCell(doc.id, anna.id, 20, { status: "healthy" });
      const result = await versions.restoreJournalVersion({ organizationId: org.id, versionId, actor, keepNewer: false });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.equal(result.removed, 1);
      assert.equal((await cells(doc.id)).length, count);
    });

    await t.test("удалённый документ возвращается с тем же id и записями", async () => {
      const gone = await makeDoc(org.id, "Удаляемый документ");
      await setCell(gone.id, anna.id, 5, { status: "healthy" });
      await setCell(gone.id, petr.id, 5, { status: "day_off" });
      const saved = await versions.snapshotBeforeDelete({ organizationId: org.id, documentIds: [gone.id], actor });
      assert.equal(saved, true);
      await fx.db.journalDocument.delete({ where: { id: gone.id } });

      const list = await versions.listJournalVersions({ organizationId: org.id, locale: "ru", deletedOnly: true });
      const row = list.items.find((item) => item.documentId === gone.id);
      assert.ok(row);
      assert.equal(row!.documentDeleted, true);
      assert.equal(row!.reason, "before_delete");
      assert.equal(row!.buildingName, "Точка А");
      assert.equal(row!.actorName, manager.name);

      const detail = await versions.getJournalVersionDetail({ organizationId: org.id, versionId: row!.id, locale: "ru" });
      assert.equal(detail?.diff.documentDeleted, true);
      assert.equal(detail?.diff.missing, 2);

      const result = await versions.restoreJournalVersion({ organizationId: org.id, versionId: row!.id, actor, keepNewer: true });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.equal(result.recreated, true);
      assert.equal(result.backupVersionId, null);
      const back = await fx.db.journalDocument.findUniqueOrThrow({ where: { id: gone.id } });
      assert.equal(back.organizationId, org.id);
      assert.equal(back.title, "Удаляемый документ");
      assert.equal(back.buildingId, pointA.id);
      assert.equal((await cells(gone.id)).length, 2);
    });

    await t.test("снимок перед удалением несуществующего документа → false (удаление не идёт)", async () => {
      assert.equal(await versions.snapshotBeforeDelete({ organizationId: org.id, documentIds: ["нет-такого"], actor }), false);
    });

    await t.test("записи уволенного сотрудника пропускаются, точка без объекта обнуляется", async () => {
      const temp = await fx.makeUser(org.id, { role: "cook", name: "Временный Сотрудник" });
      const pointC = await fx.db.building.create({ data: { organizationId: org.id, name: "Точка В" }, select: { id: true } });
      const tempDoc = await makeDoc(org.id, "Документ с временным", pointC.id);
      await setCell(tempDoc.id, temp.id, 6, { status: "healthy" });
      await setCell(tempDoc.id, anna.id, 6, { status: "healthy" });
      assert.equal(await versions.snapshotBeforeDelete({ organizationId: org.id, documentIds: [tempDoc.id], actor }), true);
      const versionRow = await fx.db.journalDocumentVersion.findFirstOrThrow({ where: { documentId: tempDoc.id } });
      await fx.db.journalDocument.delete({ where: { id: tempDoc.id } });
      await fx.db.user.delete({ where: { id: temp.id } });
      await fx.db.building.delete({ where: { id: pointC.id } });

      const result = await versions.restoreJournalVersion({ organizationId: org.id, versionId: versionRow.id, actor, keepNewer: true });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.equal(result.skipped, 1);
      assert.equal(result.created, 1);
      const back = await fx.db.journalDocument.findUniqueOrThrow({ where: { id: tempDoc.id } });
      assert.equal(back.buildingId, null);
    });

    await t.test("чужая организация не видит и не восстанавливает версию; чужая точка — тоже", async () => {
      const row = await fx.db.journalDocumentVersion.findFirstOrThrow({ where: { documentId: doc.id } });
      assert.equal(await versions.getJournalVersionDetail({ organizationId: other.id, versionId: row.id, locale: "ru" }), null);
      const foreign = await versions.restoreJournalVersion({ organizationId: other.id, versionId: row.id, actor, keepNewer: true });
      assert.equal(foreign.ok, false);
      const otherPoint = await versions.restoreJournalVersion({
        organizationId: org.id,
        versionId: row.id,
        actor,
        keepNewer: true,
        canSee: (buildingId) => buildingId === pointB.id,
      });
      assert.equal(otherPoint.ok, false);
      const otherList = await versions.listJournalVersions({ organizationId: other.id, locale: "ru" });
      assert.equal(otherList.items.length, 0);
      const pointBOnly = await versions.listJournalVersions({
        organizationId: org.id,
        locale: "ru",
        visibleWhere: { OR: [{ buildingId: { in: [pointB.id] } }] },
      });
      assert.equal(pointBOnly.items.length > 0, true);
      assert.equal(pointBOnly.items.every((item) => item.buildingId === pointB.id), true);
    });

    await t.test("поиск по названию документа и журнала", async () => {
      const byTitle = await versions.listJournalVersions({ organizationId: org.id, locale: "ru", query: "ТОЧКИ б" });
      assert.equal(byTitle.items.length > 0, true);
      assert.equal(byTitle.items.every((item) => item.title === "Гигиена точки Б"), true);
      const none = await versions.listJournalVersions({ organizationId: org.id, locale: "ru", query: "нет такого документа" });
      assert.equal(none.items.length, 0);
    });

    await t.test("копии старше 30 дней удаляются", async () => {
      const old = await versions.snapshotDocument({
        documentId: doc.id,
        organizationId: org.id,
        reason: "before_delete",
        now: new Date(Date.now() - 40 * 86_400_000),
      });
      assert.equal(old.status, "created");
      const total = await fx.db.journalDocumentVersion.count({ where: { organizationId: org.id } });
      const purged = await versions.purgeExpiredJournalVersions(new Date(), org.id);
      assert.equal(purged, 1);
      assert.equal(await fx.db.journalDocumentVersion.count({ where: { organizationId: org.id } }), total - 1);
    });
  } finally {
    await fx.cleanup();
  }
});
