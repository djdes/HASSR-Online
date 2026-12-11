import type { CSSProperties } from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";

/** Пружина появления: 0 → 1 начиная с `atSec` секунд слайда. */
export function useReveal(atSec: number, offsetFrames = 0, damping = 15): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - offsetFrames - Math.round(atSec * fps), fps, config: { damping, stiffness: 150, mass: 0.8 } });
}

/** Blur-in + подъём + лёгкий scale. */
export function revealStyle(p: number, lift = 38): CSSProperties {
  const q = Math.min(1, Math.max(0, p));
  return {
    opacity: Math.min(1, q * 1.5),
    filter: q >= 0.999 ? undefined : `blur(${(1 - q) * 14}px)`,
    transform: `translateY(${(1 - p) * lift}px) scale(${0.86 + 0.14 * p})`,
  };
}
