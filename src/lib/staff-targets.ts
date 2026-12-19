import { isReadOnlyMember } from "@/lib/permission-presets";
import {
  decideStaffTargetAction,
  type StaffTargetActionKind,
  type StaffTargetActor,
  type StaffTargetFacts,
  type StaffTargetRefusal,
} from "@/lib/staff-target-guard";

/**
 * Одно действие сразу над многими людьми (этап 3, P3-R22): то же правило
 * `decideStaffTargetAction`, что у одиночных маршрутов и кнопок страницы.
 */

/** Первый отказ — ответ на весь запрос (график выходных); никого не отклонили — null. */
export function firstStaffTargetRefusal(
  actor: StaffTargetActor,
  targets: readonly StaffTargetFacts[],
  kind: StaffTargetActionKind,
): StaffTargetRefusal | null {
  for (const target of targets) {
    const refusal = decideStaffTargetAction(actor, target, kind);
    if (refusal) return refusal;
  }
  return null;
}

/**
 * «Выдать ПИН всем» на планшете: ПИН — право «вход» по человеку. Руководителю
 * шеф ПИН не выдаёт, владельцу аккаунта — никто, кроме него самого;
 * наблюдатель и контроль-группа через QR не пишут — им ПИН не нужен.
 * Пропущенных считаем, чтобы окно сказало, сколько осталось без кода.
 */
export function pinsBulkTargets<
  T extends { id: string; permissionPreset?: string | null; isRoot?: boolean | null },
>(
  actor: StaffTargetActor,
  users: readonly T[],
  facts: ReadonlyMap<string, StaffTargetFacts>,
): { targets: T[]; skipped: number } {
  const targets: T[] = [];
  let skipped = 0;
  for (const user of users) {
    const target = facts.get(user.id);
    if (!target || isReadOnlyMember(user) || decideStaffTargetAction(actor, target, "access") !== null) {
      skipped += 1;
      continue;
    }
    targets.push(user);
  }
  return { targets, skipped };
}
