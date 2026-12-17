import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CCP_MONITORING_FIELDS } from "@/lib/ccp-monitoring-journal";
import { decideJournalAcl } from "@/lib/journal-acl";
import { resolveEntryFieldLabel } from "@/lib/journal-entry-field-labels";

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const actor = (role: string, permissionPreset: string | null = null) => ({ role, isRoot: false, permissionPreset });

// Вход на сайт по паролю кладёт в сессию роль из базы («manager»), а вход
// через Telegram / QR — старое имя («owner»). Утверждать должны оба.
test("утвердить запись может руководство под любым именем роли", () => {
  for (const role of ["manager", "owner", "head_chef", "technologist"]) {
    assert.equal(decideJournalAcl(actor(role), "finalize", null), true, role);
  }
});

test("утвердить запись может ROOT и сотрудник с правом «закрывать» журнал", () => {
  assert.equal(decideJournalAcl({ role: "cook", isRoot: true, permissionPreset: null }, "finalize", null), true);
  const row = { templateCode: "ccp_monitoring", canRead: true, canWrite: true, canFinalize: true };
  assert.equal(decideJournalAcl(actor("cook"), "finalize", { migrated: true, row }), true);
});

test("повар без права «закрывать», наблюдатель и контроль-группа не утверждают", () => {
  const row = { templateCode: "ccp_monitoring", canRead: true, canWrite: true, canFinalize: false };
  assert.equal(decideJournalAcl(actor("cook"), "finalize", { migrated: true, row }), false);
  assert.equal(decideJournalAcl(actor("operator"), "finalize", { migrated: true, row }), false);
  assert.equal(decideJournalAcl(actor("manager", "observer"), "finalize", null), false);
  assert.equal(decideJournalAcl(actor("manager", "control_group"), "finalize", null), false);
});

test("кнопка и API утверждения решают по праву журнала, а не по строке роли", () => {
  const button = read("src/components/journals/entry-approval.tsx");
  assert.doesNotMatch(button, /"owner"|"technologist"|"manager"|"head_chef"/);
  const page = read("src/app/(dashboard)/journals/[code]/[entryId]/page.tsx");
  assert.match(page, /canFinalizeJournal\(aclActorFromSession\(session\), entry\.template\.code\)/);
  assert.match(page, /canApprove=\{canApprove\}/);
  const api = read("src/app/api/journals/[id]/status/route.ts");
  assert.match(api, /canFinalizeJournal\(aclActorFromSession\(session\), entry\.template\.code\)/);
  assert.doesNotMatch(api, /isManagementRole/);
});

// ------------------------------------------------------- подписи полей

const ccpCopy = (labels: Record<string, string>) =>
  Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, { label }]));
const ruCcp = ccpCopy({ actualValue: "Фактическое значение", withinLimit: "В пределах нормы" });
const enCcp = ccpCopy({ actualValue: "Actual value", withinLimit: "Within limit" });

test("поля «Мониторинга ККТ» подписаны по-человечески, а не ключами", () => {
  for (const key of ["controlParameter", "actualValue", "withinLimit"]) {
    const label = resolveEntryFieldLabel(key, { templateFields: CCP_MONITORING_FIELDS, dictionary: {} });
    assert.notEqual(label, key);
  }
  assert.equal(
    resolveEntryFieldLabel("actualValue", { templateFields: CCP_MONITORING_FIELDS, dictionary: {} }),
    "Фактическое значение"
  );
});

test("подпись из схемы переводится, только если не переименована организацией", () => {
  const input = { templateFields: CCP_MONITORING_FIELDS, localized: enCcp, canonical: ruCcp, dictionary: {} };
  assert.equal(resolveEntryFieldLabel("actualValue", input), "Actual value");
  const renamed = [{ key: "actualValue", label: "Замер, °C" }];
  assert.equal(resolveEntryFieldLabel("actualValue", { ...input, templateFields: renamed }), "Замер, °C");
});

test("без схемы — каталог, затем словарь карточки, затем разобранный ключ", () => {
  assert.equal(resolveEntryFieldLabel("withinLimit", { templateFields: null, localized: enCcp, dictionary: {} }), "Within limit");
  assert.equal(resolveEntryFieldLabel("temperature", { templateFields: [], dictionary: { temperature: "Температура" } }), "Температура");
  assert.equal(resolveEntryFieldLabel("someNewField", { templateFields: undefined, dictionary: {} }), "Some new field");
});
