import { createPpeIssuanceRow, type PpeIssuanceRow } from "@/lib/ppe-issuance-document";
import { isForeignEmployee, pasteRecord, pasteText } from "@/lib/journal-row-paste";

export function parsePpeIssuanceClipboardRow(value: unknown): PpeIssuanceRow | null {
  const record = pasteRecord(value);
  if (!record) return null;
  const count = (item: unknown) => {
    const value = typeof item === "number" || typeof item === "string" ? Number(item) : 0;
    return Number.isFinite(value) && value >= 0 ? value : 0;
  };
  return createPpeIssuanceRow({
    id: pasteText(record.id) || undefined,
    issueDate: pasteText(record.issueDate),
    maskCount: count(record.maskCount),
    gloveCount: count(record.gloveCount),
    shoePairsCount: count(record.shoePairsCount),
    clothingSetsCount: count(record.clothingSetsCount),
    capCount: count(record.capCount),
    recipientUserId: pasteText(record.recipientUserId),
    recipientTitle: pasteText(record.recipientTitle),
    recipientName: pasteText(record.recipientName),
    issuerUserId: pasteText(record.issuerUserId),
    issuerTitle: pasteText(record.issuerTitle),
    issuerName: pasteText(record.issuerName),
  });
}

export type PpeIssuer = { issuerUserId: string; issuerTitle: string; issuerName: string };

/**
 * Та же выдача СИЗ другим днём: кому и сколько — из копии, дата — из
 * окна. Выдавший, которого нет среди сотрудников документа, меняется на
 * выдающего по умолчанию.
 */
export function buildPastedPpeIssuanceRows(input: {
  source: readonly PpeIssuanceRow[];
  indexes: readonly number[];
  date: string;
  employeeIds: ReadonlySet<string>;
  fallbackIssuer: PpeIssuer;
}): PpeIssuanceRow[] {
  const rows: PpeIssuanceRow[] = [];
  for (const index of input.indexes) {
    const source = input.source[index];
    if (!source) continue;
    const issuer = isForeignEmployee(source.issuerUserId, input.employeeIds)
      ? input.fallbackIssuer
      : { issuerUserId: source.issuerUserId, issuerTitle: source.issuerTitle, issuerName: source.issuerName };
    rows.push(createPpeIssuanceRow({ ...source, id: undefined, issueDate: input.date, ...issuer }));
  }
  return rows;
}
