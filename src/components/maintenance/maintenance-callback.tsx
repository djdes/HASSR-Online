"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, PhoneCall } from "lucide-react";

/**
 * «Перезвоните мне» на экране режима работ: задача менеджеру в CRM
 * (`/api/maintenance/callback`). Номер берётся из профиля; если его нет —
 * появляется поле для телефона.
 */
export function MaintenanceCallback({
  organizationId,
  channel,
  preview = false,
}: {
  organizationId: string;
  channel: "cabinet" | "mini" | "qr";
  /** Предпросмотр в панели платформы: кнопка видна, но ничего не отправляет. */
  preview?: boolean;
}) {
  const [state, setState] = useState<"idle" | "busy" | "phone" | "done">("idle");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [doneText, setDoneText] = useState("");

  async function send(withPhone?: string) {
    if (preview) return;
    setState("busy");
    setError(null);
    try {
      const response = await fetch("/api/maintenance/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, channel, ...(withPhone ? { phone: withPhone } : {}) }),
      });
      const data = (await response.json().catch(() => null)) as { phone?: string; error?: string; code?: string | null } | null;
      if (response.ok) {
        setDoneText(`Мы перезвоним на ${data?.phone ?? "ваш номер"} в ближайшее время.`);
        setState("done");
        return;
      }
      if (data?.code === "need_phone") {
        setState("phone");
        if (withPhone) setError(data.error ?? "Проверьте номер");
        return;
      }
      if (data?.code === "not_in_maintenance") {
        window.location.reload();
        return;
      }
      setError(data?.error ?? "Не удалось отправить — позвоните нам");
      setState(withPhone ? "phone" : "idle");
    } catch {
      setError("Нет связи — попробуйте ещё раз или позвоните нам");
      setState(withPhone ? "phone" : "idle");
    }
  }

  if (state === "done") {
    return (
      <div data-testid="maintenance-callback-done" className="flex items-center justify-center gap-2 rounded-2xl bg-[#ecfdf3] px-4 py-3 text-[14px] font-medium text-[#116b3f]">
        <CheckCircle2 className="size-4 shrink-0" />
        {doneText}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {state === "phone" ? (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void send(phone);
          }}
        >
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            autoFocus
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+7 900 000-00-00"
            className="h-12 min-w-0 flex-1 rounded-2xl border border-[#dcdfed] px-4 text-[16px] text-[#0b1024] outline-none focus:border-[#5566f6]"
          />
          <button
            type="submit"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
          >
            <PhoneCall className="size-4" />
            Перезвоните мне
          </button>
        </form>
      ) : (
        <button
          type="button"
          data-testid="maintenance-callback"
          disabled={state === "busy"}
          onClick={() => void send()}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0] disabled:opacity-70"
        >
          {state === "busy" ? <Loader2 className="size-4 animate-spin" /> : <PhoneCall className="size-4" />}
          Перезвоните мне
        </button>
      )}
      {error ? <div className="text-[13px] text-[#c0392b]">{error}</div> : null}
    </div>
  );
}
