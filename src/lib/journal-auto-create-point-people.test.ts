import assert from "node:assert/strict";
import test from "node:test";

import type { PrismaClient } from "@prisma/client";
import { aliveAtPoint, resolveDesiredResponsibles } from "./journal-auto-create";

/**
 * Новый документ точки наследует ответственных только из людей этой точки
 * (2026-11-01): старый общий документ или политика «всей организации» не
 * должны приводить в документ точки Б человека точки А.
 */
function fakeDb(
  users: Array<{ id: string; buildingIds: string[]; permissionPreset?: string | null }>,
  buildings: string[],
  lastDocument: { responsibleUserId: string | null; verifierUserId: string | null } | null = null
) {
  return {
    user: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => users.filter((user) => where.id.in.includes(user.id)) },
    building: { findMany: async () => buildings.map((id) => ({ id })) },
    journalDocument: { findFirst: async () => lastDocument },
  } as unknown as PrismaClient;
}

const people = [
  { id: "anna-a", buildingIds: ["a"] },
  { id: "boris-b", buildingIds: ["b"] },
  { id: "vera-all", buildingIds: [] },
  { id: "gone", buildingIds: ["deleted-point"] },
];

test("документ точки Б — только люди точки Б и все точки", async () => {
  const ids = await aliveAtPoint(fakeDb(people, ["a", "b"]), { organizationId: "o", buildingId: "b" }, people.map((p) => p.id));
  assert.deepEqual([...ids].sort(), ["boris-b", "gone", "vera-all"]);
});

test("без точки — все живые сотрудники", async () => {
  const ids = await aliveAtPoint(fakeDb(people, ["a", "b"]), { organizationId: "o", buildingId: null }, people.map((p) => p.id));
  assert.deepEqual([...ids].sort(), ["anna-a", "boris-b", "gone", "vera-all"]);
});

test("наблюдатель и контроль-группа ответственными автоматики не становятся (2026-12-18)", async () => {
  const withReadOnly = [
    ...people,
    { id: "obs", buildingIds: [], permissionPreset: "observer" },
    { id: "ctl", buildingIds: ["b"], permissionPreset: "control_group" },
    { id: "cash", buildingIds: ["b"], permissionPreset: "cashier" },
  ];
  const ids = await aliveAtPoint(fakeDb(withReadOnly, ["a", "b"]), { organizationId: "o", buildingId: "b" }, withReadOnly.map((p) => p.id));
  assert.deepEqual([...ids].sort(), ["boris-b", "cash", "gone", "vera-all"]);
});

test("контроль-группа остаётся «Проверяющим» автоматики, наблюдатель — нет (2026-12-18)", async () => {
  const team = [
    { id: "boris", buildingIds: [], permissionPreset: null },
    { id: "ctl", buildingIds: [], permissionPreset: "control_group" },
    { id: "obs", buildingIds: [], permissionPreset: "observer" },
  ];
  const args = { organizationId: "o", templateId: "t", buildingId: null };
  // Выбор вручную в окне автоматики.
  const custom = await resolveDesiredResponsibles(fakeDb(team, []), {
    ...args,
    policy: { mode: "custom", responsibleUserId: "boris", verifierUserId: "ctl" },
  });
  assert.deepEqual(custom, { responsibleUserId: "boris", verifierUserId: "ctl" });
  // Ответственным контроль-группа не становится, наблюдатель — ни кем.
  const refused = await resolveDesiredResponsibles(fakeDb(team, []), {
    ...args,
    policy: { mode: "custom", responsibleUserId: "ctl", verifierUserId: "obs" },
  });
  assert.deepEqual(refused, { responsibleUserId: null, verifierUserId: null });
  // Наследование из прошлого документа — по тем же правилам.
  const inherited = await resolveDesiredResponsibles(
    fakeDb(team, [], { responsibleUserId: "obs", verifierUserId: "ctl" }),
    { ...args, policy: { mode: "inherit" } }
  );
  assert.deepEqual(inherited, { responsibleUserId: null, verifierUserId: "ctl" });
});
