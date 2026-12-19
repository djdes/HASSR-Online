import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import {
  getDisabledJournalCodes,
  setDisabledJournalCodes,
  setDisabledPaperJournalIds,
  setJournalCodeEnabled,
} from "@/lib/disabled-journals";
import { canManageWorkspace } from "@/lib/role-access";
import { checkJournalLimit, limitResponse } from "@/lib/billing.server";
import { journalSettingsWriteTarget } from "@/lib/journal-settings-target";

/**
 * PATCH /api/settings/journals
 *
 * Body: { disabledCodes: string[], disabledPaperIds?: string[] }
 *    или { code: string, enabled: boolean } — дельта одного журнала
 *    (переключатель «Включён» на странице журнала, `toggleOne`).
 *
 * Management-only. Replaces the org's disabled journal list with the
 * given one. The UI sends the full set each save — no partial patches —
 * so concurrent toggles don't silently overwrite each other with stale
 * mutations.
 *
 * disabledPaperIds — необязателен ради обратной совместимости: старый
 * клиент шлёт только disabledCodes, и трогать список бумажных бланков
 * в этом случае нельзя (иначе сохранение из старой вкладки молча
 * вернуло бы все скрытые бланки обратно).
 *
 * Бесплатный тариф после пробного — один включённый журнал: включить
 * больше нельзя (402 со ссылкой на тариф), выключать можно всегда.
 */
export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Включать и выключать журналы — как переключатель в настройках: без
  // наблюдателя и контрольной группы (этап 3, AC17).
  if (!canManageWorkspace(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  // Дельта одного журнала (`{ code, enabled }`) — переключатель «Включён»
  // на странице журнала: к свежему набору места из шапки, без полного списка.
  if (body && typeof body.code === "string" && typeof body.enabled === "boolean") {
    return toggleOne(session, body.code, body.enabled);
  }
  if (!body || !Array.isArray(body.disabledCodes)) {
    return NextResponse.json(
      { error: "disabledCodes обязателен" },
      { status: 400 }
    );
  }

  const codes: string[] = [];
  for (const code of body.disabledCodes) {
    if (typeof code === "string" && code.length > 0) codes.push(code);
  }

  const organizationId = getActiveOrgId(session);
  // Точка из шапки — её набор; «Вся организация» — набор всех точек.
  const target = await journalSettingsWriteTarget(session);
  if (!target.ok) return target.response;
  const journals = await checkJournalLimit(organizationId, codes, { source: "settings/journals" });
  if (!journals.ok) return limitResponse(journals);
  const stored = await setDisabledJournalCodes(organizationId, codes, target.pointId);

  let storedPaper: string[] | undefined;
  if (Array.isArray(body.disabledPaperIds)) {
    const paperIds: string[] = [];
    for (const id of body.disabledPaperIds) {
      if (typeof id === "string" && id.length > 0) paperIds.push(id);
    }
    storedPaper = await setDisabledPaperJournalIds(organizationId, paperIds, target.pointId);
  }

  return NextResponse.json({
    disabledCodes: stored,
    disabledPaperIds: storedPaper ?? null,
  });
}

/**
 * `{ code, enabled }` — включить или выключить один журнал месту из шапки
 * (та же `journalSettingsWriteTarget`). Сервер сам читает свежий набор под
 * блокировкой (`setJournalCodeEnabled`): раньше страница журнала слала
 * набор организации ± код, и он ложился в набор точки, включая её
 * собственные выключенные журналы.
 */
async function toggleOne(session: Session, rawCode: string, enabled: boolean) {
  const code = rawCode.trim();
  if (!code || code.length > 100) {
    return NextResponse.json({ error: "Журнал не найден" }, { status: 400 });
  }
  const organizationId = getActiveOrgId(session);
  const target = await journalSettingsWriteTarget(session);
  if (!target.ok) return target.response;
  if (enabled) {
    // Бесплатный тариф после пробного — один включённый журнал.
    const current = await getDisabledJournalCodes(organizationId, target.pointId);
    const next = [...current].filter((item) => item !== code);
    const journals = await checkJournalLimit(organizationId, next, { source: "settings/journals:toggle" });
    if (!journals.ok) return limitResponse(journals);
  }
  const written = await setJournalCodeEnabled(organizationId, code, enabled, target.pointId);
  return NextResponse.json({ disabledCodes: written.disabled, disabledPaperIds: null });
}
