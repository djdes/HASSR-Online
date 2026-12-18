import { OBSERVER_WRITE_ALLOWLIST } from "@/lib/observer-access";
import { isMutatingMethod } from "@/lib/partners/access-guard";
import { CONTROL_GROUP_PRESET } from "@/lib/permission-presets";

/**
 * Контроль-группа только проверяет и назначает (ревью ролей 2026-12-17).
 *
 * Пресет обещает «Сам журналы не заполняет», и ACL журналов это держит, но
 * остальные маршруты смотрят на роль: участник контроль-группы с ролью
 * руководителя заполнял журналы, создавал документы, подписывал УКЭП,
 * принимал ЭДО и выпускал ключ API. Общий рубеж — как у «Наблюдателя»
 * (`observer-access.ts`): proxy по claim'у токена и `getServerSession` по
 * пресету, перечитанному из БД. Изменяющий запрос — 403
 * `control_group_read_only`, кроме своего аккаунта и своей работы:
 *
 *   • подтвердить или вернуть выполненное (`/api/verifications`);
 *   • назначить задачу (`/api/journal-task-claims/assign`);
 *   • напомнить сотруднику с доски контроля (`/api/control-board/remind`);
 *   • отправить QR проверяющему и внести его визит (`/inspection`);
 *   • своё: принять условия, свой телефон, ознакомиться с документом,
 *     планшет (выход, продление), печать и отчёт ИИ (чтение), публичные
 *     формы и вход коллеги по QR (повторная проверка ревью 2026-12-17).
 */

export const CONTROL_GROUP_READ_ONLY_CODE = "control_group_read_only";
export const CONTROL_GROUP_READ_ONLY_ERROR =
  "Контроль-группа проверяет и назначает задачи — заполнять журналы и менять данные она не может";

export const CONTROL_GROUP_WRITE_ALLOWLIST = [
  ...OBSERVER_WRITE_ALLOWLIST,
  "/api/verifications",
  "/api/journal-task-claims/assign",
  "/api/control-board/remind",
  "/api/settings/inspector-tokens/email",
  "/api/inspection/visits",
  // Своё согласие и свой аккаунт: без «Принять» окно новых условий не закрыть.
  "/api/legal/accept",
  "/api/users/me",
  // Ознакомление с политикой ХАССП / ППК — отметка о себе самом.
  "/api/acknowledgements",
  // Общий планшет: продление и выход, иначе планшет не вернётся к выбору людей.
  "/api/kiosk/heartbeat",
  "/api/kiosk/lock",
  // Чтение: печать журнала и отчёт ИИ за период (маршруты проверяют доступ сами).
  "/api/print/jobs",
  "/api/ai/period-report",
  // Публичное и вход: то, что доступно и без входа.
  "/api/public",
  "/api/kb/ask",
  "/api/q/login",
] as const;

function normalize(pathname: string): string {
  const clean = (pathname || "/").split(/[?#]/)[0];
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Рубеж действует на участника контроль-группы. ROOT, администратор
 * платформы в кабинете клиента и партнёр работают как руководство.
 */
export function controlGroupGuardApplies(input: {
  permissionPreset?: unknown;
  isRoot?: boolean | null;
  elevated?: boolean;
}): boolean {
  return input.isRoot !== true && input.elevated !== true && input.permissionPreset === CONTROL_GROUP_PRESET;
}

export type ControlGroupRequestVerdict =
  | { action: "allow" }
  | { action: "deny"; status: 403; error: string; code: string };

export function evaluateControlGroupRequest(input: { method: string; pathname: string }): ControlGroupRequestVerdict {
  if (!isMutatingMethod(input.method)) return { action: "allow" };
  const pathname = normalize(input.pathname);
  if (CONTROL_GROUP_WRITE_ALLOWLIST.some((prefix) => matchesPrefix(pathname, prefix))) return { action: "allow" };
  return { action: "deny", status: 403, error: CONTROL_GROUP_READ_ONLY_ERROR, code: CONTROL_GROUP_READ_ONLY_CODE };
}
