import { z } from "zod";
import { ICON_KEYS } from "./icons";
import { SCREEN_KEYS, type VideoTopic } from "./topics";

export { SCREEN_KEYS };
export type { ScreenKey, VideoTopic } from "./topics";

export const VISUAL_TYPES = ["icons", "checklist", "flow", "cycle", "compare", "card", "screen", "stat"] as const;

const visualItemSchema = z.object({
  icon: z.enum(ICON_KEYS),
  label: z.string().min(1).max(28),
  state: z.enum(["ok", "bad", "neutral"]).optional(),
});

const visualSchema = z.object({
  type: z.enum(VISUAL_TYPES),
  items: z.array(visualItemSchema).max(6),
});

export const SLIDE_KINDS = ["hook", "problem", "feature", "how", "proof", "cta"] as const;

const slideSchema = z.object({
  kind: z.enum(SLIDE_KINDS),
  heading: z.string().min(1).max(70),
  body: z.string().max(220).optional(),
  bullets: z.array(z.string().min(1).max(60)).max(4).optional(),
  stat: z.string().max(12).optional(),
  screen: z.enum(SCREEN_KEYS).optional(),
  chapter: z.number().int().min(1).max(9).optional(),
  visual: visualSchema.optional(),
  say: z.string().min(20).max(400),
});

export const videoScriptSchema = z
  .object({
    title: z.string().min(10).max(100),
    description: z.string().min(50).max(5000),
    tags: z.array(z.string().min(1).max(30)).min(3).max(15),
    slides: z.array(slideSchema).min(6).max(9),
  })
  .superRefine((s, ctx) => {
    if (s.slides[0]?.kind !== "hook") {
      ctx.addIssue({ code: "custom", message: "первый слайд должен быть hook", path: ["slides", 0, "kind"] });
    }
    const last = s.slides.length - 1;
    if (s.slides[last]?.kind !== "cta") {
      ctx.addIssue({ code: "custom", message: "последний слайд должен быть cta", path: ["slides", last, "kind"] });
    }
  });

export type VideoScript = z.infer<typeof videoScriptSchema>;

export type VideoFacts = {
  trialDays: number;
  siteUrl: string;
  plans: Array<{ name: string; price: string }>;
  features: string[];
};

/** JSON из ```-блока либо от первой `{` до последней `}`. */
function extractJson(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : raw;
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return source.slice(start, end + 1);
}

/** Замена выдуманной ИИ иконки: ok -> check, bad -> cross, иначе нейтральная (никогда не «галочка»). */
export function fallbackIcon(state: unknown): "check" | "cross" | "journal" {
  return state === "ok" ? "check" : state === "bad" ? "cross" : "journal";
}

/**
 * Иконка и пустая подпись — декор, а не факт: выдуманную иконку заменяем (`fallbackIcon`), пункт без подписи выбрасываем.
 * Исключение — `compare`: половины «было/стало» определяются позицией, выброс пункта сдвинул бы «bad» в «стало» и
 * перевернул смысл, поэтому такой сценарий остаётся как есть и отклоняется схемой (обычный повтор).
 */
function sanitizeVisualItems(data: unknown): unknown {
  const slides = (data as { slides?: unknown } | null)?.slides;
  if (!Array.isArray(slides)) return data;
  for (const slide of slides) {
    const visual = (slide as { visual?: { type?: unknown; items?: unknown } } | null)?.visual;
    const items = visual?.items;
    if (!visual || !Array.isArray(items)) continue;
    const isEmpty = (item: unknown) => !!item && typeof item === "object" && typeof (item as { label?: unknown }).label === "string" && !(item as { label: string }).label.trim();
    const fixed = items.map((item) => {
      if (!item || typeof item !== "object") return item;
      const it = item as { icon?: unknown; state?: unknown };
      if (typeof it.icon === "string" && !(ICON_KEYS as readonly string[]).includes(it.icon)) return { ...it, icon: fallbackIcon(it.state) };
      return item;
    });
    visual.items = visual.type === "compare" ? fixed : fixed.filter((item) => !isEmpty(item));
  }
  return data;
}

export function parseVideoScript(raw: string): { ok: true; script: VideoScript } | { ok: false; error: string } {
  const json = extractJson(raw);
  if (!json) return { ok: false, error: "в ответе нет JSON" };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: "JSON не разобран" };
  }
  const res = videoScriptSchema.safeParse(sanitizeVisualItems(data));
  if (!res.success) {
    const error = res.error.issues.map((i) => `${i.path.join(".") || "script"}: ${i.message}`).join("; ");
    return { ok: false, error };
  }
  return { ok: true, script: res.data };
}

export function buildScriptInstructions(): string {
  return [
    "Ты сценарист коротких обзоров B2B-сервиса WeSetup (электронные журналы СанПиН и ХАССП для общепита).",
    "Аудитория: владелец, управляющий или технолог заведения общепита. Тон спокойный и предметный, без хайпа.",
    "Пиши только факты из блока «Факты»: цифры, цены, сроки и возможности бери оттуда и ничего не выдумывай.",
    "Не обещай того, чего нет в фактах; нельзя писать «гарантируем отсутствие штрафов» и подобные гарантии.",
    "Сценарий для видео 16:9: от 6 до 9 слайдов, первый слайд kind=hook, последний kind=cta.",
    `Допустимые kind слайдов: ${SLIDE_KINDS.join(", ")}.`,
    `Поле screen (необязательное) — один из ключей экранов продукта: ${SCREEN_KEYS.join(", ")}. Других значений быть не должно.`,
    "Поля слайда: kind, heading (до 70 знаков), body (до 220), bullets (до 4 пунктов по 60 знаков), stat (до 12 знаков), screen, say.",
    "Поле visual (необязательное) — схема под фразой: {type, items}. items — 0–6 пунктов {icon, label до 28 знаков, state ok|bad|neutral}.",
    `Типы visual.type: icons — сетка иконок (перечень возможностей); checklist — чек-лист с галочками; flow — поток со стрелками (шаги по порядку); cycle — цикл по окружности (повторяющийся процесс); compare — «было/стало»: первая половина items «было» (state bad), вторая «стало» (state ok); card — карточка интерфейса; screen — скриншот продукта из поля screen (items пустой); stat — крупная цифра из поля stat (items пустой).`,
    `Ключи icon (только из списка): ${ICON_KEYS.join(", ")}.`,
    "Поле chapter (необязательное, 1–9) — номер главы для слайдов, открывающих новый смысловой блок; нумеруй подряд.",
    "Не ставь visual на каждый слайд подряд одного типа: чередуй типы; на слайде с cta visual не нужен.",
    "say — разговорная речь диктора для озвучки этого слайда, 20–400 знаков; числа можно писать цифрами.",
    "Поля верхнего уровня: title (10–100 знаков), description (50–5000, абзацы для описания ролика), tags (3–15 тегов до 30 знаков), slides.",
    "Ответ — только JSON по этой схеме, без пояснений и без текста вокруг.",
  ].join("\n");
}

export function buildScriptInput(topic: VideoTopic, facts: VideoFacts): string {
  return [
    `Тема: ${topic.title}`,
    `Ракурс: ${topic.angle}`,
    `Подходящие экраны: ${topic.screens.join(", ")}`,
    "",
    "Факты:",
    `- Сайт: ${facts.siteUrl}`,
    `- Бесплатный период: ${facts.trialDays} дн.`,
    ...facts.plans.map((p) => `- Тариф «${p.name}»: ${p.price}`),
    ...facts.features.map((f) => `- ${f}`),
  ].join("\n");
}

/** Добавляет ссылку с UTM, если в описании ещё нет ссылки на wesetup.ru. */
export function withUtm(description: string, weekKey: string): string {
  if (/https?:\/\/(www\.)?wesetup\.ru/i.test(description)) return description;
  const url = `https://wesetup.ru/?utm_source=video&utm_medium=youtube&utm_campaign=weekly-${weekKey}`;
  return `${description.trimEnd()}\n\n${url}`;
}
