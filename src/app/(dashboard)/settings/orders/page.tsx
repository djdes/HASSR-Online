import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/page-header";
import { formatDate, formatNumber, type Locale } from "@/i18n/locales";
import { getActiveOrgId, isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { loadClientOrders } from "@/lib/client-orders/orders.server";
import { db } from "@/lib/db";
import { canAdministerOrganization, canAdministerOrganizationDirectly } from "@/lib/role-access";
import { forbidden } from "next/navigation";

import { CancelOrderButton } from "./cancel-order-button";
import { ORDER_STATUS_TONE } from "@/lib/client-orders/status-tone";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await getTranslations("settingsUi.ordersPage");
  return { title: t("title") };
}

/**
 * Настройки → «Заказы» (2026-12-11): подписка и услуги одним списком —
 * что заказано, сколько списано с баланса, сколько по счёту, статус.
 * Счёт PDF, УПД и отмена заказа «Ждёт оплаты» — здесь же. «Администратору»
 * (этап 3, AC16).
 */
export default async function ClientOrdersPage() {
  const t = await getTranslations("settingsUi.ordersPage");
  const locale = (await getLocale()) as Locale;
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  const [rows, org] = await Promise.all([
    loadClientOrders({ organizationId, take: 200 }),
    db.organization.findUnique({ where: { id: organizationId }, select: { balanceRub: true } }),
  ]);
  // Отмена заказа — как у API отмены: «Администратор» без партнёра (его
  // отклоняет partner-guard) и не ROOT в «Войти» (этап 3, AC17).
  const canCancel = canAdministerOrganizationDirectly(session.user) && !isImpersonating(session);
  // Счёт и закрывающие PDF — как у их API: «Администратор» напрямую, не партнёр.
  const canDocs = canAdministerOrganizationDirectly(session.user);
  const rub = (value: number) => `${formatNumber(locale, value)} ₽`;

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} description={t("description")} />

      <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#6f7282]">
        <span>
          {t("balanceLine", { amount: rub(org?.balanceRub ?? 0) })}{" "}
          <Link href="/settings/balance" className="font-medium text-[#3848c7] hover:underline">
            {t("toBalance")}
          </Link>
        </span>
        <span aria-hidden>·</span>
        <Link href="/settings/services" className="font-medium text-[#3848c7] hover:underline">
          {t("orderService")}
        </Link>
        <span aria-hidden>·</span>
        <Link href="/settings/subscription" className="font-medium text-[#3848c7] hover:underline">
          {t("orderPlan")}
        </Link>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-14 text-center text-[14px] text-[#6f7282]">
          {t("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-[#ececf4] bg-white">
          <table className="w-full min-w-[860px] text-[14px]" data-testid="client-orders">
            <thead className="bg-[#fafbff] text-[13px] text-[#6f7282]">
              <tr>
                <th className="px-4 py-3 text-left font-medium">{t("colOrder")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("colWhat")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("colTotal")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("colFromBalance")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("colInvoice")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("colStatus")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("colDocs")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-[#ececf4] align-top" data-order-row={row.key}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#0b1024]">{row.orderId ? `№ ${row.orderId}` : t("request")}</div>
                    <div className="text-[12px] text-[#6f7282]">{formatDate(locale, row.createdAt, "Europe/Moscow")}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#9b9fb3]">
                      {row.kind === "service" ? t("kindService") : t("kindSubscription")}
                    </div>
                    <div className="text-[#0b1024]">{row.title}</div>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{row.totalRub === null ? "—" : rub(row.totalRub)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{row.fromBalanceRub > 0 ? rub(row.fromBalanceRub) : "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{row.toInvoiceRub > 0 ? rub(row.toInvoiceRub) : "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium ${ORDER_STATUS_TONE[row.status]}`}>
                      {t(`status.${row.status}`)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1 text-[13px]">
                      {canDocs && row.orderId && row.hasInvoice && row.status !== "cancelled" ? (
                        <a href={`/api/payments/invoice/${row.orderId}/pdf`} target="_blank" rel="noopener" className="font-medium text-[#3848c7] hover:underline">
                          {t("invoicePdf")}
                        </a>
                      ) : null}
                      {canDocs && row.orderId && (row.status === "paid" || row.status === "done") && row.toInvoiceRub > 0 ? (
                        <a href={`/api/closing-documents/${row.orderId}/pdf`} target="_blank" rel="noopener" className="font-medium text-[#3848c7] hover:underline">
                          {t("closingPdf")}
                        </a>
                      ) : null}
                      {row.orderId && row.status === "awaiting" && canCancel ? <CancelOrderButton orderId={row.orderId} /> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
