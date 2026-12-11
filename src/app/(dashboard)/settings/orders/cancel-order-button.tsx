"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** «Отменить» у заказа «Ждёт оплаты»: счёт аннулируется, списанное — на баланс. */
export function CancelOrderButton({ orderId }: { orderId: number }) {
  const t = useTranslations("settingsUi.ordersPage");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    try {
      const response = await fetch(`/api/client-orders/${orderId}/cancel`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? t("cancelFailed"));
      toast.success(t("cancelled", { id: String(orderId) }));
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("cancelFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid={`order-cancel-${orderId}`}
        className="font-medium text-[#b42318] hover:underline"
      >
        {t("cancel")}
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={cancel}
        variant="warn"
        title={t("cancelTitle", { id: String(orderId) })}
        bullets={[{ label: t("cancelBulletInvoice") }, { label: t("cancelBulletBalance") }]}
        confirmLabel={busy ? t("cancelling") : t("cancel")}
        confirmDisabled={busy}
      />
    </>
  );
}
