/** Immutable row operations shared by the employee and position access matrices. */
export type AccessMatrix = Map<string, Set<string>>;

export const POSITION_PRESET_KEYWORDS = {
  cleaning: ["уборщ", "клинер"],
  temperature: ["повар", "шеф", "кух"],
  health: [],
  receiving: ["товаровед", "кладов", "снабж"],
} as const;

export function positionPresetMatches(id: keyof typeof POSITION_PRESET_KEYWORDS, positionName: string): boolean {
  if (id === "health") return true;
  const normalized = positionName.toLocaleLowerCase("ru-RU");
  return POSITION_PRESET_KEYWORDS[id].some((keyword) => normalized.includes(keyword));
}

export function toggleMatrixGrant(matrix: AccessMatrix, rowId: string, templateCode: string): AccessMatrix {
  const next = new Map(matrix);
  const row = new Set(next.get(rowId) ?? []);
  if (row.has(templateCode)) row.delete(templateCode);
  else row.add(templateCode);
  next.set(rowId, row);
  return next;
}

export function setMatrixRow(matrix: AccessMatrix, rowId: string, codes: Iterable<string>, granted: boolean): AccessMatrix {
  const next = new Map(matrix);
  next.set(rowId, granted ? new Set(codes) : new Set());
  return next;
}

export function changedMatrixRows(base: AccessMatrix, current: AccessMatrix): Set<string> {
  const changed = new Set<string>();
  for (const [rowId, row] of current) {
    const original = base.get(rowId) ?? new Set<string>();
    if (row.size !== original.size || [...row].some((code) => !original.has(code))) changed.add(rowId);
  }
  return changed;
}

export function matrixRowCodes(matrix: AccessMatrix, rowId: string): string[] {
  return [...(matrix.get(rowId) ?? [])];
}

/**
 * Изменённые строки матрицы должностей (2026-12-16): поменяли «Авто» — или,
 * у строки без «Авто», ячейки. У «авто»-строки ячейки заперты и не в счёт.
 */
export function changedPositionRows(
  base: AccessMatrix,
  current: AccessMatrix,
  autoBase: ReadonlyMap<string, boolean>,
  autoCurrent: ReadonlyMap<string, boolean>
): Set<string> {
  const changed = new Set<string>();
  const cells = changedMatrixRows(base, current);
  for (const rowId of new Set([...current.keys(), ...autoCurrent.keys()])) {
    const auto = autoCurrent.get(rowId) === true;
    if (auto !== (autoBase.get(rowId) === true)) changed.add(rowId);
    else if (!auto && cells.has(rowId)) changed.add(rowId);
  }
  return changed;
}

export type PositionMatrixRowSave = { journalsAuto: true } | { journalsAuto: false; templateCodes: string[] };

/** Тело PUT строки должности: «Авто» или список; пустой список без «Авто» — `null`, сохранять нельзя. */
export function positionMatrixRowSave(auto: boolean, codes: readonly string[]): PositionMatrixRowSave | null {
  if (auto) return { journalsAuto: true };
  return codes.length > 0 ? { journalsAuto: false, templateCodes: [...codes] } : null;
}

/**
 * Журналы, которые матрица отмечает разом («Авто» выключили, «Все»):
 * только включённые в организации (2026-12-17) — выключенные никто не видит.
 */
export function matrixSelectableCodes(catalog: readonly { code: string; disabled?: boolean }[]): string[] {
  return catalog.filter((item) => item.disabled !== true).map((item) => item.code);
}

/**
 * «Все» и выключенное «Авто» в строке матрицы (ревью 2026-12-17): отмечаются
 * включённые журналы, а выключенные, что уже были у должности, остаются —
 * иначе сохранение молча сняло бы их.
 */
export function matrixRowWithAll(
  current: ReadonlySet<string> | undefined,
  catalog: readonly { code: string; disabled?: boolean }[]
): string[] {
  return [...new Set([...(current ?? []), ...matrixSelectableCodes(catalog)])];
}

/** Кнопка строки — «Снять», когда видны включённые журналы и все они отмечены. */
export function matrixRowAllOn(
  row: ReadonlySet<string>,
  visibleCatalog: readonly { code: string; disabled?: boolean }[]
): boolean {
  const codes = matrixSelectableCodes(visibleCatalog);
  return codes.length > 0 && codes.every((code) => row.has(code));
}
