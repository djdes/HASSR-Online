import assert from "node:assert/strict";
import test from "node:test";

import { loadTelegramStartHome } from "@/lib/bot/start-home";

test("loadTelegramStartHome returns unlinked for chats without a linked user", async () => {
  const home = await loadTelegramStartHome(
    {
      chatId: "777",
      miniAppBaseUrl: "https://wesetup.ru/mini",
    },
    {
      findLinkedUserByChatId: async () => null,
    }
  );

  assert.deepEqual(home, { kind: "unlinked" });
});

test("loadTelegramStartHome gives staff the next open obligation url and reuses one request timestamp", async () => {
  const syncCalls: Date[] = [];
  const listCalls: Date[] = [];

  const home = await loadTelegramStartHome(
    {
      chatId: "777",
      miniAppBaseUrl: "https://wesetup.ru/mini",
    },
    {
      findLinkedUserByChatId: async () => ({
        id: "user_1",
        name: "Ivan",
        role: "cook",
        isRoot: false,
        organizationId: "org_1",
      }),
      syncDailyJournalObligationsForUser: async (args) => {
        if (!args.now) {
          throw new Error("expected request-scoped now for staff sync");
        }
        syncCalls.push(args.now);
        return [];
      },
      listOpenJournalObligationsForUser: async (_userId, now) => {
        if (!now) {
          throw new Error("expected request-scoped now for staff reads");
        }
        listCalls.push(now);
        return [
          {
            id: "obl_1",
            journalCode: "incoming_control",
            targetPath: "/mini/journals/incoming_control/new",
            template: { name: "Incoming control", description: null },
          },
        ];
      },
      syncDailyJournalObligationsForOrganization: async () => undefined,
      getManagerObligationSummary: async () => ({
        total: 0,
        pending: 0,
        done: 0,
        employeesWithPending: 0,
      }),
      getManagerScope: async () => null,
      getManagerPointScope: async () => null,
    }
  );

  assert.equal(home.kind, "staff");
  if (home.kind !== "staff") {
    throw new Error("expected staff home");
  }

  assert.equal(syncCalls.length, 1);
  assert.equal(listCalls.length, 1);
  assert.equal(syncCalls[0], listCalls[0]);
  assert.equal(home.nextAction?.label, "Incoming control");
  assert.equal(home.nextAction?.journalCode, "incoming_control");
  assert.equal(home.buttonUrl, "https://wesetup.ru/mini/o/obl_1");
});

test("loadTelegramStartHome gives managers a summary and reuses one request timestamp", async () => {
  const syncCalls: Date[] = [];
  const summaryCalls: Date[] = [];

  const home = await loadTelegramStartHome(
    {
      chatId: "888",
      miniAppBaseUrl: "https://wesetup.ru/mini",
    },
    {
      findLinkedUserByChatId: async () => ({
        id: "user_2",
        name: "Olga",
        role: "manager",
        isRoot: false,
        organizationId: "org_1",
      }),
      syncDailyJournalObligationsForUser: async () => [],
      listOpenJournalObligationsForUser: async () => [],
      syncDailyJournalObligationsForOrganization: async (_organizationId, now) => {
        if (!now) {
          throw new Error("expected request-scoped now for manager sync");
        }
        syncCalls.push(now);
      },
      getManagerObligationSummary: async (_organizationId, now) => {
        if (!now) {
          throw new Error("expected request-scoped now for manager summary");
        }
        summaryCalls.push(now);
        return {
          total: 10,
          pending: 4,
          done: 6,
          employeesWithPending: 2,
        };
      },
      getManagerScope: async () => null,
      getManagerPointScope: async () => null,
    }
  );

  assert.equal(home.kind, "manager");
  if (home.kind !== "manager") {
    throw new Error("expected manager home");
  }

  assert.equal(syncCalls.length, 1);
  assert.equal(summaryCalls.length, 1);
  assert.equal(syncCalls[0], summaryCalls[0]);
  assert.deepEqual(home.summary, {
    total: 10,
    pending: 4,
    done: 6,
    employeesWithPending: 2,
  });
  assert.equal(home.buttonUrl, "https://wesetup.ru/mini");
});

test("loadTelegramStartHome filters obligations by manager scope assignableJournalCodes", async () => {
  const home = await loadTelegramStartHome(
    {
      chatId: "777",
      miniAppBaseUrl: "https://wesetup.ru/mini",
    },
    {
      findLinkedUserByChatId: async () => ({
        id: "user_1",
        name: "Ivan",
        role: "cook",
        isRoot: false,
        organizationId: "org_1",
      }),
      syncDailyJournalObligationsForUser: async () => [],
      listOpenJournalObligationsForUser: async () => [
        {
          id: "obl_1",
          journalCode: "incoming_control",
          targetPath: "/mini/journals/incoming_control/new",
          template: { name: "Incoming control", description: null },
        },
        {
          id: "obl_2",
          journalCode: "hygiene",
          targetPath: "/mini/journals/hygiene/new",
          template: { name: "Hygiene", description: null },
        },
      ],
      syncDailyJournalObligationsForOrganization: async () => undefined,
      getManagerObligationSummary: async () => ({
        total: 0,
        pending: 0,
        done: 0,
        employeesWithPending: 0,
      }),
      getManagerScope: async () => ({
        id: "scope_1",
        managerId: "user_1",
        viewMode: "all" as const,
        viewJobPositionIds: [],
        viewUserIds: [],
        assignableJournalCodes: ["hygiene"],
      }),
    }
  );

  assert.equal(home.kind, "staff");
  if (home.kind !== "staff") throw new Error("expected staff home");
  assert.equal(home.nextAction?.journalCode, "hygiene");
  assert.equal(home.buttonUrl, "https://wesetup.ru/mini/o/obl_2");
});

test("loadTelegramStartHome gives readonly mode to an observer (by «Роль», not «Права доступа»)", async () => {
  const home = await loadTelegramStartHome(
    {
      chatId: "999",
      miniAppBaseUrl: "https://wesetup.ru/mini",
    },
    {
      findLinkedUserByChatId: async () => ({
        id: "user_3",
        name: "Auditor",
        role: "owner",
        isRoot: false,
        organizationId: "org_1",
        permissionPreset: "observer",
      }),
      syncDailyJournalObligationsForUser: async () => [],
      listOpenJournalObligationsForUser: async () => [],
      syncDailyJournalObligationsForOrganization: async () => undefined,
      getManagerObligationSummary: async () => ({
        total: 0,
        pending: 0,
        done: 0,
        employeesWithPending: 0,
      }),
      getManagerScope: async () => null,
      getManagerPointScope: async () => null,
    }
  );

  assert.equal(home.kind, "readonly");
  if (home.kind !== "readonly") {
    throw new Error("expected readonly home");
  }
  assert.equal(home.buttonUrl, "https://wesetup.ru/mini");
});

test("loadTelegramStartHome: руководитель точки получает сводку только по своим точкам", async () => {
  const scoped: unknown[] = [];
  const home = await loadTelegramStartHome(
    { chatId: "889", miniAppBaseUrl: "https://wesetup.ru/mini" },
    {
      findLinkedUserByChatId: async () => ({
        id: "user_point",
        name: "Ирина",
        role: "manager",
        isRoot: false,
        organizationId: "org_1",
      }),
      syncDailyJournalObligationsForOrganization: async () => undefined,
      getManagerObligationSummary: async () => {
        throw new Error("org-wide summary must not be used for a point manager");
      },
      getManagerPointScope: async () => ({ points: ["A"], orgBuildingIds: ["A", "B"] }),
      scopedManagerObligationSummary: async (_org, _now, scope) => {
        scoped.push(scope);
        return { total: 3, pending: 1, done: 2, employeesWithPending: 1 };
      },
      getManagerScope: async () => null,
    }
  );
  assert.equal(home.kind, "manager");
  assert.deepEqual(scoped, [{ points: ["A"], orgBuildingIds: ["A", "B"] }]);
  if (home.kind === "manager") assert.equal(home.summary.total, 3);
});

const noopDeps = {
  syncDailyJournalObligationsForUser: async () => [],
  listOpenJournalObligationsForUser: async () => [],
  syncDailyJournalObligationsForOrganization: async () => undefined,
  getManagerObligationSummary: async () => ({ total: 0, pending: 0, done: 0, employeesWithPending: 0 }),
  getManagerScope: async () => null,
  getManagerPointScope: async () => null,
};

async function homeFor(user: { role: string; isRoot?: boolean; permissionPreset?: string | null; organization?: { locale?: string | null; presetCapabilitiesJson?: unknown } }) {
  return loadTelegramStartHome(
    { chatId: "1", miniAppBaseUrl: "https://wesetup.ru/mini" },
    {
      ...noopDeps,
      findLinkedUserByChatId: async () => ({
        id: "user_x",
        name: "X",
        isRoot: false,
        organizationId: "org_9",
        ...user,
      }),
    }
  );
}

test("loadTelegramStartHome: контроль-группа со старой ролью руководителя — только просмотр (2026-12-18)", async () => {
  const home = await homeFor({ role: "manager", permissionPreset: "control_group" });
  assert.equal(home.kind, "readonly");
  assert.equal((await homeFor({ role: "cook", permissionPreset: "control_group" })).kind, "readonly");
});

test("loadTelegramStartHome: ROOT — экран руководителя; повар — задачи без «Прав доступа»", async () => {
  assert.equal((await homeFor({ role: "cook", isRoot: true })).kind, "manager");
  const cook = await homeFor({ role: "cook" });
  assert.equal(cook.kind, "staff");
  // Устаревший пресет «Администратор» при роли повара в базе — не руководство.
  assert.equal((await homeFor({ role: "cook", permissionPreset: "admin" })).kind, "staff");
});

test("loadTelegramStartHome: руководитель, суженный «Ролью» до «Сотрудника», видит экран сотрудника", async () => {
  assert.equal((await homeFor({ role: "manager", permissionPreset: "cook" })).kind, "staff");
  assert.equal(
    (await homeFor({ role: "manager", permissionPreset: "cook", organization: { presetCapabilitiesJson: { cook: ["staff.view"] } } })).kind,
    "manager"
  );
});

test("loadTelegramStartHome: actor несёт организацию человека (подпись консультанта в /start)", async () => {
  const home = await homeFor({ role: "cook" });
  assert.equal(home.kind === "unlinked" ? null : home.actor.organizationId, "org_9");
});

test("start-home не читает «Права доступа»", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("src/lib/bot/start-home.ts", "utf8");
  assert.doesNotMatch(src, /@\/lib\/permissions(-server)?"/);
  assert.match(src, /botRightsFor\(user\)/);
});
