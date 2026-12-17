"use client";

import { useEffect, useId, useState } from "react";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { formatRuShortDate, SEO_BTN_SM_CLASS } from "./types";

type BlacklistEntry = { domain: string; reason: string; addedAt: string };
type WatchSettings = { autoAccept: boolean; blacklist: BlacklistEntry[] };

const ENDPOINT = "/api/root/gogetlinks/watch";

/** Auto-accept toggle and donor blacklist for the placement registry. */
export function PlacementWatchPanel({ canManage }: { canManage: boolean }) {
  const [settings, setSettings] = useState<WatchSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const switchId = useId();

  useEffect(() => {
    let cancelled = false;
    fetch(ENDPOINT, { cache: "no-store" })
      .then(async response => (response.ok ? ((await response.json()) as WatchSettings) : null))
      .then(data => { if (!cancelled && data) setSettings(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  async function patch(body: { autoAccept?: boolean; removeDomain?: string }, busyKey: string) {
    setBusy(busyKey);
    try {
      const response = await fetch(ENDPOINT, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Не удалось сохранить настройку");
      setSettings(data as WatchSettings);
      if (body.autoAccept !== undefined) toast.success(body.autoAccept ? "Автоприёмка включена" : "Автоприёмка выключена");
      if (body.removeDomain) toast.success(`${body.removeDomain} убран из чёрного списка`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить настройку");
    } finally {
      setBusy(null);
    }
  }

  if (!settings) return null;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#ececf4] bg-white px-4 py-3 text-[13px] text-[#3c4053]">
      <div className="flex items-start gap-3">
        <Switch
          id={switchId}
          checked={settings.autoAccept}
          disabled={!canManage || busy !== null}
          onCheckedChange={value => void patch({ autoAccept: value }, "toggle")}
        />
        <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
          <span className="block font-medium text-[#0b1024]">
            Автоприёмка размещений{busy === "toggle" && <Loader2 className="ml-2 inline size-3.5 animate-spin" />}
          </span>
          <span className="block text-[12px] text-[#6f7282]">
            Робот сам проверяет каждое размещение «На проверке». Если все проверки пройдены и ИИ одобрил текст — принимает его; иначе присылает администраторам причины.
            {!canManage && " Менять настройку может только администратор платформы."}
          </span>
        </label>
      </div>
      <details>
        <summary className="cursor-pointer text-[12.5px] text-[#6f7282]">
          Чёрный список доноров · {settings.blacklist.length}
        </summary>
        {settings.blacklist.length === 0 ? (
          <p className="mt-2 text-[12px] text-[#6f7282]">Пусто. Сюда попадают доноры, у которых пропала купленная ссылка или вебмастер дважды отклонил заказ.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {settings.blacklist.map(entry => (
              <li key={entry.domain} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-medium text-[#0b1024]">{entry.domain}</span>
                  <span className="text-[12px] text-[#6f7282]"> · {entry.reason}{entry.addedAt ? ` · ${formatRuShortDate(entry.addedAt)}` : ""}</span>
                </span>
                {canManage && (
                  <button
                    type="button"
                    className={SEO_BTN_SM_CLASS}
                    disabled={busy !== null}
                    aria-label={`Убрать ${entry.domain} из чёрного списка`}
                    onClick={() => void patch({ removeDomain: entry.domain }, entry.domain)}
                  >
                    {busy === entry.domain ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                    Убрать
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}
