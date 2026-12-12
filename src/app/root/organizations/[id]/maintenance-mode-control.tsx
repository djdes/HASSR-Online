"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, Loader2, Wrench } from "lucide-react";
import { toast } from "sonner";

/**
 * «Активировать режим работ» в карточке клиента: пока галочка стоит, все
 * сотрудники организации (кабинет, мини-приложение, QR на всех объектах)
 * видят «Идёт настройка аккаунта» и телефон. «Войти как» работает как обычно.
 */
export function MaintenanceModeControl({
  organizationId,
  initialEnabled,
  canEdit,
}: {
  organizationId: string;
  initialEnabled: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [busy, setBusy] = useState(false);

  async function save(next: boolean) {
    setEnabled(next);
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${encodeURIComponent(organizationId)}/maintenance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? "Не удалось сохранить");
      toast.success(next ? "Режим работ включён — сотрудники видят «Идёт настройка аккаунта»" : "Режим работ выключен — кабинет открыт");
      router.refresh();
    } catch (error) {
      setEnabled(!next);
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <label
      data-maintenance-control
      data-enabled={enabled ? "" : undefined}
      className={`flex items-start gap-3 rounded-3xl border p-4 transition-colors duration-150 md:p-5 ${
        enabled ? "border-[#f5c26b] bg-[#fff8eb]" : "border-[#ececf4] bg-white"
      } ${canEdit ? "cursor-pointer" : "cursor-default"}`}
    >
      <input
        type="checkbox"
        checked={enabled}
        disabled={!canEdit || busy}
        onChange={(event) => void save(event.target.checked)}
        className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[#5566f6] disabled:cursor-not-allowed"
      />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-[#0b1024]">
          <Wrench className={`size-4 ${enabled ? "text-[#b25e00]" : "text-[#5566f6]"}`} />
          Активировать режим работ
          {enabled ? (
            <span className="rounded-full bg-[#ffe7bf] px-2 py-0.5 text-[11.5px] font-medium text-[#7a4a00]">Включён</span>
          ) : null}
          {busy ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : null}
        </span>
        <span className="mt-1 block text-[13px] leading-[1.5] text-[#6f7282]">
          Все сотрудники организации — при входе в кабинет, в мини-приложении и при сканировании QR на любом объекте —
          увидят: «Уважаемый(ая) Имя Отчество! В данный момент ведётся настройка вашего аккаунта…» и наш телефон.
          Вы под «Войти как» работаете в кабинете как обычно.
        </span>
        <Link
          href={`/root/organizations/${encodeURIComponent(organizationId)}/maintenance-preview`}
          onClick={(event) => event.stopPropagation()}
          className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#3848c7] hover:underline"
        >
          <Eye className="size-3.5" />
          Как видит клиент
        </Link>
      </span>
    </label>
  );
}
