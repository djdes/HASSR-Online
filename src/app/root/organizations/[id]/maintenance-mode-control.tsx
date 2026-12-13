"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, Eye, Loader2, MessageSquareText, PhoneCall, UserRound, Wrench } from "lucide-react";
import { toast } from "sonner";

import type { MaintenanceAdminView } from "@/lib/maintenance-admin.server";
import { MAINTENANCE_DEFAULT_LEAD, MAINTENANCE_MESSAGE_MAX } from "@/lib/maintenance-mode";

const CHANNEL_LABELS: Record<string, string> = { cabinet: "кабинет", mini: "мини-приложение", qr: "QR-код" };

function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function daysSince(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

/** ISO → значение для <input type="datetime-local"> в часовом поясе браузера. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type SaveResponse = {
  error?: string;
  pausedDays?: number;
  trialExtendedUntil?: string | null;
  notice?: { telegram: boolean; email: boolean; max: boolean } | null;
};

/**
 * «Активировать режим работ» в карточке клиента: пока галочка стоит, все
 * сотрудники организации (кабинет, мини-приложение, QR на всех объектах)
 * видят «Идёт настройка аккаунта» и телефон; рассылки им не уходят, пробный
 * период на паузе. Здесь же — свой текст экрана, дата автоотключения, кто
 * пытался войти и кто просил перезвонить. «Войти как» работает как обычно.
 */
export function MaintenanceModeControl({
  organizationId,
  view,
  canEdit,
}: {
  organizationId: string;
  view: MaintenanceAdminView;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(view.enabled);
  const [busy, setBusy] = useState(false);
  const [notifyOwner, setNotifyOwner] = useState(true);
  const [message, setMessage] = useState(view.message ?? "");
  const [autoOff, setAutoOff] = useState(toLocalInput(view.autoOffAt));

  async function put(body: Record<string, unknown>): Promise<SaveResponse> {
    const response = await fetch(`/api/root/organizations/${encodeURIComponent(organizationId)}/maintenance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as SaveResponse | null;
    if (!response.ok) throw new Error(data?.error ?? "Не удалось сохранить");
    return data ?? {};
  }

  async function toggle(next: boolean) {
    setEnabled(next);
    setBusy(true);
    try {
      const data = await put(next ? { enabled: true } : { enabled: false, notifyOwner });
      if (next) {
        toast.success("Режим работ включён — сотрудники видят «Идёт настройка аккаунта», рассылки им не уходят");
      } else {
        const parts = ["Режим работ выключен — кабинет открыт."];
        if (data.trialExtendedUntil) {
          parts.push(`Пробный продлён на ${data.pausedDays} дн. — до ${new Date(data.trialExtendedUntil).toLocaleDateString("ru-RU")}.`);
        }
        if (data.notice) {
          const sent = [data.notice.telegram && "Telegram", data.notice.max && "MAX", data.notice.email && "почта"].filter(Boolean);
          parts.push(sent.length ? `Владельцу «Аккаунт готов»: ${sent.join(", ")}.` : "Владельцу написать не удалось — нет Telegram, MAX и почты.");
        }
        toast.success(parts.join(" "));
      }
      router.refresh();
    } catch (error) {
      setEnabled(!next);
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings(body: { message?: string | null; autoOffAt?: string | null }, done: string) {
    setBusy(true);
    try {
      await put(body);
      toast.success(done);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  const messageChanged = (message.trim() || null) !== (view.message?.trim() || null);
  const autoOffChanged = autoOff !== toLocalInput(view.autoOffAt);

  return (
    <section
      data-maintenance-control
      data-enabled={enabled ? "" : undefined}
      className={`rounded-3xl border p-4 transition-colors duration-150 md:p-5 ${enabled ? "border-[#f5c26b] bg-[#fff8eb]" : "border-[#ececf4] bg-white"}`}
    >
      <label className={`flex items-start gap-3 ${canEdit ? "cursor-pointer" : "cursor-default"}`}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!canEdit || busy}
          onChange={(event) => void toggle(event.target.checked)}
          className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[#5566f6] disabled:cursor-not-allowed"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-[#0b1024]">
            <Wrench className={`size-4 ${enabled ? "text-[#b25e00]" : "text-[#5566f6]"}`} />
            Активировать режим работ
            {enabled ? <span className="rounded-full bg-[#ffe7bf] px-2 py-0.5 text-[11.5px] font-medium text-[#7a4a00]">Включён</span> : null}
            {busy ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : null}
          </span>
          <span className="mt-1 block text-[13px] leading-[1.5] text-[#6f7282]">
            Все сотрудники организации — в кабинете, в мини-приложении и на QR любого объекта — увидят «Уважаемый(ая) Имя
            Отчество! В данный момент ведётся настройка вашего аккаунта…», телефоны и кнопку «Перезвоните мне». Напоминания,
            сводки и письма о тарифе им не уходят, пробный период стоит на паузе. Вы под «Войти как» работаете как обычно.
          </span>
        </span>
      </label>

      {enabled && view.startedAt ? (
        <div data-testid="maintenance-started" className="mt-3 pl-8 text-[13px] text-[#7a4a00]">
          Включил {view.startedBy ?? "сотрудник платформы"} · {formatMoment(view.startedAt)} · идёт {daysSince(view.startedAt)} дн.
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 pl-8">
        <Link
          href={`/root/organizations/${encodeURIComponent(organizationId)}/maintenance-preview`}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#3848c7] hover:underline"
        >
          <Eye className="size-3.5" />
          Как видит клиент
        </Link>
        {enabled && canEdit ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#3c4053]">
            <input
              type="checkbox"
              checked={notifyOwner}
              onChange={(event) => setNotifyOwner(event.target.checked)}
              className="size-4 accent-[#5566f6]"
            />
            При выключении написать владельцу «Аккаунт готов»
          </label>
        ) : null}
      </div>

      {canEdit ? (
        <div className="mt-4 grid gap-3 pl-8 lg:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-medium text-[#3c4053]">
              <MessageSquareText className="size-3.5 text-[#5566f6]" />
              Свой текст на экране
            </div>
            <textarea
              value={message}
              maxLength={MAINTENANCE_MESSAGE_MAX}
              onChange={(event) => setMessage(event.target.value)}
              rows={2}
              placeholder={MAINTENANCE_DEFAULT_LEAD}
              className="w-full resize-y rounded-2xl border border-[#dcdfed] bg-white px-3 py-2 text-[13.5px] leading-[1.5] text-[#0b1024] outline-none focus:border-[#5566f6]"
            />
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy || !messageChanged}
                onClick={() => void saveSettings({ message: message.trim() || null }, message.trim() ? "Текст экрана сохранён" : "Вернули стандартный текст")}
                className="rounded-xl bg-[#5566f6] px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-40"
              >
                Сохранить текст
              </button>
              {view.message ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMessage("");
                    void saveSettings({ message: null }, "Вернули стандартный текст");
                  }}
                  className="text-[12.5px] text-[#6f7282] hover:underline"
                >
                  Вернуть стандартный
                </button>
              ) : null}
              <span className="text-[12px] text-[#9b9fb3]">Пусто — стандартный текст</span>
            </div>
          </div>
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-medium text-[#3c4053]">
              <CalendarClock className="size-3.5 text-[#5566f6]" />
              Выключить автоматически
            </div>
            <input
              type="datetime-local"
              value={autoOff}
              onChange={(event) => setAutoOff(event.target.value)}
              className="h-10 rounded-2xl border border-[#dcdfed] bg-white px-3 text-[13.5px] text-[#0b1024] outline-none focus:border-[#5566f6]"
            />
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy || !autoOffChanged || !autoOff}
                onClick={() => void saveSettings({ autoOffAt: new Date(autoOff).toISOString() }, "Дата автоотключения сохранена")}
                className="rounded-xl bg-[#5566f6] px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-40"
              >
                Сохранить дату
              </button>
              {view.autoOffAt ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setAutoOff("");
                    void saveSettings({ autoOffAt: null }, "Автоотключение убрано");
                  }}
                  className="text-[12.5px] text-[#6f7282] hover:underline"
                >
                  Убрать
                </button>
              ) : null}
            </div>
            <div className="mt-1 max-w-[16rem] text-[12px] leading-[1.45] text-[#9b9fb3]">
              В этот момент режим выключится сам, владелец получит «Аккаунт готов».
            </div>
          </div>
        </div>
      ) : null}

      {enabled ? (
        <div className="mt-4 grid gap-3 pl-8 md:grid-cols-2">
          <div data-testid="maintenance-attempts" className="rounded-2xl border border-[#f0dfb8] bg-white/70 p-3">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#3c4053]">
              <UserRound className="size-3.5 text-[#5566f6]" />
              {view.attempts.total
                ? `Пытались войти: ${view.attempts.total} раз${view.attempts.people ? ` · ${view.attempts.people} чел.` : ""}`
                : "Пока никто не пытался войти"}
            </div>
            {view.attempts.recent.length ? (
              <ul className="mt-2 space-y-1 text-[12.5px] text-[#3c4053]">
                {view.attempts.recent.map((attempt) => (
                  <li key={attempt.id} className="flex justify-between gap-3">
                    <span className="truncate">
                      {attempt.userName ?? "Без входа"} <span className="text-[#9b9fb3]">· {CHANNEL_LABELS[attempt.channel] ?? attempt.channel}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-[#9b9fb3]">{formatMoment(attempt.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div data-testid="maintenance-callbacks" className="rounded-2xl border border-[#f0dfb8] bg-white/70 p-3">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#3c4053]">
              <PhoneCall className="size-3.5 text-[#5566f6]" />
              {view.callbacks.length ? `Просили перезвонить: ${view.callbacks.length}` : "Перезвонить пока не просили"}
            </div>
            {view.callbacks.length ? (
              <ul className="mt-2 space-y-1 text-[12.5px]">
                {view.callbacks.map((task) => (
                  <li key={task.id} className="flex justify-between gap-3">
                    <Link href={`/root/crm/tasks#${task.id}`} className="truncate text-[#3848c7] hover:underline">
                      {task.title}
                    </Link>
                    <span className="shrink-0 tabular-nums text-[#9b9fb3]">
                      {task.status === "done" ? "✓ " : ""}
                      {formatMoment(task.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
