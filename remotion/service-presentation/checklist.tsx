import { Check, X } from "lucide-react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD, GREEN, LAYOUT, RED, clamp } from "./theme";
import type { VisualItem, VisualProps } from "./types";

function Row({ item, at, offset }: { item: VisualItem; at: number; offset: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = useReveal(at, offset);
  // Галочка «зажигается» чуть позже появления строки.
  const lit = interpolate(frame - offset - Math.round((at + 0.45) * fps), [0, 8], [0, 1], clamp);
  const bad = item.state === "bad";
  const color = bad ? RED : GREEN;
  return (
    <div style={{ ...CARD, ...revealStyle(p, 28), height: 84, borderRadius: 26, display: "flex", alignItems: "center", gap: 26, padding: "0 28px 0 18px" }}>
      <GlossyIcon icon={item.icon} size={56} state={item.state === "ok" || !item.state ? "neutral" : item.state} />
      <div style={{ flex: 1, fontSize: 36, fontWeight: 700, color: "#fff" }}>{item.label}</div>
      <div
        style={{
          width: 52,
          height: 52,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          border: `3px solid ${lit > 0.5 ? color : "rgba(255,255,255,0.3)"}`,
          background: `rgba(${bad ? "255,90,79" : "52,211,153"},${lit * 0.95})`,
          boxShadow: lit > 0.3 ? `0 0 ${24 * lit}px ${color}99` : "none",
          transform: `scale(${1 + 0.18 * Math.sin(lit * Math.PI)})`,
        }}
      >
        {bad ? <X size={32} color="#fff" strokeWidth={3.4} style={{ opacity: lit }} /> : <Check size={32} color="#fff" strokeWidth={3.6} style={{ opacity: lit }} />}
      </div>
    </div>
  );
}

/** Чек-лист: строки появляются по речи, галочки зажигаются зелёным. */
export function Checklist({ items, times, offset }: VisualProps) {
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 1060, display: "flex", flexDirection: "column", gap: 14 }}>
        {items.map((item, i) => (
          <Row key={i} item={item} at={times[i]} offset={offset} />
        ))}
      </div>
    </div>
  );
}
