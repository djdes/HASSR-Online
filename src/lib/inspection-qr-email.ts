import { db } from "@/lib/db";
import { sendRawEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/html-escape";
import { inspectorTokenVisible } from "@/lib/inspector-point";
import { inspectorQrUrl } from "@/lib/inspector-qr-service";
import { hashInspectorToken } from "@/lib/inspector-tokens";
import { INSPECTOR_QR_OPEN_PERIOD_TO, deriveInspectorQrToken } from "@/lib/inspector-qr";
import { translatorFor } from "@/i18n/translator";
import type { Locale } from "@/i18n/locales";

type MailToken = {
  id: string;
  buildingId: string | null;
  organization: { name: string };
  building: { name: string } | null;
};

type Dependencies = {
  findToken: (id: string, organizationId: string) => Promise<MailToken | null>;
  deliver: typeof sendRawEmail;
};

const dependencies: Dependencies = {
  findToken: (id, organizationId) => db.inspectorToken.findFirst({
    where: { id, organizationId, tokenHash: hashInspectorToken(deriveInspectorQrToken(id)), revokedAt: null, expiresAt: { gt: new Date() }, periodTo: INSPECTOR_QR_OPEN_PERIOD_TO },
    select: { id: true, buildingId: true, organization: { select: { name: true } }, building: { select: { name: true } } },
  }),
  deliver: sendRawEmail,
};

/** The recipient gets the same bearer link as the displayed QR; never accept a client URL. */
export async function sendInspectionQrEmail(input: {
  tokenId: string;
  organizationId: string;
  pointScope: readonly string[] | null;
  to: string;
  locale: Locale;
}, deps: Dependencies = dependencies): Promise<{ ok: true } | { ok: false; code: "NOT_FOUND" | "DELIVERY_FAILED" }> {
  const token = await deps.findToken(input.tokenId, input.organizationId);
  if (!token || !inspectorTokenVisible(input.pointScope, token.buildingId)) return { ok: false, code: "NOT_FOUND" };
  const t = await translatorFor(input.locale);
  const name = [token.organization.name, token.building?.name].filter(Boolean).join(" / ");
  const url = inspectorQrUrl(token.id);
  const body = t("inspectionDay.qrEmailBody", { name });
  try {
    const sent = await deps.deliver(input.to, t("inspectionDay.qrEmailSubject", { name: token.organization.name }),
      `<p>${escapeHtml(body)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(t("inspectionDay.qrEmailOpen"))}</a></p>`,
      { sensitive: true, text: `${body}\n\n${url}` });
    return sent ? { ok: true } : { ok: false, code: "DELIVERY_FAILED" };
  } catch {
    return { ok: false, code: "DELIVERY_FAILED" };
  }
}
