/**
 * Запись по QR (и из TasksFlow) должна попадать туда, откуда журнал её
 * показывает. 2026-12-09: реестры и «Мониторинг ККТ» писали в
 * `JournalDocumentEntry` «сотрудник × день», экран их не показывал, а второй
 * скан за день переписывал первый (ООО «Ранкон»). Тест сверяет каждый журнал
 * каталога: новый журнал без своего адаптера не пройдёт молча.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { hasDocumentFillUi, isDocumentTemplate } from "@/lib/journal-document-helpers";
import { isGenericRegisterJournal } from "@/lib/register-journals";
import { journalFillHints } from "@/lib/journal-fill-hints";
import { adapterWriteTarget } from "./index";

/**
 * Документные журналы без своего адаптера, чей экран читает именно
 * `JournalDocumentEntry` (сверено вручную 2026-12-09): медкнижки и
 * санитарный день — через `/api/journal-documents/[id]/entries`, фритюр —
 * `document.entries`. Добавить сюда журнал можно, только проверив его экран.
 */
const DOCUMENT_ENTRY_SCREENS = new Set(["med_books", "sanitary_day_control", "fryer_oil"]);

test("каждый журнал каталога пишет QR-запись туда, где её показывает экран", () => {
  const problems: string[] = [];
  for (const { code } of ACTIVE_JOURNAL_CATALOG) {
    const target = adapterWriteTarget(code);
    if (target === "specific") continue;
    if (isGenericRegisterJournal(code)) {
      if (target !== "register-rows") problems.push(`${code}: реестр, а пишет в ${target}`);
      continue;
    }
    if (!hasDocumentFillUi(code)) {
      if (target !== "journal-entries") problems.push(`${code}: журнал записей (JournalEntry), а пишет в ${target}`);
      continue;
    }
    if (!isDocumentTemplate(code)) {
      problems.push(`${code}: свой экран документа без своего адаптера — запись по QR не будет видна`);
      continue;
    }
    if (!DOCUMENT_ENTRY_SCREENS.has(code)) {
      problems.push(`${code}: общий адаптер пишет в JournalDocumentEntry — проверьте, что экран показывает эти записи, и добавьте код в DOCUMENT_ENTRY_SCREENS`);
    }
  }
  assert.deepEqual(problems, []);
});

test("реестры и журналы записей по QR добавляют строку, а не перезаписывают", () => {
  for (const { code } of ACTIVE_JOURNAL_CATALOG) {
    const target = adapterWriteTarget(code);
    if (target === "register-rows" || target === "journal-entries") {
      assert.equal(journalFillHints(code).append, true, code);
    }
  }
});
