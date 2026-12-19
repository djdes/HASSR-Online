import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { decideEffectiveActor } from "@/lib/effective-actor";
import { decideOrgMembership, type OrgMembershipDecision } from "@/lib/org-membership";
import type { StaffTargetFacts } from "@/lib/staff-target-guard";
import { MAX_INVITE_ERRORS, maxInviteRefusal, maxInviteStillValid, maxMenuPolicy, type MaxActor } from "./policy";

/*
 * MAX по «Роли» (AC12, решение 5 владельца 2026-12-18): тот же
 * «действующий человек», что в каждом канале (`decideEffectiveActor`), меню
 * и отказы сервера — по одной политике, приглашения — как в «Сотрудниках».
 */

const HOME = "org-home";
const NET = "org-net";

function maxActor(opts: {
  role: string;
  preset?: string | null;
  isRoot?: boolean;
  /** Рабочая организация сети (членство по одному правилу). */
  member?: boolean;
  overrides?: Record<string, string[]>;
  id?: string;
}): MaxActor {
  const organizationId = opts.member ? NET : HOME;
  const membership: OrgMembershipDecision = opts.isRoot
    ? { ok: true, via: "home", role: opts.role, directory: false }
    : decideOrgMembership({
        homeOrganizationId: HOME,
        organizationId,
        homeRole: opts.role,
        membership: opts.member ? { organizationKind: "regular" } : null,
      });
  assert.ok(membership.ok, `членство не в силе: ${opts.role}`);
  return decideEffectiveActor({
    user: { id: opts.id ?? "u-actor", organizationId: HOME, role: opts.role, isRoot: opts.isRoot ?? false, permissionPreset: opts.preset ?? null },
    organizationId,
    membership,
    presetCapabilitiesJson: opts.overrides ?? null,
  });
}

function target(overrides: Partial<StaffTargetFacts> = {}): StaffTargetFacts {
  return { id: "t1", role: "cook", isRoot: false, canManageSettings: false, isAccountOwner: false, ...overrides };
}

function pick(actor: MaxActor) {
  const policy = maxMenuPolicy(actor);
  return { settings: policy.settings, manager: policy.manager, invite: policy.invite, fill: policy.fill };
}

test("меню MAX по «Роли»: сводка, приглашения, настройки, заполнение", () => {
  const all = { settings: true, manager: true, invite: true, fill: true };
  assert.deepEqual(pick(maxActor({ role: "manager" })), all, "руководитель «По должности»");
  assert.deepEqual(pick(maxActor({ role: "manager", preset: "admin" })), all, "явный «Администратор»");
  assert.deepEqual(pick(maxActor({ role: "head_chef" })), { settings: false, manager: true, invite: true, fill: true });
  assert.deepEqual(pick(maxActor({ role: "cook" })), { settings: false, manager: false, invite: false, fill: true });
  assert.deepEqual(pick(maxActor({ role: "waiter" })), { settings: false, manager: false, invite: false, fill: true });
  // Контроль-группа: сводка и «Напомнить», без приглашений, настроек и заполнения.
  const control = { settings: false, manager: true, invite: false, fill: false };
  assert.deepEqual(pick(maxActor({ role: "cook", preset: "control_group" })), control);
  assert.deepEqual(pick(maxActor({ role: "manager", preset: "control_group" })), control, "со старой ролью руководителя");
  // Наблюдатель — ничего, даже с ролью руководителя.
  const none = { settings: false, manager: false, invite: false, fill: false };
  assert.deepEqual(pick(maxActor({ role: "owner", preset: "observer" })), none);
  assert.deepEqual(pick(maxActor({ role: "manager", preset: "observer" })), none);
  // ROOT: всё, кроме заполнения в боте (его отсекает `fillAccess`).
  const root = maxMenuPolicy(maxActor({ role: "owner", isRoot: true }));
  assert.equal(root.root, true);
  assert.equal(root.settings, true);
  assert.equal(root.manager, true);
  assert.equal(root.invite, true);
  assert.equal(maxMenuPolicy(maxActor({ role: "manager" })).root, false);
});

test("настройки MAX — только «Администратор»: переопределения организации его не выдают", () => {
  assert.equal(maxMenuPolicy(maxActor({ role: "head_chef", overrides: { head_chef: ["admin.full"] } })).settings, false);
  assert.equal(maxMenuPolicy(maxActor({ role: "cook", preset: "cook", overrides: { cook: ["admin.full"] } })).settings, false);
  // Переопределения организации по-прежнему решают остальные права.
  assert.equal(maxMenuPolicy(maxActor({ role: "head_chef", overrides: { head_chef: [] } })).verify, false);
});

test("рабочая организация сети: домашняя «Роль», без «Администратора» насильно", () => {
  const manager = maxActor({ role: "manager", member: true });
  assert.equal(manager.role, "owner");
  assert.equal(manager.homeRole, "manager");
  assert.equal(manager.permissionPreset, "admin");
  assert.deepEqual(pick(manager), { settings: true, manager: true, invite: true, fill: true });
  for (const preset of [null, "head_chef"]) {
    const chef = maxActor({ role: "head_chef", preset, member: true });
    assert.equal(chef.homeRole, "head_chef");
    assert.equal(chef.permissionPreset, "head_chef");
    assert.deepEqual(pick(chef), { settings: false, manager: true, invite: true, fill: true });
  }
  // Ни одна «Роль», кроме «Администратора», не становится «Администратором» в сети.
  for (const preset of ["head_chef", "cook", "waiter", "seller", "cashier", "cleaner", "control_group", "observer"]) {
    const actor = maxActor({ role: "manager", preset, member: true });
    assert.equal(actor.permissionPreset, preset, preset);
    assert.equal(maxMenuPolicy(actor).settings, false, preset);
    assert.equal(actor.homeRole, "manager", preset);
  }
  const observer = maxActor({ role: "manager", preset: "observer", member: true });
  assert.deepEqual(pick(observer), { settings: false, manager: false, invite: false, fill: false });
  const control = maxActor({ role: "manager", preset: "control_group", member: true });
  assert.deepEqual(pick(control), { settings: false, manager: true, invite: false, fill: false });
});

test("понижен дома — членство в сети не в силе (MAX уходит в домашнюю)", () => {
  const demoted = decideOrgMembership({ homeOrganizationId: HOME, organizationId: NET, homeRole: "cook", membership: { organizationKind: "regular" } });
  assert.deepEqual(demoted, { ok: false, reason: "demoted" });
});

test("приглашение в MAX — как в «Сотрудниках»: ранг, владелец аккаунта, только смотрит", () => {
  const chef = maxActor({ role: "head_chef" });
  assert.equal(maxInviteRefusal(chef, target({ role: "manager" })), "manager");
  assert.equal(maxInviteRefusal(chef, target({ role: "manager", isAccountOwner: true })), "account_owner");
  assert.equal(maxInviteRefusal(chef, target({ canManageSettings: true })), "manager");
  assert.equal(maxInviteRefusal(chef, target()), null);
  assert.equal(maxInviteRefusal(chef, target({ role: "head_chef" })), null);

  const manager = maxActor({ role: "manager" });
  assert.equal(maxInviteRefusal(manager, target({ role: "manager" })), null);
  assert.equal(maxInviteRefusal(manager, target({ role: "manager", isAccountOwner: true })), "account_owner");
  assert.equal(maxInviteRefusal(manager, target({ isRoot: true })), "root");

  assert.equal(maxInviteRefusal(maxActor({ role: "cook", preset: "control_group" }), target()), "read_only");
  assert.equal(maxInviteRefusal(maxActor({ role: "manager", preset: "control_group" }), target()), "read_only");
  assert.equal(maxInviteRefusal(maxActor({ role: "owner", preset: "observer" }), target()), "read_only");
  assert.equal(maxInviteRefusal(maxActor({ role: "cook" }), target()), "not_manager");

  const root = maxActor({ role: "owner", isRoot: true });
  for (const facts of [target(), target({ role: "manager" }), target({ role: "manager", isAccountOwner: true })]) {
    assert.equal(maxInviteRefusal(root, facts), null);
  }
  for (const refusal of ["read_only", "root", "account_owner", "manager", "not_manager"] as const) {
    assert.ok(MAX_INVITE_ERRORS[refusal].length > 0, refusal);
  }
});

test("ранг в рабочей организации сети — по домашней роли, не по `owner`", () => {
  const chef = maxActor({ role: "head_chef", member: true });
  assert.equal(chef.role, "owner");
  assert.equal(maxInviteRefusal(chef, target({ role: "manager" })), "manager");
  assert.equal(maxInviteRefusal(chef, target()), null);
  const manager = maxActor({ role: "manager", member: true });
  assert.equal(maxInviteRefusal(manager, target({ role: "manager" })), null);
});

test("ссылка-приглашение проверяется заново при переходе", () => {
  assert.equal(maxInviteStillValid({ issuer: null, target: target() }), "issuer_gone");
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "head_chef" }), target: target({ role: "manager" }) }), "manager");
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "head_chef" }), target: target({ role: "manager", isAccountOwner: true }) }), "account_owner");
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "cook" }), target: target() }), "not_manager", "выдавшего понизили дома");
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "cook", preset: "control_group" }), target: target() }), "read_only");
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "manager" }), target: target() }), null);
  assert.equal(maxInviteStillValid({ issuer: maxActor({ role: "head_chef" }), target: target() }), null);
});

// ---------- Проводка в коде MAX ----------

function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

function slice(src: string, from: string, to: string): string {
  const start = src.indexOf(from);
  assert.ok(start >= 0, `нет «${from}»`);
  const end = src.indexOf(to, start + from.length);
  assert.ok(end > start, `нет «${to}» после «${from}»`);
  return src.slice(start, end);
}

test("MAX не читает «Права доступа» и галку настроек", () => {
  const dir = path.join(process.cwd(), "src/lib/max");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const src = readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(src, /from "@\/lib\/permissions(-server)?"/, file);
    // Галка цели (руководитель-цель для `decideStaffTargetAction`) — можно;
    // галка действующего права не даёт.
    assert.doesNotMatch(src, /userHasPermission|ctx\.user\.canManageSettings|actor\.canManageSettings|if\(user\.canManageSettings\)|integrations\.manage|journals\.fill/, file);
  }
});

test("maxContext и настройки MAX строят человека одним правилом (`loadEffectiveActor`)", () => {
  const service = source("src/lib/max/service.ts");
  const context = slice(service, "export async function maxContext", "\n}\n");
  assert.match(context, /loadEffectiveActor\(\{userId:identity\.userId,[^}]*onRefused:"home",refuseDirectory:true\}\)/);
  assert.match(context, /policy:maxMenuPolicy\(actor\)/);
  // Прежний «Администратор» насильно в организации сети — не возвращается.
  assert.doesNotMatch(service, /permissionPreset:\s*isObserverMember\(user\)\s*\?\s*user\.permissionPreset\s*:\s*"admin"/);
  assert.doesNotMatch(service, /"admin"/);
  const settings = slice(service, "export async function canManageMaxOrganization", "\n}\n");
  assert.match(settings, /if\(user\.isRoot\) return true;/);
  assert.match(settings, /loadEffectiveActor\(\{userId,organizationId,onRefused:"refuse",refuseDirectory:true\}\)/);
  assert.match(settings, /maxMenuPolicy\(loaded\.actor\)\.settings/);
  // Мастер-кабинет справочников MAX не предлагает.
  const list = slice(service, "export async function maxOrganizations", "\n}\n");
  assert.match(list, /org\.isHome \|\| channelWorkspaceRefusal\(org\.kind\)===null/);
});

test("бот MAX: меню и отказы сервера — по одной политике", () => {
  const bot = source("src/lib/max/bot.ts");
  assert.doesNotMatch(bot, /function isManager\b|requireManager\(/);
  assert.match(slice(bot, "async function summaryScreen", "\n}\n"), /requireMenu\(ctx, "manager"\)/);
  assert.match(slice(bot, "async function remindScreen", "\n}\n"), /requireMenu\(ctx, "manager"\)/);
  assert.match(slice(bot, "async function sendReminders", "\n}\n"), /requireMenu\(ctx, "manager"\)/);
  assert.match(slice(bot, "async function inviteScreen", "\n}\n"), /requireMenu\(ctx, "invite"\)/);
  assert.match(slice(bot, "async function issueInvite", "\n}\n"), /requireMenu\(ctx, "invite"\)/);
  const menu = slice(bot, "async function menuScreen", "\n}\n");
  assert.match(menu, /manager: ctx\.policy\.manager,/);
  assert.match(menu, /canInvite: ctx\.policy\.invite,/);
  assert.match(bot, /helpView\(ctx\.policy\.manager, ctx\.policy\.invite\)/);
  assert.match(slice(bot, "async function fillAccess", "\n}\n"), /if \(!ctx\.policy\.fill\) return \{ ok: false/);
  assert.match(slice(bot, "function aclActor", "\n}\n"), /permissionPreset: ctx\.actor\.permissionPreset/);
});

test("бот MAX: «Сохранить» проверяет права заново, до записи", () => {
  const bot = source("src/lib/max/bot.ts");
  const save = slice(bot, "async function saveFill", "submitJournalFill(");
  assert.match(save, /const access = await fillAccess\(ctx\);/);
  assert.match(save, /canWriteJournal\(aclActor\(ctx\), state\.code\)/);
  assert.ok(save.indexOf("fillAccess(ctx)") < save.indexOf("swapState(identity, null)"), "проверка до того, как забрать состояние");
});

test("бот MAX: сводка, напоминания и приглашения — в пределах «Иерархии»", () => {
  const bot = source("src/lib/max/bot.ts");
  assert.match(slice(bot, "async function scopedPeople", "\n}\n"), /if \(ctx\.actor\.admin\) return null;\s*return managerScopeUserWhere\(await getManagerScope\(ctx\.user\.id, ctx\.organizationId\), ctx\.user\.id\);/);
  assert.match(slice(bot, "async function pendingByEmployee", "\n}\n"), /scopedPeople\(ctx\)[\s\S]*user: rosterWhere\(people\)/);
  const invites = slice(bot, "async function inviteScreen", "\n}\n");
  assert.match(invites, /scopedPeople\(ctx\)[\s\S]*rosterWhere\(people\)/);
  assert.match(invites, /maxInviteRefusal\(ctx\.actor, \{/);
  assert.match(slice(bot, "async function issueInvite", "\n}\n"), /issueMaxInvite\(\{ organizationId: ctx\.organizationId, employeeId, actor: ctx\.actor, scope, people \}\)/);
});

test("приглашение: выдача и переход по ссылке проверяют право выдавшего", () => {
  const invite = source("src/lib/max/invite.ts");
  const issue = slice(invite, "export async function issueMaxInvite", "\n}\n");
  assert.match(issue, /loadStaffTargetFacts\(params\.organizationId, employee\.id\)/);
  assert.match(issue, /maxInviteRefusal\(params\.actor, facts\)/);
  assert.match(issue, /createdByUserId: params\.actor\.id/);
  const claim = slice(invite, "export async function claimMaxInvite", "const [byMax, byUser]");
  assert.match(claim, /loadEffectiveActor\(\{ userId: invite\.createdByUserId, organizationId: invite\.organizationId, onRefused: "refuse", refuseDirectory: true \}\)/);
  assert.match(claim, /maxInviteStillValid\(\{ issuer: issuer\.ok \? issuer\.actor : null, target \}\)/);
  assert.match(claim, /Ссылка-приглашение больше не действует[^"]*", 410\)/);
});
