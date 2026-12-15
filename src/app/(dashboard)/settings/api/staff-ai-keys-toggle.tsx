"use client";

import { useState, useTransition } from "react";
import { Users } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";

/**
 * Руководитель решает, подключают ли линейные сотрудники ИИ-ассистентов со
 * своими ключами (`Organization.staffAiKeys`). Выключение действует сразу:
 * ключи сотрудников перестают работать со следующего запроса.
 */
export function StaffAiKeysToggle({ initialEnabled }: { initialEnabled: boolean }) {
  const t = useTranslations("settingsManagement.aiConnect.staffAccess");
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, startTransition] = useTransition();

  const change = (next: boolean) =>
    startTransition(async () => {
      const previous = enabled;
      setEnabled(next);
      try {
        const res = await fetch("/api/settings/api-keys/staff-access", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: next }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; staffKeys?: number };
        if (!res.ok) throw new Error(body.error || t("failed"));
        toast.success(next ? t("enabledToast") : t("disabledToast", { count: String(body.staffKeys ?? 0) }));
      } catch (error) {
        setEnabled(previous);
        toast.error(error instanceof Error ? error.message : t("failed"));
      }
    });

  return (
    <section className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff]">
            <Users className="size-[18px] text-[#5566f6]" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h2>
            <p className="mt-1 text-[13px] leading-[1.5] text-[#6f7282]">{enabled ? t("onHint") : t("offHint")}</p>
          </div>
        </div>
        <Switch
          checked={enabled}
          disabled={pending}
          onCheckedChange={change}
          aria-label={t("title")}
          data-testid="staff-ai-keys-toggle"
        />
      </div>
    </section>
  );
}
