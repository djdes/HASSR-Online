"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, Loader2, Pencil, Sparkles } from "lucide-react";
import { toast } from "sonner";

import type { CampaignSlot } from "@/lib/smm/campaign";
import { cn } from "@/lib/utils";
import type { ChannelView, PostView } from "./max-channel-client";

type Campaign = { id: string; name: string; status: "draft" | "generating" | "ready" | "failed"; slots: CampaignSlot[]; error: string | null; startAt: string; endAt: string; createdAt: string };

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6";
const FIELD =
  "w-full rounded-2xl border border-[#dcdfed] bg-white px-3 py-2.5 text-[14px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
const CHIP = "min-h-9 rounded-full px-3 py-1.5 text-[13px] transition-colors duration-150";
const PRIMARY =
  "inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 py-2 text-[14px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-50";
const SECONDARY =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:opacity-50";
const PREFIX = "План на ";
const DAYS = [3, 7, 14, 30];
const WEEKDAYS = [
  { value: 1, label: "Пн" }, { value: 2, label: "Вт" }, { value: 3, label: "Ср" }, { value: 4, label: "Чт" },
  { value: 5, label: "Пт" }, { value: 6, label: "Сб" }, { value: 0, label: "Вс" },
];
const DEFAULT_BRIEF =
  "Полезные посты для владельцев и управляющих кафе, ресторанов, столовых и пищевых производств: электронные журналы СанПиН и ХАССП в WeSetup, подготовка к проверкам Роспотребнадзора, порядок и контроль на кухне. Каждый пост — одна практическая мысль и мягкий призыв попробовать WeSetup.";

async function json<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

const dateKey = (date: Date) => new Date(date.getTime() + 10_800_000).toISOString().slice(0, 10);
const addDays = (key: string, days: number) => dateKey(new Date(new Date(`${key}T12:00:00+03:00`).getTime() + days * 86_400_000));
const when = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });

/**
 * «Сгенерировать на N дней» (как контент-план Yesbeat): по брифу ИИ пишет
 * посты на каждый выбранный день и время. Всё встаёт черновиками —
 * их правят, а потом одной кнопкой «Запланировать все».
 */
export function QuickPlanPanel({ channels, onEdit, visible }: { channels: ChannelView[]; onEdit: (post: PostView) => void; visible: boolean }) {
  const router = useRouter();
  const usable = channels.filter((channel) => !channel.removed && channel.botIsAdmin);
  const [days, setDays] = useState(7);
  const [times, setTimes] = useState("10:00");
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [brief, setBrief] = useState(DEFAULT_BRIEF);
  const [images, setImages] = useState<"none" | "template" | "ai">("ai");
  const [channelIds, setChannelIds] = useState<string[]>(() => usable.map((channel) => channel.id));
  const [plans, setPlans] = useState<Campaign[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [openPlan, setOpenPlan] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<PostView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loadPlans = useCallback(async () => {
    const data = await json<{ campaigns: Campaign[] }>("/api/root/max-channel/campaigns?page=1");
    setPlans(data.campaigns.filter((campaign) => campaign.name.startsWith(PREFIX)).slice(0, 6));
  }, []);

  useEffect(() => {
    if (visible) loadPlans().catch((error) => toast.error((error as Error).message));
  }, [visible, loadPlans]);

  // Каждый шаг продвигает генерацию: текст → (фото) → черновики.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      json<Campaign>(`/api/root/max-channel/campaigns/${active}`, "POST", {})
        .then((campaign) => {
          if (cancelled) return;
          setPlans((all) => all.map((item) => (item.id === campaign.id ? campaign : item)));
          if (campaign.status === "ready" || campaign.status === "failed") {
            setActive(null);
            setOpenPlan(campaign.id);
            toast[campaign.status === "ready" ? "success" : "error"](
              campaign.status === "ready" ? "Черновики готовы — проверьте и запланируйте" : campaign.error ?? "Часть постов не получилась",
            );
          } else setTick((n) => n + 1);
        })
        .catch((error) => {
          if (!cancelled) {
            setActive(null);
            toast.error((error as Error).message);
          }
        });
    }, 2000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, tick]);

  const plan = plans.find((item) => item.id === openPlan) ?? null;
  useEffect(() => {
    if (!plan || !visible) return;
    // С сегодняшнего дня: черновик, сохранённый в редакторе без времени, тоже в списке.
    const query = new URLSearchParams({ start: dateKey(new Date(plan.createdAt)), end: dateKey(new Date(plan.endAt)), campaign: plan.id });
    json<{ posts: PostView[] }>(`/api/root/max-channel/campaigns/calendar?${query}`)
      .then((data) => setDrafts(data.posts))
      .catch((error) => toast.error((error as Error).message));
  }, [plan, visible, tick]);

  async function generate() {
    const list = times.split(/[,\s]+/).map((value) => value.trim()).filter(Boolean);
    if (!list.every((value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value))) {
      toast.error("Время — в формате ЧЧ:ММ, через запятую");
      return;
    }
    setBusy("create");
    try {
      const start = addDays(dateKey(new Date()), 1);
      const end = addDays(start, days - 1);
      const campaign = await json<Campaign>("/api/root/max-channel/campaigns", "POST", {
        name: `${PREFIX}${days} дн. с ${new Date(`${start}T12:00:00+03:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`,
        brief,
        start,
        end,
        times: list,
        weekdays,
        channelIds,
        imagePreference: images,
      });
      setPlans((all) => [campaign, ...all]);
      setActive(campaign.id);
      setOpenPlan(campaign.id);
      toast.message(`ИИ пишет ${campaign.slots.length} пост(ов) — можно не ждать, план сохранится`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function scheduleAll(id: string) {
    setBusy(`schedule-${id}`);
    try {
      const result = await json<{ scheduled: number; skipped: { id: string; reason: string }[] }>(`/api/root/max-channel/campaigns/${id}/schedule`, "POST", {});
      if (result.scheduled) toast.success(`В план встало постов: ${result.scheduled}`);
      if (result.skipped.length) toast.error(`Остались черновиками: ${result.skipped.length} — ${[...new Set(result.skipped.map((item) => item.reason))].join("; ")}`);
      if (!result.scheduled && !result.skipped.length) toast.message("Черновиков в этом плане нет");
      setTick((n) => n + 1);
      router.refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const slotsCount = Math.round((days / 7) * weekdays.length) * Math.max(1, times.split(",").filter((v) => v.trim()).length);
  const draftCount = drafts.filter((post) => post.status === "draft").length;

  return (
    <div className="space-y-6">
      <section className={CARD}>
        <div className="mb-1 flex items-center gap-2 text-[16px] font-semibold text-[#0b1024]">
          <Sparkles className="size-4 text-[#5566f6]" /> Сгенерировать посты на несколько дней
        </div>
        <p className="mb-4 text-[13px] text-[#6f7282]">
          ИИ напишет посты на каждый выбранный день, начиная с завтра. Всё встанет черновиками — поправьте, что нужно, и нажмите «Запланировать все».
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">На сколько дней</div>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((value) => (
                  <button key={value} type="button" onClick={() => setDays(value)} className={cn(CHIP, days === value ? "bg-[#5566f6] text-white" : "bg-[var(--app-veil)] text-[#3848c7]")}>
                    {value} дн.
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">Дни недели</div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((day) => (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => setWeekdays((all) => (all.includes(day.value) ? all.filter((v) => v !== day.value) : [...all, day.value]))}
                    className={cn(CHIP, weekdays.includes(day.value) ? "bg-[#5566f6] text-white" : "bg-[var(--app-veil)] text-[#3848c7]")}
                  >
                    {day.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">Время по Москве (через запятую)</span>
              <input className={FIELD} value={times} onChange={(e) => setTimes(e.target.value)} placeholder="10:00, 18:00" />
            </label>
            <div>
              <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">Картинки</div>
              <div className="flex flex-wrap gap-1.5">
                {([["ai", "ИИ-фото в шаблоне"], ["template", "Только шаблон"], ["none", "Без картинок"]] as const).map(([value, label]) => (
                  <button key={value} type="button" onClick={() => setImages(value)} className={cn(CHIP, images === value ? "bg-[#5566f6] text-white" : "bg-[var(--app-veil)] text-[#3848c7]")}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">Каналы</div>
              {usable.length === 0 ? (
                <p className="text-[13px] text-[#a13a32]">Нет подключённых каналов — откройте вкладку подключений.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {usable.map((channel) => (
                    <button
                      key={channel.id}
                      type="button"
                      onClick={() => setChannelIds((all) => (all.includes(channel.id) ? all.filter((v) => v !== channel.id) : [...all, channel.id]))}
                      className={cn(CHIP, channelIds.includes(channel.id) ? "bg-[#5566f6] text-white" : "bg-[var(--app-veil)] text-[#3848c7]")}
                    >
                      {channel.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">О чём писать</span>
            <textarea className={cn(FIELD, "h-[260px] resize-y")} value={brief} maxLength={6000} onChange={(e) => setBrief(e.target.value)} />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={PRIMARY}
            disabled={busy !== null || active !== null || !weekdays.length || !channelIds.length || brief.trim().length < 10}
            onClick={() => void generate()}
          >
            {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Сгенерировать
          </button>
          <span className="text-[12.5px] text-[#9b9fb3]">≈ {slotsCount} пост(ов), не больше 40 за раз</span>
        </div>
      </section>

      {plans.length > 0 ? (
        <section className={CARD}>
          <div className="mb-3 text-[16px] font-semibold text-[#0b1024]">Сгенерированные планы</div>
          <ul className="space-y-2">
            {plans.map((item) => {
              const done = item.slots.filter((slot) => slot.status === "done").length;
              const failed = item.slots.filter((slot) => slot.status === "failed").length;
              const running = item.id === active || item.status === "generating" || item.status === "draft";
              return (
                <li key={item.id} className={cn("rounded-2xl border px-4 py-3", openPlan === item.id ? "border-[#5566f6]/50 bg-[#f5f6ff]" : "border-[#ececf4] bg-[#fafbff]")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="text-left text-[14px] font-medium text-[#0b1024] hover:text-[#3848c7]" onClick={() => setOpenPlan(openPlan === item.id ? null : item.id)}>
                      {item.name}
                      <span className="ml-2 text-[12.5px] font-normal text-[#6f7282]">
                        готово {done} из {item.slots.length}{failed ? `, ошибок ${failed}` : ""}
                      </span>
                    </button>
                    <div className="flex flex-wrap gap-1.5">
                      {running && item.id !== active ? (
                        <button type="button" className={SECONDARY} disabled={active !== null} onClick={() => setActive(item.id)}>
                          Продолжить генерацию
                        </button>
                      ) : null}
                      {item.id === active ? (
                        <span className="inline-flex items-center gap-1.5 text-[13px] text-[#3848c7]">
                          <Loader2 className="size-4 animate-spin" /> ИИ пишет…
                        </span>
                      ) : null}
                      {failed && !running ? (
                        <button
                          type="button"
                          className={SECONDARY}
                          disabled={active !== null}
                          onClick={() => json<Campaign>(`/api/root/max-channel/campaigns/${item.id}`, "POST", { retry: true }).then(() => setActive(item.id)).catch((e) => toast.error((e as Error).message))}
                        >
                          Повторить неудачные
                        </button>
                      ) : null}
                      <button type="button" className={cn(SECONDARY, "border-transparent bg-[#5566f6] text-white hover:bg-[#4a5bf0]")} disabled={busy !== null || done === 0} onClick={() => void scheduleAll(item.id)}>
                        {busy === `schedule-${item.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarCheck className="size-3.5" />} Запланировать все
                      </button>
                    </div>
                  </div>
                  {openPlan === item.id ? (
                    drafts.length === 0 ? (
                      <p className="mt-3 text-[13px] text-[#9b9fb3]">{running ? "Посты появятся здесь по мере готовности." : "Постов нет."}</p>
                    ) : (
                      <ul className="mt-3 space-y-1.5">
                        <li className="text-[12.5px] text-[#6f7282]">Черновиков: {draftCount}. Нажмите на пост, чтобы поправить текст, фото или время.</li>
                        {drafts.map((post) => (
                          <li key={post.id}>
                            <button
                              type="button"
                              onClick={() => onEdit(post)}
                              className="flex w-full items-center gap-3 rounded-xl border border-[#ececf4] bg-white px-3 py-2 text-left hover:border-[#5566f6]/40"
                            >
                              {post.images?.[0] ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={`/uploads/${post.images[0]}`} alt="" className="size-10 shrink-0 rounded-lg object-cover" />
                              ) : null}
                              <span className="w-36 shrink-0 text-[12.5px] font-medium text-[#3848c7] first-letter:uppercase">{post.scheduledAt ? when(post.scheduledAt) : "без времени"}</span>
                              <span className="min-w-0 flex-1 truncate text-[13.5px] text-[#0b1024]">{post.text.split("\n").find((line) => line.trim())?.replace(/\*\*/g, "")}</span>
                              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11.5px]", post.status === "scheduled" ? "bg-[#ecfdf5] text-[#116b2a]" : "bg-[var(--app-veil)] text-[#6f7282]")}>
                                {post.status === "scheduled" ? "в плане" : post.status === "draft" ? "черновик" : post.status === "sent" ? "вышел" : post.status}
                              </span>
                              <Pencil className="size-4 shrink-0 text-[#9b9fb3]" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
