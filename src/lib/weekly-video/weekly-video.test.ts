import assert from "node:assert/strict";
import test from "node:test";
import { videoWeekKey } from "./schedule";
import { VIDEO_TOPICS, pickTopic, SCREEN_KEYS } from "./topics";
import { ICON_KEYS } from "./icons";
import { buildScriptInput, buildScriptInstructions, fallbackIcon, parseVideoScript, withUtm } from "./script";

const msk = (v: string) => new Date(`${v.replace(" ", "T")}:00+03:00`);

const slide = (kind: string, extra: Record<string, unknown> = {}) => ({
  kind,
  heading: "Заголовок слайда",
  say: "Это разговорный текст для озвучки слайда.",
  ...extra,
});
const kinds = ["hook", "problem", "feature", "how", "proof", "cta"];
const script = (over: Record<string, unknown> = {}) => ({
  title: "Электронные журналы вместо бумаги",
  description: "Рассказываем, как электронные журналы помогают заведению общепита вести записи без тетрадок.",
  tags: ["журналы", "общепит", "хассп"],
  slides: kinds.map((k) => slide(k)),
  ...over,
});
const fenced = (o: unknown) => "Вот сценарий:\n```json\n" + JSON.stringify(o) + "\n```\nГотово.";

test("неделя: с понедельника 08:00 МСК", () => {
  assert.equal(videoWeekKey(msk("2026-12-14 07:59")), null);
  assert.equal(videoWeekKey(msk("2026-12-14 08:00")), "2026-12-14");
  assert.equal(videoWeekKey(msk("2026-12-19 23:00")), "2026-12-14");
  assert.equal(videoWeekKey(msk("2026-12-20 12:00")), null); // воскресенье
});

test("тема: сначала неопубликованные, потом самая давняя", () => {
  assert.ok(VIDEO_TOPICS.length >= 12 && VIDEO_TOPICS.length <= 16);
  assert.equal(new Set(VIDEO_TOPICS.map((t) => t.key)).size, VIDEO_TOPICS.length);
  for (const t of VIDEO_TOPICS) for (const s of t.screens) assert.ok(SCREEN_KEYS.includes(s));
  assert.equal(pickTopic([]).key, VIDEO_TOPICS[0].key);
  const all = VIDEO_TOPICS.map((t, i) => ({ topicKey: t.key, publishedAt: new Date(2026, 0, 1 + i) }));
  assert.equal(pickTopic(all).key, VIDEO_TOPICS[0].key);
  assert.equal(pickTopic(all.slice(0, 1)).key, VIDEO_TOPICS[1].key);
});

test("тема: учитывает последнюю публикацию, а не первую", () => {
  const all = VIDEO_TOPICS.map((t, i) => ({ topicKey: t.key, publishedAt: new Date(2026, 0, 1 + i) }));
  all.push({ topicKey: VIDEO_TOPICS[0].key, publishedAt: new Date(2027, 0, 1) });
  assert.equal(pickTopic(all).key, VIDEO_TOPICS[1].key);
});

test("сценарий: валидный JSON в ```-блоке принимается", () => {
  const r = parseVideoScript(fenced(script()));
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.script.slides.length, 6);
  assert.ok(parseVideoScript(JSON.stringify(script())).ok);
});

test("сценарий: неизвестный screen отклоняется", () => {
  const o = script({ slides: kinds.map((k, i) => slide(k, i === 2 ? { screen: "billing" } : {})) });
  const r = parseVideoScript(fenced(o));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /screen/);
});

test("сценарий: выдуманная иконка заменяется по state, пункт без подписи в не-compare выбрасывается", () => {
  const items = [
    { icon: "wizard", label: "Плохо", state: "bad" },
    { icon: "wizard", label: "Хорошо", state: "ok" },
    { icon: "wizard", label: "Нейтрально", state: "neutral" },
    { icon: "wizard", label: "Без state" },
    { icon: "journal", label: "", state: "ok" },
  ];
  const o = script({ slides: kinds.map((k, i) => slide(k, i === 1 ? { visual: { type: "checklist", items } } : {})) });
  const r = parseVideoScript(fenced(o));
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.script.slides[1].visual?.items.map((i) => i.icon), ["cross", "check", "journal", "journal"]);
  assert.equal(parseVideoScript(fenced(script({ slides: kinds.map((k, i) => slide(k, i === 2 ? { screen: "billing" } : {})) }))).ok, false);
});

test("сценарий: compare с пустой подписью отклоняется целиком (половины не сдвигаются)", () => {
  const items = [
    { icon: "paper", label: "Мятые страницы", state: "bad" },
    { icon: "paper", label: "", state: "bad" },
    { icon: "check", label: "Всё в одном месте", state: "ok" },
    { icon: "phone", label: "Запись с телефона", state: "ok" },
  ];
  const o = script({ slides: kinds.map((k, i) => slide(k, i === 1 ? { visual: { type: "compare", items } } : {})) });
  assert.equal(parseVideoScript(fenced(o)).ok, false);
  // compare с выдуманной иконкой всё же принимается и держит число пунктов
  const fine = items.map((it, i) => (i === 1 ? { ...it, label: "Поиск тетрадки", icon: "wizard" } : it));
  const r = parseVideoScript(fenced(script({ slides: kinds.map((k, i) => slide(k, i === 1 ? { visual: { type: "compare", items: fine } } : {})) })));
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.script.slides[1].visual?.items.map((i) => i.icon), ["paper", "cross", "check", "phone"]);
});

test("search — допустимая иконка и есть в инструкции", () => {
  assert.ok(ICON_KEYS.includes("search"));
  assert.ok(buildScriptInstructions().includes("search"));
  assert.equal(fallbackIcon("ok"), "check");
  assert.equal(fallbackIcon("bad"), "cross");
  assert.equal(fallbackIcon("neutral"), "journal");
  assert.equal(fallbackIcon(undefined), "journal");
});

test("сценарий: первый не hook / последний не cta отклоняется", () => {
  const badFirst = script({ slides: ["problem", ...kinds.slice(1)].map((k) => slide(k)) });
  assert.equal(parseVideoScript(fenced(badFirst)).ok, false);
  const badLast = script({ slides: [...kinds.slice(0, 5), "proof"].map((k) => slide(k)) });
  const r = parseVideoScript(fenced(badLast));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /slides\.5\.kind/);
});

test("сценарий: 10 слайдов отклоняется", () => {
  const slides = [slide("hook"), ...Array.from({ length: 8 }, () => slide("feature")), slide("cta")];
  assert.equal(slides.length, 10);
  assert.equal(parseVideoScript(fenced(script({ slides }))).ok, false);
});

test("сценарий: мусор и превышение длины отклоняются", () => {
  assert.equal(parseVideoScript("нет json").ok, false);
  assert.equal(parseVideoScript("{не json}").ok, false);
  const long = script({ slides: kinds.map((k) => slide(k, { heading: "я".repeat(71) })) });
  assert.equal(parseVideoScript(fenced(long)).ok, false);
});

test("withUtm: добавляет ссылку один раз", () => {
  assert.match(withUtm("Текст", "2026-12-14"), /utm_campaign=weekly-2026-12-14/);
  assert.equal(withUtm("см. https://wesetup.ru/", "2026-12-14"), "см. https://wesetup.ru/");
  assert.equal(withUtm("см. https://www.wesetup.ru/x", "2026-12-14"), "см. https://www.wesetup.ru/x");
  assert.match(withUtm("Сервис WeSetup.ru для общепита", "2026-12-14"), /utm_campaign=weekly-2026-12-14/);
});

test("инструкция запрещает выдумывать и перечисляет ключи экранов", () => {
  const s = buildScriptInstructions();
  for (const k of SCREEN_KEYS) assert.ok(s.includes(k));
  assert.match(s, /только.*факт/i);
});

test("вход содержит тему и факты", () => {
  const s = buildScriptInput(VIDEO_TOPICS[0], {
    trialDays: 14,
    siteUrl: "https://wesetup.ru",
    plans: [{ name: "Премиум", price: "от 1 990 ₽" }],
    features: ["QR для сотрудников"],
  });
  assert.ok(s.includes(VIDEO_TOPICS[0].title) && s.includes("14") && s.includes("Премиум") && s.includes("QR"));
});

const visualSlides = (visual: unknown, chapter?: number) =>
  script({ slides: kinds.map((k, i) => slide(k, i === 2 ? { visual, ...(chapter ? { chapter } : {}) } : {})) });

test("визуал: compare/checklist с известными иконками принимаются", () => {
  const items = [
    { icon: "paper", label: "бумажный журнал", state: "bad" },
    { icon: "phone", label: "журнал в телефоне", state: "ok" },
  ];
  assert.ok(parseVideoScript(fenced(visualSlides({ type: "compare", items }, 2))).ok);
  assert.ok(parseVideoScript(fenced(visualSlides({ type: "checklist", items }))).ok);
  assert.ok(parseVideoScript(fenced(visualSlides({ type: "screen", items: [] }))).ok);
});

test("визуал: неизвестный тип, длинная подпись, 7 пунктов, глава 10 отклоняются", () => {
  const item = { icon: "journal", label: "журнал" };
  // неизвестная иконка не отклоняет сценарий (декор): заменяется на галочку, см. тест про sanitize
  assert.ok(parseVideoScript(fenced(visualSlides({ type: "icons", items: [{ icon: "unicorn", label: "x" }] }))).ok);
  assert.equal(parseVideoScript(fenced(visualSlides({ type: "pie", items: [item] }))).ok, false);
  assert.equal(parseVideoScript(fenced(visualSlides({ type: "icons", items: [{ icon: "journal", label: "я".repeat(29) }] }))).ok, false);
  assert.equal(parseVideoScript(fenced(visualSlides({ type: "icons", items: Array(7).fill(item) }))).ok, false);
  assert.equal(parseVideoScript(fenced(visualSlides({ type: "icons", items: [item] }, 10))).ok, false);
});

test("инструкция описывает визуалы и ключи иконок", () => {
  const s = buildScriptInstructions();
  for (const k of ICON_KEYS) assert.ok(s.includes(k));
  for (const t of ["icons", "checklist", "flow", "cycle", "compare", "card", "screen", "stat"]) assert.ok(s.includes(t));
});
