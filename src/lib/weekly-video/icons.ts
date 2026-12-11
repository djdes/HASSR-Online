/**
 * Ключи иконок для визуалов слайда. ИИ-сценарист выбирает из этого списка;
 * сопоставление с lucide — в `remotion/service-presentation/icon-map.tsx`
 * (здесь только строки, чтобы сервер не тянул React-иконки).
 */
export const ICON_KEYS = [
  "journal",
  "thermometer",
  "fridge",
  "sensor",
  "qr",
  "phone",
  "bell",
  "alert",
  "check",
  "cross",
  "clock",
  "calendar",
  "pdf",
  "inspector",
  "fine",
  "staff",
  "chef",
  "cleaning",
  "soap",
  "shield",
  "chart",
  "building",
  "network",
  "paper",
  "pen",
  "bot",
  "telegram",
  "report",
  "money",
  "rocket",
  "search",
] as const;

export type IconKey = (typeof ICON_KEYS)[number];
