"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Тайминги ролика — те же формулы, что `interpolate` и `Easing` из пакета
 * `remotion`, но без импорта пакета (Lighthouse 2026-12-11): сцену
 * (`SceneFrame`) главная рисует статичной подложкой сразу, а Remotion и
 * `@remotion/player` грузятся, только когда ролик подъезжает к экрану
 * (`remotion-stage.tsx`). Пакет не помечен `sideEffects: false`, и один
 * импорт `interpolate` тащил весь `remotion` в код главной.
 *
 * Сигнатура прежняя (`{ clamp }` вместо `extrapolateLeft/Right`), пустой
 * входной отрезок допустим. Сам номер кадра двигает `<Player>`: ролик
 * остаётся чистой функцией кадра, перемотка детерминирована — кадр 210
 * всегда выглядит одинаково, как бы зритель до него ни дошёл.
 */

export type Easing = (t: number) => number;

const cubic: Easing = (t) => t * t * t;
/** Remotion `Easing.back(s)`. */
const back = (s: number): Easing => (t) => t * t * ((s + 1) * t - s);
/** Remotion `Easing.out(f)`. */
const out = (f: Easing): Easing => (t) => 1 - f(1 - t);
/** Remotion `Easing.inOut(f)`. */
const inOut = (f: Easing): Easing => (t) => (t < 0.5 ? f(t * 2) / 2 : 1 - f((1 - t) * 2) / 2);

export const ease = {
  linear: ((t: number) => t) as Easing,
  out: out(cubic),
  inOut: inOut(cubic),
  /** Лёгкий «перелёт» — для появления карточек. back(1.4) в out-обёртке
      алгебраически совпадает с прежней формулой (c3 = c1+1). */
  outBack: out(back(1.4)),
};

/**
 * `interpolate(frame, [30, 45], [0, 1])` — линейное отображение отрезка
 * входа на отрезок выхода, по умолчанию с зажимом по краям и с
 * необязательной функцией сглаживания — как remotion.interpolate с
 * `extrapolateLeft/Right: "clamp"` (или `"extend"` при `clamp: false`).
 */
export function interpolate(
  input: number,
  [inFrom, inTo]: readonly [number, number],
  [outFrom, outTo]: readonly [number, number],
  options: { easing?: Easing; clamp?: boolean } = {}
): number {
  const { easing = ease.linear, clamp = true } = options;
  if (inTo === inFrom) return input < inFrom ? outFrom : outTo;
  let t = (input - inFrom) / (inTo - inFrom);
  if (clamp) t = Math.min(1, Math.max(0, t));
  return outFrom + easing(t) * (outTo - outFrom);
}

/** 0 → 1 на отрезке [from, from + duration] (в секундах сцены). */
export function progress(t: number, from: number, duration: number, easing: Easing = ease.out): number {
  return interpolate(t, [from, from + duration], [0, 1], { easing });
}

/** Появление и исчезновение: 0 → 1 → 0 по краям окна [from, to]. */
export function windowed(t: number, from: number, to: number, fade = 0.25): number {
  if (t < from || t > to) return 0;
  return Math.min(progress(t, from, fade), 1 - progress(t, to - fade, fade, ease.inOut));
}

export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Секция в зоне видимости и вкладка не скрыта. Вне экрана и на фоновой
 * вкладке ролик стоит: не тратит батарею и не «убегает» от зрителя.
 */
export function useOnScreen(ref: RefObject<HTMLElement | null>, threshold = 0.35): boolean {
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setInView(entry.isIntersecting);
      },
      { threshold }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, threshold]);

  useEffect(() => {
    const sync = () => setPageVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  return inView && pageVisible;
}
