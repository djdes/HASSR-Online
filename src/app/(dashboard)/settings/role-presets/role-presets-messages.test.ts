import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const PAGE = path.join(process.cwd(), "src/app/(dashboard)/settings/role-presets/page.tsx");
const CHECKLIST = path.join(process.cwd(), "src/components/staff/observer-sections-field.tsx");

test("the «Роли» page hands the observer checklist its staffManagement messages", () => {
  // The checklist reads staffManagement.access.observerSections.*; without the
  // namespace on the page the caption showed the raw key
  // «staffManagement.access.observerSections.atLeastOne».
  assert.match(readFileSync(CHECKLIST, "utf8"), /useTranslations\("staffManagement\.access\.observerSections"\)/);
  const page = readFileSync(PAGE, "utf8");
  const boundary = page.match(
    /<DomainMessagesBoundary namespaces=\{\[([^\]]*)\]\}>\s*<ObserverSectionsCard[\s\S]*?<\/DomainMessagesBoundary>/,
  );
  assert.ok(boundary, "ObserverSectionsCard must sit inside a DomainMessagesBoundary");
  assert.match(boundary[1], /"staffManagement"/);
});
