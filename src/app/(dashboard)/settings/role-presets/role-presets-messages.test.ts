/* eslint-disable react/no-children-prop -- React 19 provider typings require children in props. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { loadMessages } from "@/i18n/messages";
import { ObserverSectionsChecklist } from "@/components/staff/observer-sections-field";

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

test("the observer checklist uses the design-system Checkbox and the card sits on the surface token (2026-12-17)", async () => {
  const messages = await loadMessages("ru");
  const html = renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: "ru",
      messages,
      timeZone: "Europe/Moscow",
      children: createElement(ObserverSectionsChecklist, {
        options: ["journals", "staff"],
        value: ["journals"],
        onChange: () => {},
        testId: "observer-pick",
      }),
    }),
  );
  assert.match(html, /data-slot="checkbox"[^>]*data-testid="observer-pick-journals"|data-testid="observer-pick-journals"[^>]*data-slot="checkbox"/);
  assert.match(html, /role="checkbox"/);
  // Radix кладёт рядом скрытый input для форм; видимого «сырого» input нет.
  assert.doesNotMatch(html, /<input type="checkbox"(?![^>]*aria-hidden="true")/);
  assert.doesNotMatch(html, /accent-\[#5566f6\]/);
  const card = readFileSync(path.join(process.cwd(), "src/components/settings/observer-sections-card.tsx"), "utf8");
  assert.match(card, /bg-\[var\(--app-surface\)\]/);
  assert.doesNotMatch(card, /\bbg-white\b/);
});
