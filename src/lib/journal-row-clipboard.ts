/**
 * «Скопированные строки» журнала — общий буфер для кнопок «Копировать» и
 * «Вставить» в документах журналов.
 *
 * ПОЧЕМУ свой буфер, а не системный: строка журнала — это объект (сырьё,
 * партия, ответственный, связь с партией склада), а не текст. Буфер живёт
 * в localStorage по коду журнала: скопированное в ноябрьском документе
 * вставляется в декабрьский, переживает перезагрузку и видно во всех
 * вкладках. Строки другого журнала сюда не попадают — ключ по коду.
 *
 * Функции чистые: хранилище передаётся аргументом, время — тоже.
 */

export const ROW_CLIPBOARD_VERSION = 1;
export const ROW_CLIPBOARD_MAX_ROWS = 200;
/** Событие в этой вкладке: `storage` приходит только в другие вкладки. */
export const ROW_CLIPBOARD_EVENT = "wesetup:row-clipboard";

const KEY_PREFIX = "wesetup:journal-row-clipboard:";

export type RowClipboard<T = unknown> = {
  version: typeof ROW_CLIPBOARD_VERSION;
  journalCode: string;
  rows: T[];
  /** ISO-время копирования. */
  copiedAt: string;
  /** Документ, из которого скопировали. */
  sourceDocumentId: string | null;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function rowClipboardKey(journalCode: string): string {
  return `${KEY_PREFIX}${journalCode}`;
}

export function buildRowClipboard<T>(input: {
  journalCode: string;
  rows: readonly T[];
  now: Date;
  sourceDocumentId?: string | null;
}): RowClipboard<T> {
  return {
    version: ROW_CLIPBOARD_VERSION,
    journalCode: input.journalCode,
    rows: input.rows.slice(0, ROW_CLIPBOARD_MAX_ROWS),
    copiedAt: input.now.toISOString(),
    sourceDocumentId: input.sourceDocumentId ?? null,
  };
}

/**
 * Разбор сохранённого буфера. `parseRow` нормализует строку журнала и
 * возвращает null для негодной — такие строки отбрасываются. Чужой
 * журнал, другая версия, мусор или пустой список — null.
 */
export function parseRowClipboard<T>(
  raw: string | null,
  journalCode: string,
  parseRow: (value: unknown) => T | null
): RowClipboard<T> | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== ROW_CLIPBOARD_VERSION) return null;
  if (record.journalCode !== journalCode) return null;
  if (!Array.isArray(record.rows)) return null;
  const rows: T[] = [];
  for (const item of record.rows.slice(0, ROW_CLIPBOARD_MAX_ROWS)) {
    let parsed: T | null = null;
    try {
      parsed = parseRow(item);
    } catch {
      parsed = null;
    }
    if (parsed !== null) rows.push(parsed);
  }
  if (rows.length === 0) return null;
  return {
    version: ROW_CLIPBOARD_VERSION,
    journalCode,
    rows,
    copiedAt: typeof record.copiedAt === "string" ? record.copiedAt : "",
    sourceDocumentId:
      typeof record.sourceDocumentId === "string" && record.sourceDocumentId
        ? record.sourceDocumentId
        : null,
  };
}

/** Записать буфер. false — хранилище недоступно или переполнено. */
export function writeRowClipboard<T>(storage: StorageLike, clipboard: RowClipboard<T>): boolean {
  try {
    storage.setItem(rowClipboardKey(clipboard.journalCode), JSON.stringify(clipboard));
    return true;
  } catch {
    return false;
  }
}

export function readRowClipboard<T>(
  storage: StorageLike,
  journalCode: string,
  parseRow: (value: unknown) => T | null
): RowClipboard<T> | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(rowClipboardKey(journalCode));
  } catch {
    return null;
  }
  return parseRowClipboard(raw, journalCode, parseRow);
}

export function clearRowClipboard(storage: StorageLike, journalCode: string): void {
  try {
    storage.removeItem(rowClipboardKey(journalCode));
  } catch {
    /* хранилище недоступно — забывать нечего */
  }
}

/** Строки в порядке таблицы, а не в порядке, в котором ставили галочки. */
export function pickRowsInTableOrder<T extends { id: string }>(
  rows: readonly T[],
  selectedIds: readonly string[]
): T[] {
  const selected = new Set(selectedIds);
  return rows.filter((row) => selected.has(row.id));
}

export type RowClipboardShortcut = "copy" | "paste" | null;

/**
 * Что делает нажатие: Ctrl/⌘+C — копировать выделенные строки,
 * Ctrl/⌘+V — вставить. По `code`, а не `key`: в русской раскладке `key`
 * у этих клавиш «с» и «м». В полях ввода, при выделенном мышью тексте и
 * при открытом окне клавиши работают как обычно.
 */
export function resolveRowClipboardShortcut(input: {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Фокус в поле ввода / редактируемом элементе. */
  inEditable: boolean;
  /** Мышью выделен текст на странице. */
  hasTextSelection: boolean;
  /** Открыто модальное окно. */
  dialogOpen: boolean;
  canCopy: boolean;
  canPaste: boolean;
}): RowClipboardShortcut {
  if (!(input.ctrlKey || input.metaKey) || input.altKey || input.shiftKey) return null;
  if (input.inEditable || input.dialogOpen) return null;
  if (input.code === "KeyC") {
    if (input.hasTextSelection) return null;
    return input.canCopy ? "copy" : null;
  }
  if (input.code === "KeyV") return input.canPaste ? "paste" : null;
  return null;
}
