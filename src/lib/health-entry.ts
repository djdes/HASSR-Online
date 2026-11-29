/**
 * Запись дня журнала здоровья (`health_check`) из ответа сотрудника.
 * Чистый модуль: без БД — для QR «Гигиена и здоровье», адаптера задачи
 * TasksFlow (тот же адаптер пишет из бота MAX и QR журнала) и тестов.
 *
 * В записи дня рядом с ответом сотрудника (`signed`, `measures`) лежат
 * отметка по QR (`confirmations`, `confirmedAt`, `source`) и решение
 * ответственного с вкладки «Допуск сотрудников» (`verification`, как у
 * гигиены; `signed`, «Отстранён: …» в `measures`, `editedById` /
 * `editedByName`). Правило то же, что у
 * гигиены (`hygieneDeclarationEntry`, 2026-11-26): решение ответственного
 * остаётся, пока ответ сотрудника не изменился; изменился — нужно новое
 * решение. Поля отметки по QR ответ в задаче не стирает.
 *
 * До 2026-11-26 задача и бот заменяли запись на `{ signed, measures }`:
 * отстранённый утром, отметив днём «жалоб нет», терял отстранение, а без
 * `confirmations` в режиме «только здоровье» его уже нельзя было допустить
 * («не ответил»). QR без парного гигиенического журнала тоже переписывал
 * запись целиком.
 */

import { HEALTH_CONFIRMATIONS, type HealthDecision } from "@/lib/health-qr";
import { hygieneV2View } from "@/lib/hygiene-v2";

type EntryRecord = Record<string, unknown>;

const SUSPENSION_NOTE_PREFIX = "Отстранён";

/** «Меры» в записи здоровья, когда ответственный отстранил сотрудника. */
export function healthSuspensionNote(keeperName: string): string {
  return `${SUSPENSION_NOTE_PREFIX}: ${keeperName}`;
}

/** Запись дня как объект; заготовка строки (`_autoSeeded`) — не запись. */
function realRecord(value: unknown): EntryRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as EntryRecord;
  const keys = Object.keys(record).filter((key) => key !== "_autoSeeded");
  return keys.length > 0 ? record : null;
}

/**
 * Решение ответственного в записи журнала здоровья. Вкладка «Допуск
 * сотрудников» (`health-qr-flow.ts`) пишет его явно в `verification` (с
 * 2026-11-26). В записях раньше — только `editedById`, который ставит лишь
 * эта вкладка: допуск — `signed = true`, отстранение — «Отстранён: …» в
 * мерах (или не подписано).
 */
export function healthKeeperDecision(data: unknown): "admitted" | "suspended" | null {
  const record = realRecord(data);
  if (!record) return null;
  const verification = record.verification;
  const explicit =
    verification && typeof verification === "object" ? (verification as { result?: unknown }).result : undefined;
  if (explicit === "admitted" || explicit === "suspended") return explicit;
  if (typeof record.editedById !== "string" || record.editedById === "") return null;
  const suspensionNote = typeof record.measures === "string" && record.measures.startsWith(SUSPENSION_NOTE_PREFIX);
  return record.signed === true && !suspensionNote ? "admitted" : "suspended";
}

function withoutKeeper(record: EntryRecord): EntryRecord {
  const next = { ...record };
  delete next.verification;
  delete next.editedById;
  delete next.editedByName;
  delete next._autoSeeded;
  return next;
}

/**
 * Отметка сотрудника по QR «Гигиена и здоровье» в журнал здоровья. Та же
 * подпись, что в записи, при решении ответственного — решение остаётся
 * (обновляются время и источник отметки); иначе — новая отметка, как
 * писалась раньше.
 */
export function healthDeclarationEntry(input: {
  decision: Pick<HealthDecision, "confirmations" | "health">;
  /** Запись этого дня до отметки; null — записи не было. */
  previous: unknown;
  /** «ЧЧ:ММ» по поясу организации. */
  at: string;
  source: "qr";
}): EntryRecord {
  const stamp = { confirmations: input.decision.confirmations, source: input.source, confirmedAt: input.at };
  const declaration: EntryRecord = { ...input.decision.health, ...stamp };
  const previous = realRecord(input.previous);
  if (!previous || !healthKeeperDecision(previous)) return declaration;
  const before = hygieneV2View(previous);
  const sameSignatures =
    before.declared &&
    HEALTH_CONFIRMATIONS.every((item) => before.signatures[item.key] === input.decision.confirmations[item.key]);
  if (!sameSignatures) return declaration;
  const kept: EntryRecord = { ...previous, ...stamp };
  delete kept._autoSeeded;
  return kept;
}

export type HealthTaskAnswerResult =
  | { action: "write"; data: EntryRecord }
  /** `no-answer` — завершение без значений; `keeper-decision` — решение ответственного остаётся. */
  | { action: "keep"; reason: "no-answer" | "keeper-decision" };

/**
 * Ответ сотрудника в задаче (TasksFlow, бот MAX, QR журнала здоровья):
 * «жалоб нет» (`signed`) и меры.
 *
 * - Без значений (опрос статуса задачи) запись дня не трогаем.
 * - Решение ответственного и ответ «жалоб нет» — решение остаётся: галка
 *   в задаче стоит по умолчанию и не говорит, что ответ изменился, а снять
 *   отстранение может только ответственный.
 * - Иначе пишем ответ сотрудника поверх записи: отметка по QR и прочие поля
 *   остаются; было решение ответственного, а сотрудник сообщил о жалобе —
 *   решение снимается, нужно новое.
 */
export function healthTaskAnswerEntry(input: {
  previous: unknown;
  signed: boolean | null;
  measures: string | null;
}): HealthTaskAnswerResult {
  const previous = realRecord(input.previous);
  const answer = { signed: input.signed, measures: input.measures };
  if (input.signed === null && input.measures === null) {
    return previous ? { action: "keep", reason: "no-answer" } : { action: "write", data: answer };
  }
  if (!previous) return { action: "write", data: answer };
  const noComplaints = input.signed === true && !input.measures;
  if (healthKeeperDecision(previous) && noComplaints) return { action: "keep", reason: "keeper-decision" };
  return { action: "write", data: { ...withoutKeeper(previous), ...answer } };
}
