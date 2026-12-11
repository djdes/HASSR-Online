import type { CSSProperties } from "react";

export const FONT = "Manrope, 'Segoe UI', system-ui, sans-serif";
export const BG = "#0b1024";
export const INDIGO = "#5566f6";
export const VIOLET = "#7a5cff";
export const MINT = "#a3f7d7";
export const GREEN = "#34d399";
export const RED = "#ff5a4f";
export const MUTED = "rgba(255,255,255,0.62)";

/** Геометрия кадра 1920×1080: полоса фразы сверху, схема по центру. */
export const LAYOUT = {
  width: 1920,
  height: 1080,
  headingTop: 56,
  phraseTop: 150,
  phraseHeight: 210,
  stageTop: 400,
  stageHeight: 580,
} as const;

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Тёмная UI-карточка, как в референсе. */
export const CARD: CSSProperties = {
  background: "linear-gradient(160deg, rgba(255,255,255,0.09), rgba(255,255,255,0.04))",
  border: "2px solid rgba(255,255,255,0.1)",
  boxShadow: "0 24px 50px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.08)",
  borderRadius: 32,
};

/** Карточка на фоне кадра без просвета: пунктир и точка уходят под неё, а не просвечивают. */
export const CARD_SOLID: CSSProperties = {
  ...CARD,
  background: `linear-gradient(160deg, rgba(255,255,255,0.09), rgba(255,255,255,0.04)), linear-gradient(${BG}, ${BG})`,
};

export type ItemState = "ok" | "bad" | "neutral";

export const STATE_GRADIENT: Record<ItemState, [string, string]> = {
  neutral: ["#7f8cff", "#4a55e8"],
  ok: ["#4be3a8", "#10a36f"],
  bad: ["#ff8a80", "#e5392e"],
};
