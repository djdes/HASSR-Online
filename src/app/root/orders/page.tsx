import Link from "next/link";
import { ClipboardList } from "lucide-react";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { requireRoot } from "@/lib/auth-helpers";
import { CLIENT_ORDER_STATUSES, type ClientOrderKind, type ClientOrderStatus } from "@/lib/client-orders/core";
import { loadClientOrders } from "@/lib/client-orders/orders.server";
import { db } from "@/lib/db";

import { ORDER_STATUS_TONE } from "@/lib/client-orders/status-tone";
import { InvoiceActions } from "../organizations/[id]/invoice-actions";
import { MarkDoneButton, PriceRequestButton } from "./order-actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = { title: "Заказы" };

const STATUS_LABEL: Record<ClientOrderStatus, string> = {
  quote: "Ждёт расчёта",
  awaiting: "Ждёт оплаты",
  paid: "Оплачен",
  done: "Выполнен",
  cancelled: "Отменён",
  refunded: "Возврат",
};

const KIND_LABEL: Record<ClientOrderKind, string> = { subscription: "Подписка", service: "Услуга" };

function pick<T extends string>(value: string | string[] | undefined, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

/**
 * Заказы всех клиентов (2026-12-11): подписка и услуги — заявка, списание
 * с баланса и счёт на остаток одним заказом. «Оплата поступила», «Выполнен»,
 * «Отменить» и цена для заявок «Ждёт расчёта» — здесь.
 */
export default async function RootOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string | string[]; status?: string | string[]; q?: string | string[] }>;
}) {
  await requireRoot();
  const params = await searchParams;
  const kind = pick(params.kind, ["subscription", "service"] as const);
  const status = pick(params.status, CLIENT_ORDER_STATUSES);
  const q = typeof params.q === "string" ? params.q.trim().replace(/^№\s*/, "") : "";
  const orderId = /^\d{1,9}$/.test(q) ? Number(q) : null;
  const rows = await loadClientOrders({ kind, status, orderId, take: 300 });
  const orgIds = [...new Set(rows.map((row) => row.organizationId).filter((id): id is string => Boolean(id)))];
  const balances = orgIds.length
    ? new Map((await db.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, balanceRub: true } })).map((o) => [o.id, o.balanceRub]))
    : new Map<string, number>();
  const counts = {
    quote: rows.filter((row) => row.status === "quote").length,
    awaiting: rows.filter((row) => row.status === "awaiting").length,
    paid: rows.filter((row) => row.status === "paid" && row.kind === "service").length,
  };

  const link = (next: { kind?: string | null; status?: string | null }) => {
    const search = new URLSearchParams();
    const k = next.kind === undefined ? kind : next.kind;
    const s = next.status === undefined ? status : next.status;
    if (k) search.set("kind", k);
    if (s) search.set("status", s);
    const query = search.toString();
    return query ? `/root/orders?${query}` : "/root/orders";
  };
  const chip = (active: boolean) =>
    `inline-flex h-9 items-center rounded-full border px-3.5 text-[13px] font-medium ${
      active ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]" : "border-[#dcdfed] bg-white text-[#3c4053] hover:border-[#5566f6]"
    }`;

  return (
    <DomainMessagesBoundary namespaces={["rootOrganizationManagement"]}>
      <div className="mx-auto max-w-[1200px] space-y-6">
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <ClipboardList className="size-5" />
          </span>
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">Заказы</h1>
            <p className="mt-1 max-w-[820px] text-[14px] leading-relaxed text-[#6f7282]">
              Подписка и услуги клиентов: заявка, списание с баланса и счёт на остаток — одним заказом. Номер заказа = номер
              счёта. Деньги по счёту проходят через баланс: «+ пополнение по счёту» и «− оплата заказа». Ждут расчёта:{" "}
              {counts.quote}, ждут оплаты: {counts.awaiting}, услуги в работе: {counts.paid}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={link({ kind: null })} className={chip(!kind)}>
            Все
          </Link>
          <Link href={link({ kind: "service" })} className={chip(kind === "service")}>
            Услуги
          </Link>
          <Link href={link({ kind: "subscription" })} className={chip(kind === "subscription")}>
            Подписка
          </Link>
          <span className="mx-1 h-5 w-px bg-[#dcdfed]" aria-hidden />
          <Link href={link({ status: null })} className={chip(!status)}>
            Любой статус
          </Link>
          {CLIENT_ORDER_STATUSES.map((value) => (
            <Link key={value} href={link({ status: value })} className={chip(status === value)}>
              {STATUS_LABEL[value]}
            </Link>
          ))}
          <form action="/root/orders" className="ml-auto flex items-center gap-2">
            {kind ? <input type="hidden" name="kind" value={kind} /> : null}
            <input
              name="q"
              defaultValue={q}
              placeholder="№ заказа"
              className="h-9 w-[140px] rounded-full border border-[#dcdfed] bg-white px-3.5 text-[13px] focus:border-[#5566f6] focus:outline-none"
            />
          </form>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-14 text-center text-[14px] text-[#6f7282]">
            Заказов с такими условиями нет.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#ececf4] bg-white">
            <table className="w-full min-w-[1080px] text-[14px]" data-testid="root-orders">
              <thead className="bg-[#fafbff] text-[13px] text-[#6f7282]">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Заказ</th>
                  <th className="px-4 py-3 text-left font-medium">Клиент</th>
                  <th className="px-4 py-3 text-left font-medium">Что заказано</th>
                  <th className="px-4 py-3 text-right font-medium">Сумма</th>
                  <th className="px-4 py-3 text-right font-medium">С баланса</th>
                  <th className="px-4 py-3 text-right font-medium">По счёту</th>
                  <th className="px-4 py-3 text-left font-medium">Статус</th>
                  <th className="px-4 py-3 text-left font-medium">Действия</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-t border-[#ececf4] align-top">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#0b1024]">{row.orderId ? `№ ${row.orderId}` : "Заявка"}</div>
                      <div className="text-[12px] text-[#6f7282]">{row.createdAt.toLocaleDateString("ru-RU")}</div>
                      <div className="text-[12px] text-[#9b9fb3]">{row.createdByStaff ? "оформил сотрудник" : "оформил клиент"}</div>
                    </td>
                    <td className="px-4 py-3">
                      {row.organizationId ? (
                        <Link href={`/root/organizations/${row.organizationId}`} className="font-medium text-[#3848c7] hover:underline">
                          {row.organizationName ?? row.organizationId}
                        </Link>
                      ) : (
                        <span>{row.organizationName ?? "—"}</span>
                      )}
                      {row.organizationId ? (
                        <div className="text-[12px] text-[#6f7282]">баланс {rub(balances.get(row.organizationId) ?? 0)}</div>
                      ) : null}
                      {row.contact ? <div className="text-[12px] text-[#6f7282]">{row.contact}</div> : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#9b9fb3]">{KIND_LABEL[row.kind]}</div>
                      <div className="text-[#0b1024]">{row.title}</div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.totalRub === null ? "—" : rub(row.totalRub)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.fromBalanceRub > 0 ? rub(row.fromBalanceRub) : "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.toInvoiceRub > 0 ? rub(row.toInvoiceRub) : "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium ${ORDER_STATUS_TONE[row.status]}`}>
                        {STATUS_LABEL[row.status]}
                      </span>
                      {row.paidAt && row.status !== "awaiting" ? (
                        <div className="mt-1 text-[12px] text-[#6f7282]">оплачен {row.paidAt.toLocaleDateString("ru-RU")}</div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1.5 text-[13px]">
                        {row.status === "quote" && row.requestId && row.organizationId ? (
                          <PriceRequestButton
                            requestId={row.requestId}
                            organizationId={row.organizationId}
                            title={row.title}
                            balanceRub={balances.get(row.organizationId) ?? 0}
                          />
                        ) : null}
                        {row.status === "quote" && !row.organizationId ? (
                          <span className="text-[12px] text-[#9b9fb3]">заявка с сайта — заведите клиента</span>
                        ) : null}
                        {row.orderId && row.hasInvoice && (row.status === "awaiting" || row.status === "paid" || row.status === "done") ? (
                          <InvoiceActions
                            orderId={row.orderId}
                            amountRub={row.toInvoiceRub}
                            organizationName={row.organizationName ?? ""}
                            pending={row.status === "awaiting"}
                            purpose={row.kind === "service" ? "service" : "subscription"}
                          />
                        ) : null}
                        {row.orderId && row.kind === "service" && row.status === "paid" ? <MarkDoneButton orderId={row.orderId} /> : null}
                        {row.orderId && (row.status === "paid" || row.status === "done") && row.toInvoiceRub > 0 ? (
                          <a href={`/api/closing-documents/${row.orderId}/pdf`} target="_blank" rel="noopener" className="font-medium text-[#3848c7] hover:underline">
                            УПД
                          </a>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DomainMessagesBoundary>
  );
}
