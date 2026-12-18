import { formatAdminAlert } from "@/lib/admin-alert-format";
import { db } from "@/lib/db";
import { escapeHtml } from "@/lib/html-escape";
import { isPlatformAdministrator } from "@/lib/platform-access";
import { getPlatformAdminRecipientChatIds, notifyPlatformAdmin } from "@/lib/platform-admin";
import {
  moscowDateKey,
  parseGglAutopilotConfig,
  parseGglAutopilotSlotState,
  planGglAutopilot,
  type GglAutopilotConfig,
  type GglAutopilotSlotState,
} from "@/lib/seo/gogetlinks-autopilot";
import { approvePlannedSlot, type PlatformActor } from "@/lib/seo/gogetlinks-orders.server";
import { loadGglSlotPreflights } from "@/lib/seo/gogetlinks-preflight.server";
import { decimalToNumber } from "@/lib/seo/gogetlinks-sync.server";
import { sendTelegramMessage } from "@/lib/telegram";

export const GGL_AUTOPILOT_CONFIG_KEY = "ggl:autopilot";
const SLOT_PREFIX = "ggl:autopilot:slot:";
const CANCEL_PREFIX = "ggl:autopilot:cancel:";
const DEAD_ORDER_STATUSES = ["rejected", "failed", "cancelled"];

export function gglAutopilotCancelKey(slotId: string): string {
  return `${CANCEL_PREFIX}${slotId}`;
}

function linksUrl(slotId?: string): string {
  const base = (process.env.NEXTAUTH_URL ?? "https://wesetup.ru").trim().replace(/\/+$/, "");
  return `${base}/root/seo/links${slotId ? `?slot=${encodeURIComponent(slotId)}` : ""}`;
}

function rub(value: number): string {
  return `${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₽`;
}

type Client = Pick<typeof db, "platformSetting" | "gglOrder" | "user">;

export async function readGglAutopilotState(client: Pick<typeof db, "platformSetting"> = db): Promise<{
  config: GglAutopilotConfig;
  slots: Record<string, GglAutopilotSlotState>;
  cancelled: Set<string>;
}> {
  const rows = await client.platformSetting.findMany({
    where: { OR: [{ key: GGL_AUTOPILOT_CONFIG_KEY }, { key: { startsWith: SLOT_PREFIX } }, { key: { startsWith: CANCEL_PREFIX } }] },
    select: { key: true, value: true },
  });
  let config = parseGglAutopilotConfig(null);
  const slots: Record<string, GglAutopilotSlotState> = {};
  const cancelled = new Set<string>();
  for (const row of rows) {
    if (row.key === GGL_AUTOPILOT_CONFIG_KEY) config = parseGglAutopilotConfig(row.value);
    else if (row.key.startsWith(SLOT_PREFIX)) {
      const state = parseGglAutopilotSlotState(row.value);
      if (state) slots[row.key.slice(SLOT_PREFIX.length)] = state;
    } else if (row.value === "cancelled") cancelled.add(row.key.slice(CANCEL_PREFIX.length));
  }
  for (const slotId of cancelled) {
    const state = slots[slotId];
    if (state?.status === "scheduled") slots[slotId] = { ...state, status: "cancelled", note: "Отменено вручную" };
  }
  return { config, slots, cancelled };
}

export async function saveGglAutopilotConfig(
  patch: Partial<Pick<GglAutopilotConfig, "enabled" | "monthlyBudgetRub" | "maxPriceRub" | "maxPerDay" | "delayHours">>,
  actor: PlatformActor,
  client: Pick<typeof db, "platformSetting"> = db,
): Promise<GglAutopilotConfig> {
  const current = (await readGglAutopilotState(client)).config;
  const next = parseGglAutopilotConfig(JSON.stringify({
    ...current,
    ...patch,
    enabledByUserId: actor.id,
    enabledByName: actor.name,
    updatedAt: new Date().toISOString(),
  }));
  await client.platformSetting.upsert({
    where: { key: GGL_AUTOPILOT_CONFIG_KEY },
    create: { key: GGL_AUTOPILOT_CONFIG_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

export async function cancelGglAutopilotSlot(slotId: string, client: Pick<typeof db, "platformSetting"> = db): Promise<void> {
  const key = gglAutopilotCancelKey(slotId);
  await client.platformSetting.upsert({ where: { key }, create: { key, value: "cancelled" }, update: { value: "cancelled" } });
}

async function writeSlotState(client: Pick<typeof db, "platformSetting">, slotId: string, state: GglAutopilotSlotState) {
  const key = `${SLOT_PREFIX}${slotId}`;
  await client.platformSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(state) }, update: { value: JSON.stringify(state) } });
}

export interface GglAutopilotDeps {
  client?: Client;
  loadPreflights?: typeof loadGglSlotPreflights;
  loadCandidates?: () => Promise<Array<{ id: string; scheduledDate: string; donorDomain: string | null; targetUrl: string | null }>>;
  approve?: typeof approvePlannedSlot;
  announce?: (slot: { id: string; donorDomain: string | null; targetUrl: string | null }, state: GglAutopilotSlotState) => Promise<void>;
  notify?: (text: string, dedupeKey: string) => Promise<unknown>;
}

async function defaultAnnounce(slot: { id: string; donorDomain: string | null; targetUrl: string | null }, state: GglAutopilotSlotState) {
  const time = new Date(state.buyAfter).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" });
  const text = formatAdminAlert({
    icon: "🤖",
    title: `Автопилот купит ссылку в ${time} (МСК)`,
    subtitle: "GoGetLinks",
    fields: [
      ["🌐", "Донор", escapeHtml(slot.donorDomain ?? "—")],
      ["📄", "Страница", escapeHtml(slot.targetUrl ?? "—")],
      ["💰", "Цена", rub(state.priceRub)],
    ],
    note: "Проверка перед закупкой пройдена. Если не нужно — нажмите «Отменить». Выключить автопилот совсем: сайт → SEO → Ссылки → «Автоматика».",
  });
  const chatIds = await getPlatformAdminRecipientChatIds();
  await Promise.all(chatIds.map((chatId) => sendTelegramMessage(chatId, text, {
    delivery: { kind: "ggl-autopilot-scheduled", dedupeKey: `autopilot:${slot.id}` },
    reply_markup: {
      inline_keyboard: [
        [{ text: "✖️ Отменить автопокупку", callback_data: `ggl:autopilot-cancel:${slot.id}` }],
        [{ text: "👀 Открыть слот", url: linksUrl(slot.id) }, { text: "⚙️ Автоматика", url: `${linksUrl()}?tab=automation` }],
      ],
    },
  }).catch(() => false)));
}

/**
 * One autopilot pass (called by the 10-minute GGL cron). Spends money only for slots that
 * were announced at least `delayHours` ago, were not cancelled and still pass preflight.
 */
export async function runGglAutopilot(now: Date = new Date(), deps: GglAutopilotDeps = {}): Promise<{ scheduled: number; bought: number; skipped: number }> {
  const client = deps.client ?? db;
  const { config, slots: states, cancelled } = await readGglAutopilotState(client);
  const summary = { scheduled: 0, bought: 0, skipped: 0 };
  if (!config.enabled) return summary;

  const notify = deps.notify ?? ((text: string, dedupeKey: string) => notifyPlatformAdmin(text, { kind: "ggl-autopilot", dedupeKey, email: false }));

  // Persist cancellations first so they never get bought.
  for (const slotId of cancelled) {
    const raw = await client.platformSetting.findUnique({ where: { key: `${SLOT_PREFIX}${slotId}` } });
    const stored = parseGglAutopilotSlotState(raw?.value);
    if (stored?.status === "scheduled") await writeSlotState(client, slotId, { ...stored, status: "cancelled", note: "Отменено вручную" });
  }

  const actor = config.enabledByUserId
    ? await client.user.findFirst({
        where: { id: config.enabledByUserId, isActive: true, archivedAt: null },
        select: { id: true, name: true, email: true, isRoot: true, platformSections: true },
      })
    : null;
  if (!actor || !isPlatformAdministrator(actor)) {
    await client.platformSetting.update({
      where: { key: GGL_AUTOPILOT_CONFIG_KEY },
      data: { value: JSON.stringify({ ...config, enabled: false }) },
    });
    await notify(formatAdminAlert({
      icon: "⛔",
      title: "Автопилот закупок выключен",
      subtitle: "GoGetLinks",
      lines: ["Тот, кто его включил, больше не администратор платформы. Включите автопилот заново от своего имени."],
      action: { label: "Открыть планировщик", url: linksUrl() },
    }), `autopilot-actor:${moscowDateKey(now)}`).catch(() => null);
    return summary;
  }
  const platformActor: PlatformActor = {
    id: actor.id,
    name: `Автопилот (${actor.name?.trim() || actor.email})`,
    isRoot: actor.isRoot,
    platformSections: actor.platformSections,
  };

  const candidates = await (deps.loadCandidates ?? (() => db.gglPlannedSlot.findMany({
    where: { status: "pending_approval", plan: { isActive: true, campaign: { isWesetup: true } } },
    select: { id: true, scheduledDate: true, donorDomain: true, targetUrl: true },
  })))();
  const preflights = await (deps.loadPreflights ?? loadGglSlotPreflights)({ slotIds: candidates.map((c) => c.id) });

  const monthStart = new Date(`${moscowDateKey(now).slice(0, 7)}-01T00:00:00+03:00`);
  const dayStart = new Date(`${moscowDateKey(now)}T00:00:00+03:00`);
  const monthOrders = await client.gglOrder.findMany({
    where: { campaign: { isWesetup: true }, createdAt: { gte: monthStart }, status: { notIn: DEAD_ORDER_STATUSES } },
    select: { priceRub: true },
  });
  const monthSpentRub = monthOrders.reduce((sum, order) => sum + decimalToNumber(order.priceRub), 0);
  const boughtToday = Object.values(states).filter((s) => s.status === "bought" && Date.parse(s.buyAfter) >= dayStart.getTime()).length;

  const actions = planGglAutopilot({
    config,
    now,
    candidates: candidates.map((c) => ({ slotId: c.id, scheduledDate: c.scheduledDate, preflight: preflights.get(c.id) ?? null })),
    states,
    cancelled,
    monthSpentRub,
    boughtToday,
  });
  const slotById = new Map(candidates.map((c) => [c.id, c]));

  for (const action of actions) {
    const slot = slotById.get(action.slotId) ?? { id: action.slotId, donorDomain: null, targetUrl: null };
    if (action.kind === "schedule") {
      const state: GglAutopilotSlotState = { status: "scheduled", announcedAt: now.toISOString(), buyAfter: action.buyAfter, priceRub: action.priceRub };
      await writeSlotState(client, action.slotId, state);
      await (deps.announce ?? defaultAnnounce)(slot, state).catch((error: unknown) => console.error("[ggl-autopilot] announce failed:", error));
      summary.scheduled += 1;
    } else if (action.kind === "skip") {
      const prev = states[action.slotId]!;
      await writeSlotState(client, action.slotId, { ...prev, status: "skipped", note: action.note });
      summary.skipped += 1;
      if (action.note.startsWith("Не купил")) {
        await notify(formatAdminAlert({
          icon: "⚠️",
          title: "Автопилот не купил ссылку",
          subtitle: "GoGetLinks",
          fields: [["🌐", "Донор", escapeHtml(slot.donorDomain ?? "—")]],
          lines: [escapeHtml(action.note)],
          note: "Исправьте слот и подтвердите закупку вручную.",
          action: { label: "Открыть слот", url: linksUrl(action.slotId) },
        }), `autopilot-skip:${action.slotId}`).catch(() => null);
      }
    } else {
      const prev = states[action.slotId]!;
      // Mark first: a crash mid-purchase must not buy twice; approve itself is idempotent by key.
      await writeSlotState(client, action.slotId, { ...prev, status: "failed", note: "Покупка начата, результат не записан" });
      try {
        const result = await (deps.approve ?? approvePlannedSlot)({
          slotId: action.slotId,
          idempotencyKey: `autopilot:${action.slotId}:${prev.announcedAt}`,
          actor: platformActor,
        });
        await writeSlotState(client, action.slotId, { ...prev, status: "bought", orderId: result.orderId ?? null, note: null });
        summary.bought += 1;
        await notify(formatAdminAlert({
          icon: "✅",
          title: "Автопилот отправил заявку",
          subtitle: "GoGetLinks",
          fields: [
            ["🌐", "Донор", escapeHtml(slot.donorDomain ?? "—")],
            ["📄", "Страница", escapeHtml(slot.targetUrl ?? "—")],
            ["💰", "Цена", rub(action.priceRub)],
          ],
          action: { label: "Открыть закупки", url: linksUrl(action.slotId) },
        }), `autopilot-bought:${action.slotId}`).catch(() => null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "неизвестная ошибка";
        await writeSlotState(client, action.slotId, { ...prev, status: "failed", note: message });
        await notify(formatAdminAlert({
          icon: "❌",
          title: "Автопилот: GoGetLinks не принял заявку",
          subtitle: "GoGetLinks",
          fields: [["🌐", "Донор", escapeHtml(slot.donorDomain ?? "—")]],
          lines: [escapeHtml(message)],
          action: { label: "Открыть слот", url: linksUrl(action.slotId) },
        }), `autopilot-failed:${action.slotId}`).catch(() => null);
      }
    }
  }
  return summary;
}
