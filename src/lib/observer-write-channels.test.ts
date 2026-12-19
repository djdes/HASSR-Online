import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decideEffectiveActor } from "@/lib/effective-actor";
import { maxMenuPolicy } from "@/lib/max/policy";

// Ревью 2026-12-16: «Наблюдатель» читает в сессии как руководство (role
// "owner"). Каждое место, где руководство получает ключ, окно с решением
// или запись мимо proxy, исключает наблюдателя явно.
function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

test("общий ключ внешнего API наблюдателю не выдаётся", () => {
  const src = source("src/app/api/settings/external-token/route.ts");
  assert.match(src, /function tokenDenied[\s\S]{0,200}if \(isObserverMember\(session\.user\)\) \{\s*return NextResponse\.json\(\{ error: OBSERVER_READ_ONLY_ERROR, code: OBSERVER_READ_ONLY_CODE \}, \{ status: 403 \}\);/);
});

test("выгрузка всей организации наблюдателю не отдаётся", () => {
  const src = source("src/app/api/settings/organization/export/route.ts");
  // Этап 3 (AC17): выгрузку получает только «Администратор» — ни шеф, ни
  // наблюдатель, ни контроль-группа.
  assert.match(src, /if \(!canAdministerOrganization\(auth\.session\.user\)\) \{\s*return NextResponse\.json\(\{ error: "[^"]+" \}, \{ status: 403 \}\);/);
  assert.doesNotMatch(src, /hasFullWorkspaceAccess/);
});

test("кабинет не показывает наблюдателю окна, где нужно что-то сохранить", () => {
  const layout = source("src/app/(dashboard)/layout.tsx");
  assert.match(layout, /const observer = isObserverMember\(session\.user\);/);
  // Анкета заведения и мастер новой организации — «Администратор» (этап 3,
  // AC17): наблюдателя и контроль-группу он уже исключает.
  assert.match(layout, /const canFillCompanyProfile =\s*canAdministerOrganization\(session\.user\) &&/);
  // «Мы обновили условия».
  assert.match(layout, /\{hasFullWorkspaceAccess\(session\.user\) &&\s*!observer &&\s*!isImpersonating\(session\) &&/);
  // Тариф и окно «бесплатный период закончился» решает «Администратор» компании
  // (этап 3, AC17): не шеф, не наблюдатель и не контроль-группа.
  assert.match(
    source("src/lib/billing-view.server.ts"),
    /const fullAccess = canAdministerOrganizationDirectly\(args\.user\) && !isPointScoped\(args\.user\);/,
  );
});

test("бот MAX: наблюдатель не руководитель и не меняет настройки", () => {
  // Меню и отказы сервера — по одной политике (`maxMenuPolicy`), не по роли из базы.
  const bot = source("src/lib/max/bot.ts");
  assert.match(bot, /requireMenu\(ctx, "manager"\)/);
  assert.match(bot, /requireMenu\(ctx, "invite"\)/);
  assert.doesNotMatch(bot, /function isManager\b/);
  // Членство в сети больше не делает «Администратором» насильно.
  assert.doesNotMatch(
    source("src/lib/max/service.ts"),
    /permissionPreset:\s*isObserverMember\(user\)\s*\?\s*user\.permissionPreset\s*:\s*"admin"/,
  );
  assert.doesNotMatch(source("src/lib/max/service.ts"), /userHasPermission/);
  const actor = (permissionPreset: string | null) =>
    decideEffectiveActor({
      user: { id: "u1", organizationId: "org", role: "owner", isRoot: false, permissionPreset },
      organizationId: "org",
      membership: { ok: true, via: "home", role: "owner", directory: false },
    });
  const observer = maxMenuPolicy(actor("observer"));
  assert.equal(observer.settings, false);
  assert.equal(observer.manager, false);
  assert.equal(observer.invite, false);
  assert.equal(observer.fill, false);
  assert.equal(maxMenuPolicy(actor(null)).settings, true);
});

test("окно доступа: уход с роли «Наблюдатель» включает QR и в окне, сохранение сверяет с этим", () => {
  const src = source("src/components/staff/staff-access-dialog.tsx");
  // Так же и контроль-группа (2026-12-18): сервер выключает ей QR и включает при уходе.
  assert.match(src, /return choice === "observer" \|\| choice === "control_group";/);
  // Уход с сохранённой роли «только смотрит» включает QR; уход с одного
  // предпросмотра возвращает QR, как он сохранён.
  assert.match(src, /if \(isReadOnlyChoice\(preset\) && !isReadOnlyChoice\(next\)\) \{/);
  assert.match(
    src,
    /setQrOn\(isReadOnlyChoice\(data\.savedPreset \?\? AUTO_PRESET\) \? true : data\.user\.qrAccess !== false\);/,
  );
  assert.match(
    src,
    /const qrAfterPreset =\s*isReadOnlyChoice\(savedPreset\) && !isReadOnlyChoice\(preset\) \? true : data\.user\.qrAccess !== false;/,
  );
  assert.match(src, /if \(!isReadOnlyChoice\(preset\) && qrOn !== qrAfterPreset\) \{/);
});
