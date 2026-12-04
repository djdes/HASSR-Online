import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { normalizeCleaningDocumentConfig, parseScopeSteps, scopeStepLabels } from "./cleaning-document";
import type { JournalAdapter } from "./tasksflow-adapters/types";
import { presentTaskFillSchema } from "./task-fill-schema-presentation";
import { loadMessages } from "@/i18n/messages";
import { renderForm } from "./journal-fill-html";
import { renderJournalDocumentPdf } from "./document-pdf";
import { buildJournalSampleInput } from "./journal-sample-fixtures";
import { standardFontsDir, workerFileUrl } from "./journal-preview/render";

const currentScope = [" Вынести мусор ", { label: " Протереть столы ", requirePhoto: true }, { label: "Вымыть пол", requirePhoto: false }, null, { label: " " }];
const labels = ["Вынести мусор", "Протереть столы", "Вымыть пол"];

test("room scopes keep mixed step formats, order and explicit photo overrides through editor serialization", () => {
  const steps = parseScopeSteps(currentScope);
  assert.deepEqual(scopeStepLabels(steps), labels);
  assert.deepEqual(parseScopeSteps(JSON.parse(JSON.stringify(steps))), [
    { label: labels[0] }, { label: labels[1], requirePhoto: true }, { label: labels[2], requirePhoto: false },
  ]);
  const config = normalizeCleaningDocumentConfig({ rooms: [{ id: "office", name: "Офис", currentScope, generalScope: [{ label: "Окна" }] }] });
  assert.deepEqual(config.rooms[0].currentScope, labels);
  assert.deepEqual(config.referenceTable[0].generalScope, ["Окна"]);
});

test("room cleaning QR and localized task schemas contain every step for current and general cleaning", async () => {
  const queries: unknown[] = [];
  let room: { name: string; detergent: string; currentScope: unknown; generalScope: unknown; requirePhoto: boolean } | null = {
    name: "Офис", detergent: "Средство", currentScope, generalScope: [{ label: "Окна", requirePhoto: true }], requirePhoto: true,
  };
  const filename = path.resolve("src/lib/tasksflow-adapters/cleaning.ts");
  const require = createRequire(filename);
  const fixture = { exports: {} };
  const code = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  // Moscow is already on the general-cleaning day while UTC is still on the previous day.
  class ClockDate extends Date {
    constructor(value?: string | number) { super(value ?? "2026-12-03T22:30:00Z"); }
  }
  vm.runInNewContext(code, { module: fixture, exports: fixture.exports, console, Date: ClockDate, require: (id: string) => {
    if (id === "@/lib/db") return { db: {
      journalDocument: { findUnique: async () => ({ organizationId: "org", organization: { timezone: "Europe/Moscow" }, template: { code: "cleaning" }, config: { cleaningMode: "rooms", selectedRoomIds: ["office"], matrix: { office: { "2026-12-03": "T", "2026-12-04": "G" } } } }) },
      room: { findFirst: async (query: unknown) => { queries.push(query); return room; } },
    } };
    return require(id);
  } });
  const cleaningAdapter = (fixture.exports as { cleaningAdapter: JournalAdapter }).cleaningAdapter;
  for (const [date, expected] of [["2026-12-03", labels], ["2026-12-04", ["Окна"]]] as const) {
    const form = await cleaningAdapter.getTaskForm!({ documentId: "doc", rowKey: `cell-override::office::${date}` });
    assert.ok(form);
    assert.deepEqual(Array.from(form.pipeline ?? [], (step) => step.title), expected);
    for (const locale of ["ru", "en", "uz"] as const) {
      const presented = presentTaskFillSchema(form, "cleaning", locale, await loadMessages(locale));
      assert.deepEqual(presented.fields.map((field) => field.label), expected.map((label, i) => `${i + 1}. ${label}`));
      const html = renderForm({ action: "/x", token: "token", who: "", correctionPresets: [], openedAt: 1, suggestions: {}, hints: {}, values: {}, form: presented });
      for (const label of expected) assert.ok(html.includes(label));
      assert.equal((html.match(/class="check/g) ?? []).length, expected.length);
    }
    if (date === "2026-12-03") assert.deepEqual(Array.from(form.pipeline ?? [], (step) => step.photoMode), ["required", "required", undefined]);
  }
  const localDay = await cleaningAdapter.getTaskForm!({ documentId: "doc", rowKey: "room::office::cleaner::worker" });
  assert.deepEqual(Array.from(localDay?.pipeline ?? [], (step) => step.title), ["Окна"]);
  const offlineDay = await cleaningAdapter.getTaskForm!({ documentId: "doc", rowKey: "room::office::cleaner::worker", todayKey: "2026-12-03" });
  assert.deepEqual(Array.from(offlineDay?.pipeline ?? [], (step) => step.title), labels);
  // The client's office has no general scope: the existing current-scope fallback must remain complete.
  room!.generalScope = [];
  const fallback = await cleaningAdapter.getTaskForm!({ documentId: "doc", rowKey: "cell-override::office::2026-12-04" });
  assert.deepEqual(Array.from(fallback?.pipeline ?? [], (step) => step.title), labels);
  room = null;
  const missing = await cleaningAdapter.getTaskForm!({ documentId: "doc", rowKey: "cell-override::office::2026-12-04" });
  assert.equal(missing?.fields.length, 1);
  assert.ok(queries.every((query) => JSON.stringify(query).includes('"where":{"id":"office","building":{"organizationId":"org"}}')));
});

test("cleaning PDF includes every structured room step rather than an empty reference table", async () => {
  const sample = buildJournalSampleInput("cleaning");
  const rendered = renderJournalDocumentPdf({ ...sample,
    document: { ...sample.document, config: { cleaningMode: "rooms", selectedRoomIds: ["office"] } as typeof sample.document.config },
    rooms: [{ id: "office", name: "Офис", currentScope, generalScope: [{ label: "Окна" }] }],
  });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc ||= workerFileUrl();
  const task = pdfjs.getDocument({ data: new Uint8Array(rendered.buffer), standardFontDataUrl: standardFontsDir(), useSystemFonts: true });
  try {
    const pdf = await task.promise;
    let text = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      text += content.items.map((item) => "str" in item ? item.str : "").join(" ");
    }
    for (const label of [...labels, "Окна"]) assert.ok(text.includes(label), `PDF missing ${label}`);
    assert.ok(!text.includes("[object Object]"));
  } finally { await task.destroy(); }
});
