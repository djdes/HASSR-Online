/**
 * Слияние строк бракеражных журналов при сохранении с сайта.
 *
 * Страница документа держит строки в своём состоянии и шлёт конфиг целиком.
 * Пока она открыта, повар добавляет блюда по QR, а комиссия подписывает их
 * с телефона — без слияния сохранение с сайта стирало бы эти строки и
 * подписи («последний победил»).
 *
 * Правило: клиент присылает `knownRowIds` — id строк, которые он видел.
 *   • строка клиента остаётся как есть, но серверные поля (подписи, ключ
 *     задачи TasksFlow) берутся из базы — их клиент не может ни стереть, ни
 *     подделать;
 *   • строка из базы, которую клиент не видел, сохраняется (её добавили по
 *     QR после загрузки страницы) и дописывается в конец;
 *   • строка, которую клиент видел и не прислал, — удалена им.
 * Без `knownRowIds` (старый клиент) — прежнее поведение: строки клиента
 * заменяют базу, но серверные поля всё равно берутся из базы.
 */

import { aggregateBrakerageAssessment, brakerageCommentRequired } from "@/lib/brakerage-assessment";
import { normalizeCommissionMembers, normalizeRowSignatures, signatureSnapshot, type BrakerageRowSignature } from "@/lib/brakerage-commission";
import { commissionSignDefaultTime } from "@/lib/brakerage-times";
import { pastDayOpen, type PastDaysPolicy } from "@/lib/journal-entry-scope";

export class BrakerageInputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const BRAKERAGE_JOURNAL_CODES = new Set(["finished_product", "perishable_rejection"]);

export function isBrakerageJournalCode(code: string | null | undefined): boolean {
  return typeof code === "string" && BRAKERAGE_JOURNAL_CODES.has(code);
}

/** Поля строки, которыми владеет сервер. */
export const SERVER_OWNED_ROW_KEYS = ["signatures", "sourceRowKey"] as const;

/**
 * Поля строки, которые пишет подпись члена комиссии (brakerage-signatures.ts):
 * готовая продукция — оценка, допуск, время бракеража и разрешения, вес,
 * примечание; скоропорт — оценка и примечание. Если строку подписали после
 * того, как страница её загрузила, эти поля берутся из базы: страница,
 * не принявшая свежие строки (несохранённые правки, обрыв живого
 * обновления), иначе возвращала бы в подписанную строку старые значения.
 */
export const SIGNING_OWNED_ROW_KEYS = [
  "organoleptic",
  "releaseAllowed",
  "rejectionTime",
  "releasePermissionTime",
  "portionWeight",
  "note",
  "organolepticResult",
] as const;

type RowLike = { id: string } & Record<string, unknown>;

/**
 * «Правка прошлых дней» спецрежима (2026-11-30): руководитель правит строку
 * прошлого дня целиком — и подписи комиссии (отметить/снять за любого члена
 * комиссии). Только для строк, чей день открыт окном спецрежима.
 */
export type ManualSignaturePolicy = {
  pastDays: PastDaysPolicy;
  todayKey: string;
  /** Документ: "finished_product" | "perishable_rejection" — от него дата строки. */
  templateCode: string;
  /** ISO-момент правки — `signedAt` новых подписей. */
  now: string;
  /** Строки, где руководитель правил подписи в этом сохранении (иначе — как обычно). */
  rowIds: ReadonlySet<string>;
};

/** День строки бракеража (`YYYY-MM-DD`): изготовление / поступление. */
export function brakerageRowDayKey(templateCode: string, row: Record<string, unknown>): string {
  const raw = templateCode === "finished_product" ? row.productionDateTime : row.arrivalDate;
  return typeof raw === "string" ? raw.slice(0, 10) : "";
}

/** Строку можно править целиком, включая подписи: её день в окне спецрежима. */
export function manualSignatureRowOpen(policy: ManualSignaturePolicy | null | undefined, row: Record<string, unknown>): boolean {
  if (!policy || typeof row.id !== "string" || !policy.rowIds.has(row.id)) return false;
  const day = brakerageRowDayKey(policy.templateCode, row);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && pastDayOpen(policy.pastDays, day, policy.todayKey);
}

/**
 * Подписи строки, выставленные руководителем: остаются только члены комиссии;
 * прежняя подпись члена сохраняется как была, новая — с методом "manual",
 * оценкой строки и временем «бракераж + 1 минута».
 */
export function manualRowSignatures(params: {
  incoming: unknown;
  stored: unknown;
  row: Record<string, unknown>;
  members: ReturnType<typeof normalizeCommissionMembers>;
  now: string;
}): BrakerageRowSignature[] {
  const storedByUser = new Map(normalizeRowSignatures(params.stored).map((item) => [item.userId, item]));
  const wanted = new Set(normalizeRowSignatures(params.incoming).map((item) => item.userId));
  // Время в журнале: бракераж + 1 минута; у скоропорта (нет времени
  // бракеража) — время поступления, а не сегодняшний момент правки.
  const arrival =
    typeof params.row.arrivalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.row.arrivalDate) &&
    typeof params.row.arrivalTime === "string" && /^\d{2}:\d{2}$/.test(params.row.arrivalTime)
      ? `${params.row.arrivalDate} ${params.row.arrivalTime}`
      : "";
  const journalAt = commissionSignDefaultTime(params.row as Parameters<typeof commissionSignDefaultTime>[0]) || arrival;
  const rawGrade = typeof params.row.organoleptic === "string" ? params.row.organoleptic : params.row.organolepticResult;
  const grade = typeof rawGrade === "string" ? rawGrade : "";
  const result: BrakerageRowSignature[] = [];
  for (const member of params.members) {
    if (!member.employeeId || !wanted.has(member.employeeId)) continue;
    const previous = storedByUser.get(member.employeeId);
    if (previous) {
      result.push(previous);
      continue;
    }
    result.push({
      userId: member.employeeId,
      name: member.employeeName,
      role: member.role,
      signedAt: params.now,
      ...(journalAt ? { journalAt } : {}),
      method: "manual",
      ...(grade ? { grade } : {}),
      note: "",
      snapshot: signatureSnapshot(params.row),
    });
  }
  return result;
}

function signatureKeys(value: unknown): Set<string> {
  const keys = new Set<string>();
  if (!Array.isArray(value)) return keys;
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { userId, signedAt } = item as { userId?: unknown; signedAt?: unknown };
    if (typeof userId === "string" && userId) keys.add(`${userId}|${typeof signedAt === "string" ? signedAt : ""}`);
  }
  return keys;
}

/** В базе есть подпись, которой не было в копии клиента: строку подписали после загрузки. */
export function signedSinceClientCopy(incoming: Record<string, unknown>, stored: Record<string, unknown> | undefined): boolean {
  if (!stored) return false;
  const seen = signatureKeys(incoming.signatures);
  for (const key of signatureKeys(stored.signatures)) {
    if (!seen.has(key)) return true;
  }
  return false;
}

function asRows(value: unknown): RowLike[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is RowLike =>
      Boolean(row) && typeof row === "object" && typeof (row as { id?: unknown }).id === "string"
  );
}

export function parseKnownRowIds(value: unknown): Set<string> | null {
  if (!Array.isArray(value)) return null;
  return new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 5000));
}

export function mergeBrakerageRows(params: {
  incoming: unknown;
  current: unknown;
  knownRowIds: ReadonlySet<string> | null;
  manualSignatures?: ManualSignaturePolicy | null;
  commissionMembers?: unknown;
}): RowLike[] {
  const incoming = asRows(params.incoming);
  const current = asRows(params.current);
  const members = normalizeCommissionMembers(params.commissionMembers);
  const currentById = new Map(current.map((row) => [row.id, row]));
  const incomingIds = new Set(incoming.map((row) => row.id));

  const merged = incoming.map((row) => {
    const stored = currentById.get(row.id);
    const next: RowLike = { ...row };
    // Прошлый день в окне спецрежима: подписи — как выставил руководитель
    // (и строка, и её прежний день должны быть в окне).
    if (
      params.manualSignatures &&
      members.length > 0 &&
      manualSignatureRowOpen(params.manualSignatures, row) &&
      (!stored || manualSignatureRowOpen(params.manualSignatures, stored))
    ) {
      next.signatures = manualRowSignatures({ incoming: row.signatures, stored: stored?.signatures, row, members, now: params.manualSignatures.now });
      if (stored?.sourceRowKey !== undefined) next.sourceRowKey = stored.sourceRowKey;
      else delete next.sourceRowKey;
      return next;
    }
    if (stored && signedSinceClientCopy(row, stored)) {
      for (const key of SIGNING_OWNED_ROW_KEYS) {
        if (stored[key] !== undefined) next[key] = stored[key];
      }
    }
    for (const key of SERVER_OWNED_ROW_KEYS) {
      if (stored && stored[key] !== undefined) next[key] = stored[key];
      else delete next[key];
    }
    return next;
  });

  if (params.knownRowIds) {
    for (const row of current) {
      if (incomingIds.has(row.id)) continue;
      if (params.knownRowIds.has(row.id)) continue; // клиент её видел и удалил
      merged.push(row);
    }
  }
  return merged;
}

/**
 * Ключи конфига, которыми владеет сервер. Состав комиссии пишет только окно
 * «Комиссия» (прямо в базу, `saveOrgCommission`); вкладка сайта, открытая до
 * смены состава, возвращала бы старый список при автосохранении.
 * `commissionEnabled` — метка «состав действует» (скоропорт): её ставит только
 * сервер; клиент не может ни включить комиссию сам, ни снять её.
 */
export const SERVER_OWNED_CONFIG_KEYS = ["commissionMembers", "commissionEnabled"] as const;

function withServerOwnedKeys(
  incoming: Record<string, unknown>,
  current: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...incoming };
  for (const key of SERVER_OWNED_CONFIG_KEYS) {
    if (current[key] !== undefined) next[key] = current[key];
    else delete next[key];
  }
  return next;
}

/** Конфиг с объединёнными строками (остальные ключи — как прислал клиент). */
export function mergeBrakerageConfig(params: {
  incoming: unknown;
  current: unknown;
  knownRowIds: ReadonlySet<string> | null;
  finishedProductActorId?: string;
  finishedProductCommissionMember?: boolean;
  /** Руководитель при включённой «Правке прошлых дней» — подписи прошлых строк. */
  manualSignatures?: ManualSignaturePolicy | null;
}): Record<string, unknown> {
  const incoming =
    params.incoming && typeof params.incoming === "object" && !Array.isArray(params.incoming)
      ? (params.incoming as Record<string, unknown>)
      : {};
  const current =
    params.current && typeof params.current === "object" && !Array.isArray(params.current)
      ? (params.current as Record<string, unknown>)
      : {};
  const guarded = withServerOwnedKeys(incoming, current);
  if (!Array.isArray(incoming.rows)) return guarded;
  if (params.finishedProductActorId) {
    const stored = new Map(asRows(current.rows).map(row => [row.id, row]));
    const members = normalizeCommissionMembers(current.commissionMembers);
    const isMember = params.finishedProductCommissionMember || members.some(member => member.employeeId === params.finishedProductActorId);
    for (const row of asRows(incoming.rows)) {
      if (isMember && !stored.has(row.id)) throw new BrakerageInputError("Члены комиссии оценивают блюда из списка. Добавление блюд доступно сотруднику, который ведёт журнал.", 403);
      // Оценку подписанной после загрузки строки возьмём из базы — старую не проверяем.
      if (!manualSignatureRowOpen(params.manualSignatures, row) && signedSinceClientCopy(row, stored.get(row.id))) continue;
      if (typeof row.organoleptic === "string" && row.organoleptic.trim() && row.organoleptic !== stored.get(row.id)?.organoleptic && brakerageCommentRequired(row.organoleptic) && !(typeof row.note === "string" && row.note.trim())) {
        throw new BrakerageInputError("Добавьте комментарий к оценке блюда");
      }
    }
  }
  const rows = mergeBrakerageRows({
    incoming: incoming.rows,
    current: current.rows,
    knownRowIds: params.knownRowIds,
    manualSignatures: params.manualSignatures,
    commissionMembers: current.commissionMembers,
  });
  return {
    ...guarded,
    rows: params.finishedProductActorId ? rows.map(row => {
      if (typeof row.organoleptic !== "string" || !row.organoleptic.trim()) return row;
      const assessment = aggregateBrakerageAssessment(normalizeRowSignatures(row.signatures), row.organoleptic);
      return { ...row, organoleptic: assessment.grade, releaseAllowed: assessment.releaseAllowed, ...(assessment.releaseAllowed === "no" ? { releasePermissionTime: "" } : {}) };
    }) : rows,
  };
}
