import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

/**
 * «Доступ к QR» при добавлении сотрудника (2026-12-15): по умолчанию
 * включён, выключенный из окна «Добавить сотрудника» сохраняется.
 */

const require = createRequire(import.meta.url);
function load(path: string, mocks: Record<string, unknown>): Record<string, (...args: unknown[]) => Promise<unknown>> {
  const output = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const fixture = { exports: {} };
  vm.runInNewContext(output, { module: fixture, exports: fixture.exports, require: (id: string) => mocks[id] ?? require(id) });
  return fixture.exports;
}

/** createStaffMember на фейковой базе: возвращает поля созданного человека. */
async function createdUserData(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const created: Array<Record<string, unknown>> = [];
  const tx = {
    user: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: "new-user", name: data.name, jobPositionId: data.jobPositionId, isActive: true };
      },
    },
    userJournalAccess: { createMany: async () => ({ count: 0 }) },
  };
  const staffCreate = load("src/lib/staff-create.ts", {
    "@/lib/db": {
      db: {
        jobPosition: { findFirst: async () => ({ id: "pos", categoryKey: "staff", name: "Повар" }) },
        jobPositionJournalAccess: { findMany: async () => [] },
        building: { findMany: async () => [] },
        $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      },
    },
    "@/lib/billing.server": { checkSeatsForActivation: async () => ({ ok: true }) },
    "@/lib/building-targets": { sanitizeBuildingIds: async () => [] },
    "@/lib/plan-limits.server": { ensurePlanForHeadcount: async () => ({ upgraded: false }) },
    "@/lib/disabled-journals": { getDisabledJournalCodes: async () => new Set<string>() },
    "@/lib/notifications": { notifyManagement: async () => undefined },
    "@/lib/tasksflow-autolink": { tryAutolinkTasksflowByPhone: async () => undefined },
  });
  const result = (await staffCreate.createStaffMember("org", { jobPositionId: "pos", fullName: "Новый Сотрудник", ...input })) as {
    ok: boolean;
  };
  assert.equal(result.ok, true);
  assert.equal(created.length, 1);
  return created[0];
}

test("новый сотрудник: «Доступ к QR» включён, если окно его не выключало", async () => {
  assert.equal((await createdUserData({})).qrAccess, true);
  assert.equal((await createdUserData({ qrAccess: true })).qrAccess, true);
});

test("новый сотрудник: выключенный в окне «Доступ к QR» сохраняется выключенным", async () => {
  assert.equal((await createdUserData({ qrAccess: false })).qrAccess, false);
});

test("POST /api/staff передаёт «Доступ к QR» из окна в создание сотрудника", async () => {
  for (const qrAccess of [false, true, undefined]) {
    const received: Array<Record<string, unknown>> = [];
    const route = load("src/app/api/staff/route.ts", {
      "@/lib/auth-helpers": {
        requireAuth: async () => ({ user: { id: "manager", role: "manager", isRoot: false } }),
        getActiveOrgId: () => "org",
      },
      "@/lib/staff-create": {
        createStaffMember: async (_orgId: string, input: Record<string, unknown>) => {
          received.push(input);
          return { ok: true, user: { id: "new-user" }, positionName: "Повар", planUpgraded: false };
        },
      },
    });
    const response = (await route.POST(
      new Request("https://example.test/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobPositionId: "pos", fullName: "Новый Сотрудник", qrAccess }),
      })
    )) as Response;
    assert.equal(response.status, 200, String(qrAccess));
    assert.equal(received.length, 1);
    assert.equal(received[0].qrAccess, qrAccess, String(qrAccess));
  }
});
