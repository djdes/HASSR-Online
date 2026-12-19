import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Этап 3, AC17: в настройках не показываем кнопки, которые сервер отклонит.
const read = (path: string) => readFileSync(path, "utf8");

test("organization page shows «Удалить организацию» only to a direct administrator who is not ROOT", () => {
  const page = read("src/app/(dashboard)/settings/organization/page.tsx");
  assert.match(page, /canAdministerOrganizationDirectly\(session\.user\) && !session\.user\.isRoot \? \(\s*<DeleteOrganizationCard/);
  assert.equal(page.match(/<DeleteOrganizationCard/g)?.length, 1);
});

test("orders page shows invoice and closing-documents PDF links only to a direct administrator", () => {
  const page = read("src/app/(dashboard)/settings/orders/page.tsx");
  assert.match(page, /const canDocs = canAdministerOrganizationDirectly\(session\.user\);/);
  assert.match(page, new RegExp(String.raw`\{canDocs && row\.orderId && row\.hasInvoice[^}]*/api/payments/invoice/`));
  assert.match(page, new RegExp(String.raw`\{canDocs && row\.orderId && \(row\.status === "paid"[^}]*/api/closing-documents/`));
});

test("journals-by-position: read-only viewers get no apply button and a read-only matrix; only an administrator may change the company type", () => {
  const page = read("src/app/(dashboard)/settings/journals-by-position/page.tsx");
  assert.match(page, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(page, /\{readOnly \? null : \(\s*<OnboardingApplyButton/);
  assert.match(page, /canChangeType=\{canAdministerOrganization\(session\.user\)\}/);
  assert.match(page, /<JournalsByPositionMatrix\s+readOnly=\{readOnly\}/);
});

test("journal-access page passes readOnly = !canManageWorkspace to the matrix", () => {
  const page = read("src/app/(dashboard)/settings/journal-access/page.tsx");
  assert.match(page, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(page, /<JournalAccessMatrix\s+readOnly=\{readOnly\}/);
});

test("both matrices hide presets and the save bar and disable toggles when readOnly", () => {
  for (const path of ["src/components/settings/journals-by-position-matrix.tsx", "src/components/settings/journal-access-matrix.tsx"]) {
    const source = read(path);
    assert.match(source, /readOnly = false \}: Props\)/, path);
    assert.match(source, /\{\/\* Presets \*\/\}\s*\{readOnly \? null : \(/, path);
    assert.match(source, /\{\/\* Save bar \*\/\}\s*\{readOnly \? null : \(/, path);
    assert.match(source, /onClick=\{\(\) => setRowAll\([^)]*\)\}\s*disabled=\{readOnly/, path);
    assert.match(source, /onClick=\{\(\) => toggleCell\([^)]*\)\}\s*disabled=\{readOnly/, path);
  }
  assert.match(read("src/components/settings/journals-by-position-matrix.tsx"), /onCheckedChange=\{\(next\) => setRowAuto\(p\.id, next === true\)\}\s*disabled=\{readOnly\}/);
});
