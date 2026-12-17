import type { ServiceShortProps, ShortBeat } from "./service-short";

/**
 * Пример шортса для студии и пробного рендера: «Журнал задним числом».
 * Ассеты (сцены, голос, звуки) — по путям относительно public-dir рендера.
 */
const photo = (src: string, focus: [number, number], zoom: number, dim?: number): ShortBeat["visual"] => ({ kind: "photo", src, focus, zoom, dim });

export const SHORT_DEMO_BEATS: ShortBeat[] = [
  { start: 0, visual: photo("short/s1.jpg", [0.5, 0.4], 1.15), sfx: "tick" },
  { start: 2.9, visual: photo("short/s1.jpg", [0.42, 0.55], 1.35), sfx: "hit" },
  { start: 4.39, visual: photo("short/s2.jpg", [0.6, 0.5], 1.12), sfx: "whoosh" },
  { start: 5.71, visual: photo("short/s2.jpg", [0.45, 0.55], 1.3), sfx: "pop" },
  { start: 6.95, visual: photo("short/s2.jpg", [0.75, 0.4], 1.25), sfx: "pop" },
  { start: 7.84, visual: photo("short/s2.jpg", [0.3, 0.6], 1.4, 0.15), sfx: "pop" },
  { start: 9.02, visual: photo("short/s3.jpg", [0.3, 0.35], 1.1), sfx: "scratch" },
  { start: 10.77, visual: photo("short/s3.jpg", [0.28, 0.3], 1.5), sfx: "whoosh" },
  {
    start: 12.17,
    visual: { kind: "stamps", src: "short/s3.jpg", items: [{ text: "Штраф", at: 12.17 }, { text: "Предписание", at: 12.93 }, { text: "Повторная проверка", at: 13.83 }] },
    sfx: "hit",
  },
  { start: 15.17, visual: { kind: "brand" }, sfx: "whoosh" },
  { start: 16.61, visual: photo("short/s4.jpg", [0.6, 0.4], 1.15), sfx: "whoosh" },
  { start: 18.08, visual: photo("short/s4.jpg", [0.6, 0.42], 1.45), sfx: "pop" },
  { start: 19.12, visual: { kind: "phone", src: "short/s4.jpg", screen: "saved" }, sfx: "ding" },
  { start: 21.97, visual: photo("short/s6.jpg", [0.7, 0.45], 1.2), sfx: "whoosh" },
  { start: 24.39, visual: { kind: "phone", src: "short/s6.jpg", screen: "alert" }, sfx: "ding" },
  { start: 26.59, visual: photo("short/s5.jpg", [0.6, 0.4], 1.15), sfx: "whoosh" },
  { start: 28.03, visual: { kind: "phone", src: "short/s5.jpg", screen: "journals" }, sfx: "pop" },
  { start: 29.99, visual: { kind: "cta", note: "14 дней бесплатно" }, sfx: "hit" },
];

export const SHORT_DEMO_PROPS: ServiceShortProps = {
  voiceSrc: "short/voice.mp3",
  words: [],
  accents: ["пустой", "магия", "ручкой", "пять", "понимает", "по-другому", "qr-код", "готова", "сразу", "телефона", "сетап", "бесплатно"],
  beats: SHORT_DEMO_BEATS,
  musicSrc: "short/beat.mp3",
  sfx: { whoosh: "short/whoosh.mp3", hit: "short/hit.mp3", ding: "short/ding.mp3", pop: "short/pop.mp3", scratch: "short/scratch.mp3", tick: "short/tick.mp3" },
  cues: [
    { at: 12.93, sfx: "hit" },
    { at: 13.83, sfx: "hit" },
  ],
  durationSec: 34.6,
};

/**
 * Пробный прогон нарисованных сцен ролика №3 «Салат с майонезом» без голоса:
 * `saladClock` (question → timer → shrink) и `coldDisplay`. Подписи — заглушка,
 * чтобы видеть, что сцены не залезают в полосу субтитров.
 */
export const SALAD_DEMO_PROPS: ServiceShortProps = {
  voiceSrc: null,
  words: [
    { text: "А", start: 0.35, end: 0.45 },
    { text: "вы", start: 0.45, end: 0.6 },
    { text: "знаете,", start: 0.6, end: 0.9 },
    { text: "сколько", start: 0.9, end: 1.2 },
    { text: "живёт", start: 1.2, end: 1.5 },
    { text: "салат", start: 1.5, end: 1.8 },
    { text: "с", start: 1.8, end: 1.85 },
    { text: "майонезом?", start: 1.85, end: 2.5 },
    { text: "не", start: 4.0, end: 4.1 },
    { text: "больше", start: 4.1, end: 4.4 },
    { text: "двенадцати", start: 4.4, end: 4.9 },
    { text: "часов", start: 4.9, end: 5.3 },
    { text: "всего", start: 8.8, end: 9.1 },
    { text: "шесть.", start: 9.1, end: 9.6 },
    { text: "вчерашние", start: 12.6, end: 13.1 },
    { text: "салаты", start: 13.1, end: 13.5 },
    { text: "нельзя.", start: 13.8, end: 14.3 },
  ],
  accents: ["двенадцати", "шесть", "нельзя"],
  beats: [
    { start: 0, visual: { kind: "saladClock", mode: "question", dollopAt: 1.9 } },
    { start: 2.8, visual: { kind: "saladClock", mode: "timer", ringFullAt: 4.4 }, sfx: "tick" },
    { start: 6.0, visual: { kind: "saladClock", mode: "shrink", eggsAt: 6.8, peasAt: 7.5, canAt: 8.1, ringHalfAt: 9.1 }, sfx: "pop" },
    { start: 10.5, visual: { kind: "coldDisplay", dishesAt: 10.9, glowAt: 11.4, yesterdayAt: 12.6, crossAt: 13.8 }, sfx: "hit" },
    { start: 15.6, visual: { kind: "cta" } },
  ],
  musicSrc: null,
  sfx: {},
  durationSec: 17.2,
};
