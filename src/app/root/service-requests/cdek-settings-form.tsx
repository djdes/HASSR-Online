"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Loader2, Truck } from "lucide-react";
import { toast } from "sonner";

/**
 * Ключи СДЭК для заказа оборудования ВИП: подсказка города и пункты выдачи
 * в форме заказа. Секрет наружу не отдаётся — только «задан». Пустое поле
 * секрета при сохранении = оставить как было.
 */
export type CdekSettingsState = {
  clientId: string;
  hasSecret: boolean;
  apiUrl: string;
  configured: boolean;
  fromEnv: boolean;
};

export function CdekSettingsForm({ initial }: { initial: CdekSettingsState }) {
  const router = useRouter();
  const t = useTranslations("rootServiceRequests.cdek");
  const [state, setState] = useState(initial);
  const [clientId, setClientId] = useState(initial.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [apiUrl, setApiUrl] = useState(initial.apiUrl);
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);

  async function save() {
    setBusy("save");
    try {
      const response = await fetch("/api/root/cdek-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret, apiUrl, check: true }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(typeof data?.error === "string" ? data.error : t("saveFailed"));
        return;
      }
      setState(data);
      setClientSecret("");
      if (data.checked === "ok") toast.success(t("checkOk"));
      else if (data.checked === "failed") toast.error(t("checkFailed"));
      else toast.success(t("saved"));
      router.refresh();
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function clear() {
    if (!window.confirm(t("clearConfirm"))) return;
    setBusy("clear");
    try {
      const response = await fetch("/api/root/cdek-settings", { method: "DELETE" });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      setState(data);
      setClientId("");
      setClientSecret("");
      setApiUrl("");
      toast.success(t("cleared"));
      router.refresh();
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setBusy(null);
    }
  }

  const field =
    "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
  const label = "mb-1.5 block text-[12.5px] font-medium text-[#3c4053]";

  return (
    <section className="rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
          <Truck className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-[#0b1024]">
            {t("title")}
            <span
              className={
                state.configured
                  ? "rounded-full bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#116b2a]"
                  : "rounded-full bg-[#fff4f2] px-2 py-0.5 text-[11px] font-medium text-[#a13a32]"
              }
            >
              {state.configured ? (state.fromEnv ? t("statusEnv") : t("statusOn")) : t("statusOff")}
            </span>
          </div>
          <p className="mt-1 max-w-[680px] text-[13.5px] leading-[1.55] text-[#6f7282]">{t("help")}</p>
        </div>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className={label}>{t("clientId")}</span>
          <input
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            placeholder={t("clientIdPlaceholder")}
            autoComplete="off"
            spellCheck={false}
            className={field}
          />
        </label>
        <label className="block">
          <span className={label}>
            {t("clientSecret")}
            {state.hasSecret ? (
              <span className="ml-2 rounded-full bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#116b2a]">
                {t("secretSet")}
              </span>
            ) : null}
          </span>
          <input
            type="password"
            value={clientSecret}
            onChange={(event) => setClientSecret(event.target.value)}
            placeholder={state.hasSecret ? t("keepSecret") : t("clientSecretPlaceholder")}
            autoComplete="new-password"
            spellCheck={false}
            className={field}
          />
        </label>
        <label className="block md:col-span-2">
          <span className={label}>{t("apiUrl")}</span>
          <input
            value={apiUrl}
            onChange={(event) => setApiUrl(event.target.value)}
            placeholder="https://api.cdek.ru"
            spellCheck={false}
            className={field}
          />
          <span className="mt-1 block text-[12px] text-[#9b9fb3]">{t("apiUrlHint")}</span>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {state.clientId || state.hasSecret || state.apiUrl ? (
          <button
            type="button"
            onClick={() => void clear()}
            disabled={busy !== null}
            className="inline-flex h-11 items-center gap-2 rounded-2xl border border-[#dcdfed] px-5 text-[14px] font-medium text-[#a13a32] transition-colors hover:bg-[#fff4f2] disabled:opacity-60"
          >
            {busy === "clear" ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("clear")}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy !== null}
          aria-busy={busy === "save"}
          className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
        >
          {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("save")}
        </button>
      </div>
    </section>
  );
}
