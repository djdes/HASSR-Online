/**
 * Открывается ли документ журнала по прямой ссылке (2026-12-17, вынесено из
 * страницы документа, чтобы проверять поведением): свой документ своей
 * организации, тот самый журнал, точка человека и доступ к журналу. Иначе —
 * «не найден», как чужой документ. Проверки идут по порядку и обрываются на
 * первой неудаче: чужой документ до проверок доступа не доходит.
 */
export async function journalDocumentVisible(input: {
  document: { organizationId: string; buildingId: string | null; template: { code: string } } | null;
  activeOrgId: string;
  resolvedCode: string;
  canSeePoint: (buildingId: string | null) => Promise<boolean>;
  canRead: (templateCode: string) => Promise<boolean>;
}): Promise<boolean> {
  const { document } = input;
  if (!document) return false;
  if (document.organizationId !== input.activeOrgId) return false;
  if (document.template.code !== input.resolvedCode) return false;
  if (!(await input.canSeePoint(document.buildingId))) return false;
  return input.canRead(document.template.code);
}
