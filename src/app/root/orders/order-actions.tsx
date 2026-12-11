"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { splitOrderPayment } from "@/lib/client-orders/core";
import { serviceLineTotals } from "@/lib/invoices/service-line";

const FIELD =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

/** «Выполнен» у оплаченной услуги. */
export function MarkDoneButton({ orderId }: { orderId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const response = await fetch(`/api/root/orders/${orderId}/done`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? "Не удалось отметить");
      toast.success(`Заказ № ${orderId} выполнен`);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось отметить");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      data-testid={`order-done-${orderId}`}
      className="inline-flex h-8 items-center rounded-xl bg-[#137a3d] px-3 text-[13px] font-medium text-white hover:bg-[#0f6632] disabled:opacity-60"
    >
      {busy ? "…" : "Выполнен"}
    </button>
  );
}

/**
 * «Выставить» у заявки «Ждёт расчёта»: цена, скидка и галочка «Списать с
 * баланса» (по умолчанию стоит) — заявка становится заказом.
 */
export function PriceRequestButton({
  requestId,
  organizationId,
  title: initialTitle,
  balanceRub,
}: {
  requestId: string;
  organizationId: string;
  title: string;
  balanceRub: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [price, setPrice] = useState("");
  const [discount, setDiscount] = useState("");
  const [useBalance, setUseBalance] = useState(true);

  const priceRub = Number(price.replace(/\s/g, "").replace(",", ".")) || 0;
  const discountRub = Number(discount.replace(/\s/g, "").replace(",", ".")) || 0;
  const totals = serviceLineTotals({ qty: 1, priceRub, discountPercent: 0, discountRub });
  const split = splitOrderPayment({ totalRub: totals.sumRub, balanceRub, useBalance });

  async function submit() {
    if (title.trim().length < 3 || priceRub <= 0) {
      toast.error("Укажите наименование и цену");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/invoices/service`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          qty: 1,
          unit: "усл. ед.",
          priceRub,
          discountPercent: 0,
          discountRub,
          useBalance: useBalance && balanceRub > 0,
          serviceRequestId: requestId,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { error?: string; orderId?: number; paid?: boolean; amountRub?: number; pdfUrl?: string }
        | null;
      if (!response.ok || !data?.orderId) throw new Error(data?.error ?? "Не удалось оформить заказ");
      toast.success(data.paid ? `Заказ № ${data.orderId} оплачен с баланса` : `Заказ № ${data.orderId}: счёт на ${rub(data.amountRub ?? 0)}`);
      if (!data.paid && data.pdfUrl) window.open(data.pdfUrl, "_blank", "noopener");
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось оформить заказ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid={`request-price-${requestId}`}
        className="inline-flex h-8 items-center rounded-xl bg-[#5566f6] px-3 text-[13px] font-medium text-white hover:bg-[#4a5bf0]"
      >
        Выставить
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={submit}
        variant="info"
        title="Заказ по заявке"
        description="Цена, скидка и откуда платить. Заявка станет заказом в разделе клиента «Заказы»."
        bullets={[
          ...(split.fromBalanceRub > 0 ? [{ label: `С баланса — ${rub(split.fromBalanceRub)}` }] : []),
          ...(split.toInvoiceRub > 0 ? [{ label: `Счёт на ${rub(split.toInvoiceRub)} — клиенту на почту` }] : []),
          ...(totals.sumRub > 0 && split.toInvoiceRub === 0 ? [{ label: "Счёта не будет: заказ сразу оплачен" }] : []),
        ]}
        confirmLabel={busy ? "Оформляем…" : split.toInvoiceRub > 0 || totals.sumRub === 0 ? "Выставить счёт" : "Оплатить с баланса"}
        confirmDisabled={busy}
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-[#3c4053]">Наименование</span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} className={FIELD} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium text-[#3c4053]">Цена, ₽</span>
              <input inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} className={FIELD} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium text-[#3c4053]">Скидка, ₽</span>
              <input inputMode="decimal" value={discount} onChange={(event) => setDiscount(event.target.value)} className={FIELD} />
            </label>
          </div>
          <div className="text-[13px] text-[#3c4053]">
            К оплате: <span className="font-semibold">{rub(totals.sumRub)}</span>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#dcdfed] bg-[#fafbff] p-3 text-[13px] text-[#3c4053]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-[#5566f6]"
              checked={useBalance}
              disabled={balanceRub <= 0}
              onChange={(event) => setUseBalance(event.target.checked)}
            />
            <span>
              <span className="font-medium text-[#0b1024]">Списать с баланса</span>
              <span className="block text-[#6f7282]">На балансе клиента {rub(balanceRub)}. Не хватит — на остаток выставится счёт.</span>
            </span>
          </label>
        </div>
      </ConfirmDialog>
    </>
  );
}
