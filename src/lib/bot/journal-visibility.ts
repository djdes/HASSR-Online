/**
 * Which journals the bot offers a person (2026-12-16): only those they can
 * read (`getAllowedJournalCodes`, null — all) and that are not switched off
 * for the organization or their points. Prisma `where` fragment for
 * `journalTemplate`.
 */
export function botJournalWhere(
  allowed: string[] | null,
  disabled: string[]
): { code?: { in: string[] }; NOT?: { code: { in: string[] } } } {
  return {
    ...(allowed ? { code: { in: allowed } } : {}),
    ...(disabled.length > 0 ? { NOT: { code: { in: disabled } } } : {}),
  };
}
