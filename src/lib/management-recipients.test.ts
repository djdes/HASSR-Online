import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  pickManagementRecipients,
  type MemberRecipientCandidate,
  type RecipientCandidate,
  type RecipientChannels,
} from "@/lib/management-recipients";
import { receivesPlaceEvent, scopeBuildingIds, splitsOfficeAndPoints } from "@/lib/building-scope";
import { getDbRoleValuesWithLegacy, MANAGEMENT_ROLES } from "@/lib/user-roles";

/**
 * AC18: кому идут тревоги организации. Домашнее руководство по роли —
 * активное, не в архиве, не только смотрящее, с каналом; руководители
 * сети — по правилу членства (`decideOrgMembership`); все — через фильтр
 * «по месту»; дубли — домашний важнее.
 */

const ORG = "org-1";
const HOME_ROLES = getDbRoleValuesWithLegacy(MANAGEMENT_ROLES);
const ALL: RecipientChannels = { push: true, max: true };

function person(overrides: Partial<RecipientCandidate> = {}): RecipientCandidate {
  return {
    id: "u-1",
    name: "Иван",
    organizationId: ORG,
    role: "manager",
    permissionPreset: null,
    isRoot: false,
    isActive: true,
    archivedAt: null,
    telegramChatId: "100",
    maxChatId: null,
    hasPushDevice: false,
    notificationPrefs: null,
    buildingIds: [],
    managedBuildingIds: [],
    ...overrides,
  };
}

function member(overrides: Partial<RecipientCandidate>, organizationKind: string | null = "regular"): MemberRecipientCandidate {
  return { user: person({ organizationId: "home-org", ...overrides }), organizationKind };
}

const passThrough = { filterByPlace: async <T,>(_org: string, users: T[]) => users };

async function pick(
  input: Partial<Parameters<typeof pickManagementRecipients>[0]> & { home?: RecipientCandidate[]; members?: MemberRecipientCandidate[] },
  deps = passThrough,
) {
  return pickManagementRecipients(
    {
      organizationId: ORG,
      home: [],
      members: [],
      homeRoles: HOME_ROLES,
      channels: ALL,
      ...input,
    },
    deps,
  );
}

const ids = (list: Array<{ id: string }>) => list.map((r) => r.id);

describe("pickManagementRecipients — домашние", () => {
  it("руководитель с Telegram получает тревогу", async () => {
    const out = await pick({ home: [person()] });
    assert.deepEqual(ids(out), ["u-1"]);
    assert.equal(out[0].via, "home");
  });

  it("архивный, неактивный — нет", async () => {
    const out = await pick({
      home: [person({ id: "a", archivedAt: new Date("2026-12-01") }), person({ id: "b", isActive: false })],
    });
    assert.deepEqual(ids(out), []);
  });

  it("наблюдатель и контроль-группа с ролью руководства — нет", async () => {
    const out = await pick({
      home: [person({ id: "obs", permissionPreset: "observer" }), person({ id: "cg", permissionPreset: "control_group" })],
    });
    assert.deepEqual(ids(out), []);
  });

  it("повар — нет, и галка «Разрешение менять настройки» не в счёт", async () => {
    const cook = Object.assign(person({ id: "cook", role: "cook" }), { canManageSettings: true });
    assert.deepEqual(ids(await pick({ home: [cook] })), []);
  });

  it("без канала — нет; только MAX — да, пока MAX включён", async () => {
    const none = person({ id: "none", telegramChatId: null });
    const maxOnly = person({ id: "max", telegramChatId: null, maxChatId: "m-1" });
    assert.deepEqual(ids(await pick({ home: [none, maxOnly] })), ["max"]);
    assert.deepEqual(ids(await pick({ home: [none, maxOnly], channels: { push: true, max: false } })), []);
  });

  it("только приложение — да, пока push настроен; каналы выключенного не отдаются", async () => {
    const app = person({ id: "app", telegramChatId: null, hasPushDevice: true, maxChatId: "m-2" });
    const on = await pick({ home: [app], channels: { push: true, max: false } });
    assert.deepEqual(ids(on), ["app"]);
    assert.equal(on[0].maxChatId, null);
    assert.deepEqual(ids(await pick({ home: [app], channels: { push: false, max: false } })), []);
  });

  it("выключенный тип уведомления — нет", async () => {
    const off = person({ notificationPrefs: { compliance: false } });
    assert.deepEqual(ids(await pick({ home: [off], type: "compliance" })), []);
    assert.deepEqual(ids(await pick({ home: [off], type: "temperature" })), ["u-1"]);
  });
});

describe("pickManagementRecipients — руководители сети (правило членства)", () => {
  it("дома руководитель — получает, с пометкой member и без точек", async () => {
    const seen: Array<{ buildingIds: string[]; managedBuildingIds?: string[] }> = [];
    const out = await pick(
      { members: [member({ id: "net", buildingIds: ["home-b1"], managedBuildingIds: ["home-b1"] })] },
      {
        filterByPlace: async <T,>(_org: string, users: T[]) => {
          seen.push(...(users as Array<{ buildingIds: string[]; managedBuildingIds?: string[] }>));
          return users;
        },
      },
    );
    assert.deepEqual(ids(out), ["net"]);
    assert.equal(out[0].via, "member");
    assert.deepEqual(seen[0].buildingIds, []);
    assert.deepEqual(seen[0].managedBuildingIds, []);
  });

  it("дома понижен до повара — не получает (demoted)", async () => {
    assert.deepEqual(ids(await pick({ members: [member({ id: "demoted", role: "cook" })] })), []);
  });

  it("мастер-кабинет справочников — получает и повар дома", async () => {
    assert.deepEqual(ids(await pick({ members: [member({ id: "dir", role: "cook" }, "directory")] })), ["dir"]);
  });

  it("участник-наблюдатель, архивный — не получает", async () => {
    const out = await pick({
      members: [
        member({ id: "obs", permissionPreset: "observer" }),
        member({ id: "arch", archivedAt: new Date("2026-12-01") }),
      ],
    });
    assert.deepEqual(ids(out), []);
  });

  it("и дома, и по строке членства — один раз, как домашний", async () => {
    const out = await pick({
      home: [person({ id: "both" })],
      members: [member({ id: "both" })],
    });
    assert.deepEqual(out.map((r) => [r.id, r.via]), [["both", "home"]]);
  });

  it("строка членства в своей же организации у повара — не делает его получателем", async () => {
    assert.deepEqual(ids(await pick({ members: [member({ id: "self", role: "cook", organizationId: ORG })] })), []);
  });
});

describe("pickManagementRecipients — фильтр «по месту» для всех", () => {
  // Фейк правила места: «только точка» оставляет людей с этой точкой,
  // общее событие — людям без точек (на всю компанию).
  const placeRule = {
    filterByPlace: async <T extends { buildingIds: string[] }>(
      _org: string,
      users: T[],
      buildingId?: string | null,
      onlyPlace?: boolean,
    ) =>
      users.filter((u) =>
        onlyPlace ? Boolean(buildingId) && u.buildingIds.includes(buildingId as string) : !buildingId || u.buildingIds.length === 0 || u.buildingIds.includes(buildingId),
      ),
  };

  it("сводка точки (onlyPlace) — участнику сети нет, руководителю точки да", async () => {
    const out = await pick(
      {
        home: [person({ id: "point", buildingIds: ["b-1"] })],
        members: [member({ id: "net" })],
        buildingId: "b-1",
        onlyPlace: true,
      },
      placeRule as typeof passThrough,
    );
    assert.deepEqual(ids(out), ["point"]);
  });

  it("общее событие — участнику сети да", async () => {
    const out = await pick({ members: [member({ id: "net" })] }, placeRule as typeof passThrough);
    assert.deepEqual(ids(out), ["net"]);
  });
});

describe("pickManagementRecipients — настоящее правило места (офис и точки)", () => {
  // То, что делает `filterRecipientsByPlace`, без базы: офис и две точки.
  const buildings = [
    { id: "office", kind: "office" },
    { id: "b-1", kind: "point" },
    { id: "b-2", kind: "point" },
  ];
  const place = { enabled: true, buildings, split: splitsOfficeAndPoints({ enabled: true, buildings }) };
  const realPlace = {
    filterByPlace: async <T extends { buildingIds: string[]; managedBuildingIds?: string[] }>(
      _org: string,
      users: T[],
      buildingId?: string | null,
      onlyPlace?: boolean,
    ) =>
      users.filter((u) =>
        receivesPlaceEvent({
          ...place,
          userBuildingIds: scopeBuildingIds(buildings, u.buildingIds, u.managedBuildingIds),
          buildingId,
          onlyPlace,
        }),
      ),
  };

  it("событие точки: руководитель точки и участник сети (на всю компанию); руководитель другой точки — нет", async () => {
    const out = await pick(
      {
        home: [person({ id: "p1", buildingIds: ["b-1"] }), person({ id: "p2", buildingIds: ["b-2"] })],
        members: [member({ id: "net" })],
        buildingId: "b-1",
      },
      realPlace as typeof passThrough,
    );
    assert.deepEqual(ids(out).sort(), ["net", "p1"]);
  });

  it("сводка только точки: участнику сети нет", async () => {
    const out = await pick(
      { home: [person({ id: "p1", buildingIds: ["b-1"] })], members: [member({ id: "net" })], buildingId: "b-1", onlyPlace: true },
      realPlace as typeof passThrough,
    );
    assert.deepEqual(ids(out), ["p1"]);
  });
});
