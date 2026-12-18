"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2, Pause, Play, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  GGL_AUTOMATIONS,
  isGglAutomationOn,
  type GglAutomationId,
  type GglAutomationInfo,
  type GglAutomationRuns,
  type GglAutomationSettings,
} from "@/lib/seo/gogetlinks-automation";
import type { GglAutopilotConfig } from "@/lib/seo/gogetlinks-autopilot";
import { AutopilotSettings } from "./PlannerInbox";
import { formatRuDateTime, SEO_BTN_SM_CLASS, SEO_CARD_CLASS, type SeoLinksViewerCapabilities } from "./types";

interface AutomationResponse {
  settings: GglAutomationSettings;
  runs: GglAutomationRuns;
  autopilot: { config: GglAutopilotConfig; scheduled: number };
  autoAccept: boolean;
  error?: string;
}

/** A pass older than this means the 10-minute cron has stopped. */
const STALE_PASS_MS = 30 * 60_000;

function rub(value: number): string {
  return `${Math.round(value).toLocaleString("ru-RU")} ₽`;
}

function Switch({ on, disabled, label, onToggle }: { on: boolean; disabled?: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
        on ? "bg-[#5566f6]" : "bg-[#d5d8e6]"
      }`}
    >
      <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform duration-150 ${on ? "translate-x-[22px]" : "translate-x-[2px]"}`} />
    </button>
  );
}

export function AutomationTab({ viewer }: { viewer: SeoLinksViewerCapabilities }) {
  const [data, setData] = useState<AutomationResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const isAdmin = viewer.isPlatformAdmin || viewer.isSuperadmin;

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/root/gogetlinks/automation", { cache: "no-store" });
      const json = (await response.json().catch(() => null)) as AutomationResponse | null;
      if (!response.ok || !json?.settings) throw new Error(json?.error ?? "Не удалось загрузить автоматику");
      setData(json);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка загрузки");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function patch(url: string, body: Record<string, unknown>, key: string, success: string) {
    setBusy(key);
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(json?.error ?? "Не удалось сохранить");
      toast.success(success);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка сохранения");
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <div className="flex items-center gap-2 py-10 text-[13px] text-[#6f7282]">
        <Loader2 className="size-4 animate-spin" /> Загружаем автоматику…
      </div>
    );
  }

  const { settings, runs, autopilot, autoAccept } = data;
  const lastPassMs = runs.lastPassAt ? Date.parse(runs.lastPassAt) : null;
  const cronStale = lastPassMs === null || Date.now() - lastPassMs > STALE_PASS_MS;

  const toggleStep = (item: GglAutomationInfo, nextOn: boolean) =>
    void patch(
      "/api/root/gogetlinks/automation",
      { id: item.id, on: nextOn },
      item.id,
      nextOn ? `«${item.title}» включено` : `«${item.title}» выключено`,
    );

  function stepOn(id: GglAutomationId): boolean {
    if (id === "autopilot") return autopilot.config.enabled;
    return !settings.off.includes(id);
  }

  return (
    <div className="space-y-4">
      {/* Overall state + kill switch */}
      <section
        className={`rounded-3xl border p-5 ${
          settings.paused ? "border-[#f3c7c2] bg-[#fff6f5]" : "border-[#cfe9d6] bg-[#f4fbf6]"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-[720px]">
            <div className="flex items-center gap-2 text-[17px] font-semibold text-[#0b1024]">
              {settings.paused ? (
                <>
                  <Pause className="size-5 text-[#a13a32]" /> Автоматика на паузе
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-5 text-[#116b2a]" /> Автоматика работает
                </>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-[#3c4053]">
              {settings.paused
                ? "Ничего не покупается, не принимается и не отправляется само. Синхронизация с GoGetLinks продолжается — она только читает данные."
                : "Каждые 10 минут сервер синхронизирует кабинет GoGetLinks и выполняет включённые шаги ниже. Кнопка «Поставить всё на паузу» мгновенно останавливает всё, включая автопилот."}
            </p>
            <p className="mt-1.5 text-[12px] text-[#6f7282]">
              Последний прогон: {runs.lastPassAt ? formatRuDateTime(runs.lastPassAt) : "ещё не было"}
              {settings.updatedByName && settings.updatedAt
                ? ` · последнее изменение: ${settings.updatedByName}, ${formatRuDateTime(settings.updatedAt)}`
                : ""}
            </p>
            {cronStale ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[#a13a32]">
                <AlertTriangle className="size-4" /> Больше 30 минут не было прогона — проверьте крон на сервере.
              </p>
            ) : null}
          </div>
          {settings.paused ? (
            isAdmin ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void patch("/api/root/gogetlinks/automation", { paused: false }, "pause", "Автоматика снова работает")}
                className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-50"
              >
                {busy === "pause" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                Снять с паузы
              </button>
            ) : (
              <span className="text-[12px] text-[#6f7282]">Снимает с паузы администратор платформы</span>
            )
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (!window.confirm("Остановить всю автоматику? Покупки, приёмка и сообщения перестанут выполняться сами.")) return;
                void patch("/api/root/gogetlinks/automation", { paused: true }, "pause", "Автоматика на паузе");
              }}
              className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[#f3c7c2] bg-white px-4 text-[13.5px] font-medium text-[#a13a32] hover:bg-[#fff0ee] disabled:opacity-50"
            >
              {busy === "pause" ? <Loader2 className="size-4 animate-spin" /> : <Pause className="size-4" />}
              Поставить всё на паузу
            </button>
          )}
        </div>
      </section>

      <AutopilotSettings viewer={viewer} onChanged={() => void load()} />

      <section className={SEO_CARD_CLASS}>
        <h2 className="text-[15px] font-semibold text-[#0b1024]">Что работает само</h2>
        <p className="mt-0.5 text-[12.5px] text-[#6f7282]">
          Выключить шаг может любой, у кого есть доступ к разделу. Включить — администратор платформы. Все изменения пишутся в журнал.
        </p>
        <ul className="mt-3 divide-y divide-[#ececf4]">
          {GGL_AUTOMATIONS.map((item) => {
            const enabled = stepOn(item.id);
            const effective = enabled && isGglAutomationOn(settings, item.id);
            const run = runs.steps[item.id];
            const isAutopilot = item.id === "autopilot";
            return (
              <li key={item.id} className="flex flex-wrap items-start gap-4 py-3.5">
                <div className="min-w-[260px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-[#0b1024]">
                    {item.title}
                    {item.spends ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#fff4e0] px-2 py-0.5 text-[11px] font-medium text-[#8a5a00]">
                        <Wallet className="size-3" /> тратит деньги
                      </span>
                    ) : null}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        effective ? "bg-[#e5f6ea] text-[#116b2a]" : "bg-[#f1f2f7] text-[#6f7282]"
                      }`}
                    >
                      {effective ? "работает" : settings.paused && enabled ? "на паузе" : "выключено"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#3c4053]">{item.does}</p>
                  {isAutopilot && autopilot.config.enabled ? (
                    <p className="mt-0.5 text-[12px] text-[#3c4053]">
                      Лимиты: {rub(autopilot.config.monthlyBudgetRub)} в месяц, до {rub(autopilot.config.maxPriceRub)} за ссылку,
                      не больше {autopilot.config.maxPerDay} в день, пауза {autopilot.config.delayHours} ч.
                      {autopilot.scheduled > 0 ? ` Ждут покупки: ${autopilot.scheduled}.` : ""}
                    </p>
                  ) : null}
                  {item.id === "inspect" ? (
                    <div className="mt-1.5 flex items-center gap-2 text-[12.5px] text-[#3c4053]">
                      <Switch
                        on={autoAccept}
                        label="Автоприёмка размещений"
                        disabled={busy !== null || (!autoAccept && !isAdmin)}
                        onToggle={() =>
                          void patch(
                            "/api/root/gogetlinks/watch",
                            { autoAccept: !autoAccept },
                            "auto-accept",
                            autoAccept ? "Автоприёмка выключена" : "Автоприёмка включена",
                          )
                        }
                      />
                      Автоприёмка: {autoAccept ? "принимает сама, если все проверки и ИИ согласны" : "выключена — принимаете вы"}
                    </div>
                  ) : null}
                  <p className="mt-1 text-[11.5px] text-[#6f7282]">
                    {item.when}. Если выключить: {item.ifOff}
                  </p>
                  {run ? (
                    <p className={`mt-0.5 flex items-center gap-1 text-[11.5px] ${run.ok ? "text-[#6f7282]" : "text-[#a13a32]"}`}>
                      {run.ok ? null : <CircleSlash className="size-3" />}
                      Последний запуск: {formatRuDateTime(run.at)}
                      {run.note ? ` — ${run.note}` : ""}
                    </p>
                  ) : null}
                </div>
                {isAutopilot ? (
                  <span className="pt-1 text-[11.5px] text-[#6f7282]">Вкл/выкл и лимиты — в карточке выше</span>
                ) : (
                  <Switch
                    on={enabled}
                    label={item.title}
                    disabled={busy !== null || (!enabled && !isAdmin)}
                    onToggle={() => toggleStep(item, !enabled)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={SEO_CARD_CLASS}>
        <h2 className="text-[15px] font-semibold text-[#0b1024]">Как остановить, если что-то пошло не так</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-[#3c4053]">
          <li>Всё сразу — кнопка «Поставить всё на паузу» вверху этой вкладки.</li>
          <li>Одну покупку автопилота — кнопка «Отменить автопокупку» в сообщении Telegram или «Отменить» у слота в «Планировщике».</li>
          <li>Только автопилот — кнопка «Выключить» в карточке «Автопилот закупок».</li>
          <li>Только автоприёмку — переключатель «Автоприёмка» в шаге «Проверка размещений ИИ».</li>
          <li>Ответы на сообщения вебмастеров сами не уходят: ИИ готовит черновик, отправляете вы. Сами уходят только вежливые напоминания — шаг «Напоминания вебмастерам».</li>
        </ul>
      </section>
    </div>
  );
}
