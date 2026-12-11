import { RefreshCw } from "lucide-react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD_SOLID, LAYOUT, MINT, clamp } from "./theme";
import type { VisualItem, VisualProps } from "./types";

const RX = 560;
const RY = 190;
const CARD_W = 270;
const CARD_H = 176;

function Node({ item, x, y, at, offset }: { item: VisualItem; x: number; y: number; at: number; offset: number }) {
  const p = useReveal(at, offset);
  return (
    <div style={{ position: "absolute", left: x - CARD_W / 2, top: y - CARD_H / 2, width: CARD_W, height: CARD_H, ...CARD_SOLID, ...revealStyle(p, 24), boxSizing: "border-box", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: "0 14px" }}>
      <GlossyIcon icon={item.icon} size={72} state={item.state} />
      <div style={{ fontSize: 27, fontWeight: 700, color: "#fff", textAlign: "center", lineHeight: 1.12 }}>{item.label}</div>
    </div>
  );
}

/** Цикл: карточки по пунктирной окружности (вытянутой под 16:9), кольцо прорисовывается. */
export function Cycle({ items, times, offset }: VisualProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cx = LAYOUT.width / 2;
  const cy = LAYOUT.stageHeight / 2;
  const n = Math.max(1, items.length);
  const draw = interpolate(frame - offset, [0, 1.6 * fps], [0, 1], clamp);
  const spin = (frame / fps) * 14;
  const dotAngle = (spin * Math.PI) / 180 - Math.PI / 2;
  return (
    <div style={{ position: "relative", height: LAYOUT.stageHeight, width: LAYOUT.width }}>
      <svg width={LAYOUT.width} height={LAYOUT.stageHeight} style={{ position: "absolute", inset: 0 }}>
        <ellipse cx={cx} cy={cy} rx={RX} ry={RY} fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth={3} strokeLinecap="round" strokeDasharray={`3 13`} style={{ opacity: draw, clipPath: `inset(0 ${(1 - draw) * 100}% 0 0)` }} />
        <circle cx={cx + RX * Math.cos(dotAngle)} cy={cy + RY * Math.sin(dotAngle)} r={9} fill={MINT} style={{ filter: `drop-shadow(0 0 10px ${MINT})`, opacity: draw }} />
      </svg>
      <div style={{ position: "absolute", left: cx - 54, top: cy - 54, width: 108, height: 108, display: "grid", placeItems: "center", opacity: 0.85 * draw, transform: `rotate(${spin * 1.5}deg)` }}>
        <RefreshCw size={84} color={MINT} strokeWidth={1.8} />
      </div>
      {items.map((item, i) => {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        return <Node key={i} item={item} x={cx + RX * Math.cos(a)} y={cy + RY * Math.sin(a)} at={times[i]} offset={offset} />;
      })}
    </div>
  );
}
