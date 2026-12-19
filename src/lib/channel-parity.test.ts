import assert from "node:assert/strict";
import test from "node:test";

import { botRightsFor } from "@/lib/bot/manager-command-access";
import { channelWorkspaceRefusal, decideEffectiveActor, memberPresetFor } from "@/lib/effective-actor";
import { pickManagementRecipients, type RecipientCandidate } from "@/lib/management-recipients";
import { maxMenuPolicy } from "@/lib/max/policy";
import { resolveMiniRole } from "@/lib/mini-role";
import { decideOrgMembership } from "@/lib/org-membership";
import { decideApiKeyOwner } from "@/lib/public-api/key-owner";
import { canAdministerOrganization, isWorkspaceManager } from "@/lib/role-access";
import { MANAGEMENT_ROLES, getDbRoleValuesWithLegacy } from "@/lib/user-roles";

/**
 * Решение 5 владельца (2026-12-18): «единая логика по мессенджерам, по
 * ролям». Один человек получает один ответ в каждом канале — сессия сайта,
 * ключ API, MAX, бот Telegram, Mini App и получатели тревог. Тест строит
 * действующего человека так, как его строит каждый канал, и сверяет.
 */

type Person = {
  label: string;
  role: string;
  permissionPreset: string | null;
  isRoot?: boolean;
  /** Где работает: дома или в чужой организации (рабочая сети / мастер-кабинет). */
  target: "home" | "network" | "directory";
};

const HOME = "org-home";
const NETWORK = "org-network";
const DIRECTORY = "org-directory";

const PEOPLE: Person[] = [
  { label: "управляющий дома", role: "manager", permissionPreset: null, target: "home" },
  { label: "заведующий дома (по должности)", role: "head_chef", permissionPreset: null, target: "home" },
  { label: "повар дома", role: "cook", permissionPreset: null, target: "home" },
  { label: "наблюдатель", role: "cook", permissionPreset: "observer", target: "home" },
  { label: "контроль-группа", role: "cook", permissionPreset: "control_group", target: "home" },
  { label: "контроль-группа со старой ролью руководителя", role: "manager", permissionPreset: "control_group", target: "home" },
  { label: "повар со старой «Ролью» «Администратор»", role: "cook", permissionPreset: "admin", target: "home" },
  { label: "ROOT", role: "manager", permissionPreset: null, isRoot: true, target: "home" },
  { label: "сеть: управляющий дома", role: "manager", permissionPreset: null, target: "network" },
  { label: "сеть: заведующий дома (по должности)", role: "head_chef", permissionPreset: null, target: "network" },
  { label: "сеть: наблюдатель со старой ролью руководителя", role: "manager", permissionPreset: "observer", target: "network" },
  { label: "сеть: понижен дома до повара", role: "cook", permissionPreset: null, target: "network" },
  { label: "мастер-кабинет: повар дома", role: "cook", permissionPreset: null, target: "directory" },
];

const orgFor = (p: Person) => (p.target === "home" ? HOME : p.target === "network" ? NETWORK : DIRECTORY);
const kindFor = (p: Person) => (p.target === "directory" ? "directory" : "regular");

function membershipFor(p: Person) {
  return decideOrgMembership({
    homeOrganizationId: HOME,
    organizationId: orgFor(p),
    homeRole: p.role,
    membership: p.target === "home" ? null : { organizationKind: kindFor(p) },
  });
}

/** Как сессия сайта (auth.ts): в рабочей организации сети роль `owner` и домашняя «Роль». */
function sessionLike(p: Person) {
  const decision = membershipFor(p);
  if (!decision.ok) return null;
  const viaRegularMember = decision.via === "member" && !decision.directory;
  return {
    role: decision.via === "member" ? "owner" : p.role,
    isRoot: p.isRoot === true,
    permissionPreset: viaRegularMember
      ? memberPresetFor({ permissionPreset: p.permissionPreset, homeRole: p.role })
      : p.permissionPreset,
  };
}

function actorFor(p: Person) {
  const decision = membershipFor(p);
  if (!decision.ok) return null;
  return decideEffectiveActor({
    user: { id: p.label, organizationId: HOME, role: p.role, isRoot: p.isRoot === true, permissionPreset: p.permissionPreset },
    organizationId: orgFor(p),
    membership: decision,
  });
}

function candidate(p: Person): RecipientCandidate {
  return {
    id: p.label,
    name: p.label,
    organizationId: HOME,
    role: p.role,
    permissionPreset: p.permissionPreset,
    isRoot: p.isRoot === true,
    isActive: true,
    archivedAt: null,
    telegramChatId: "chat",
    maxChatId: null,
    hasPushDevice: false,
    notificationPrefs: null,
    buildingIds: [],
    managedBuildingIds: [],
  };
}

for (const p of PEOPLE) {
  test(`одна логика во всех каналах: ${p.label}`, async () => {
    const decision = membershipFor(p);
    const session = sessionLike(p);
    const actor = actorFor(p);

    // Членство: сайт и действующий человек решают одинаково.
    assert.equal(session === null, actor === null, "членство сайт = каналы");

    // Ключ API (ROOT ключом не действует — его не сверяем).
    if (!p.isRoot) {
      const key = decideApiKeyOwner({
        user: { id: p.label, organizationId: HOME, role: p.role, permissionPreset: p.permissionPreset, isActive: true, archivedAt: null },
        organization: { id: orgFor(p), kind: kindFor(p), staffAiKeys: true },
        hasMemberRow: p.target !== "home",
      });
      if (!decision.ok) {
        assert.equal(key.ok, false, "ключ: членство не в силе — отказ");
      } else if (channelWorkspaceRefusal(kindFor(p))) {
        assert.equal(key.ok, false, "ключ: мастер-кабинет — не рабочее место");
      } else {
        assert.equal(key.ok, true);
        if (key.ok && actor) {
          assert.equal(key.actor.readOnly, actor.readOnly, "ключ: только смотрит");
          assert.equal(key.canManage, actor.managesWorkspace, "ключ: инструменты руководителя");
          assert.equal(key.actor.admin, actor.admin, "ключ: «Администратор»");
        }
      }
    }

    if (!actor || !session) return;

    // Сайт: те же два правила, что у действующего человека.
    assert.equal(isWorkspaceManager(session), actor.managesWorkspace, "сайт: ведёт кабинет");
    assert.equal(canAdministerOrganization(session), actor.admin, "сайт: «Администратор»");

    // MAX: настройки — «Администратор», заполнение — кто не только смотрит.
    const max = maxMenuPolicy(actor);
    assert.equal(max.settings, actor.admin, "MAX: настройки");
    assert.equal(max.fill, !actor.readOnly, "MAX: заполнение");
    assert.equal(max.invite, actor.managesWorkspace, "MAX: приглашения");
    if (actor.observer) assert.equal(max.manager, false, "MAX: наблюдателю меню руководителя нет");

    // Mini App — по сессии.
    const mini = resolveMiniRole(session);
    assert.equal(mini.mode === "manager", actor.managesWorkspace, "Mini App: режим руководителя");
    assert.equal(mini.mode === "readonly", actor.readOnly, "Mini App: только смотреть");

    // Бот Telegram работает дома.
    if (p.target === "home") {
      const bot = botRightsFor({ id: p.label, organizationId: HOME, role: p.role, isRoot: p.isRoot === true, permissionPreset: p.permissionPreset });
      assert.equal(bot.readOnly, actor.readOnly, "бот: только смотрит");
      assert.equal(bot.managesWorkspace, actor.managesWorkspace, "бот: ведёт кабинет");
      assert.equal(bot.canFill, !actor.readOnly, "бот: смены и ППК");
      assert.equal(bot.seesAllPeople, actor.admin, "бот: все люди — «Администратору»");
    }
  });
}

test("тревоги получает руководство по тому же правилу членства и «Роли»", async () => {
  const homeRoles = getDbRoleValuesWithLegacy(MANAGEMENT_ROLES);
  const noPlaceFilter = async <T,>(_org: string, users: T[]) => users;

  // Тревога домашней организации: домашние люди.
  const homePeople = PEOPLE.filter((p) => p.target === "home" && !p.isRoot);
  const homeRecipients = await pickManagementRecipients(
    { organizationId: HOME, home: homePeople.map(candidate), members: [], homeRoles, channels: { push: false, max: false } },
    { filterByPlace: noPlaceFilter },
  );
  const expectedHome = homePeople.filter((p) => actorFor(p)?.managesWorkspace).map((p) => p.label).sort();
  assert.deepEqual(homeRecipients.map((r) => r.id).sort(), expectedHome);

  // Тревога рабочей организации сети и мастер-кабинета: участники.
  for (const [organizationId, kind] of [
    [NETWORK, "regular"],
    [DIRECTORY, "directory"],
  ] as const) {
    const members = PEOPLE.filter((p) => p.target !== "home").map((p) => ({ user: candidate(p), organizationKind: kind }));
    const recipients = await pickManagementRecipients(
      { organizationId, home: [], members, homeRoles, channels: { push: false, max: false } },
      { filterByPlace: noPlaceFilter },
    );
    const expected = PEOPLE.filter((p) => p.target !== "home")
      .filter((p) => {
        const decision = decideOrgMembership({
          homeOrganizationId: HOME,
          organizationId,
          homeRole: p.role,
          membership: { organizationKind: kind },
        });
        if (!decision.ok) return false;
        return !decideEffectiveActor({
          user: { id: p.label, organizationId: HOME, role: p.role, isRoot: false, permissionPreset: p.permissionPreset },
          organizationId,
          membership: decision,
        }).readOnly;
      })
      .map((p) => p.label)
      .sort();
    assert.deepEqual(recipients.map((r) => r.id).sort(), expected, `участники: ${kind}`);
    assert.ok(recipients.every((r) => r.via === "member"));
  }
});
