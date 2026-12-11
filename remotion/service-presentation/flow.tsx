import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD, LAYOUT, MINT, clamp } from "./theme";
import type { VisualItem, VisualProps } from "./types";

const GAP = 84;

function Node({ item, at, offset, width }: { item: VisualItem; at: number; offset: number; width: number }) {
  const p = useReveal(at, offset);
  return (
    <div style={{ ...CARD, ...revealStyle(p), width, height: 270, boxSizing: "border-box", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22, padding: "0 14px" }}>
      <GlossyIcon icon={item.icon} size={104} state={item.state} />
      <div style={{ fontSize: 28, fontWeight: 700, color: "#fff", textAlign: "center", lineHeight: 1.15 }}>{item.label}</div>
    </div>
  );
}

/** Пунктирная стрелка между карточками: прорисовывается к моменту появления следующей. */
function Arrow({ at, offset }: { at: number; offset: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const draw = interpolate(frame - offset - Math.round((at - 0.35) * fps), [0, 12], [0, 1], clamp);
  const len = GAP - 20;
  return (
    <svg width={GAP} height={40} viewBox={`0 0 ${GAP} 40`} style={{ flex: "none", overflow: "visible" }}>
      <line x1={6} y1={20} x2={6 + len} y2={20} stroke={MINT} strokeWidth={4} strokeLinecap="round" strokeDasharray="10 9" strokeDashoffset={0} style={{ clipPath: `inset(0 ${(1 - draw) * 100}% 0 0)` }} />
      <path d={`M ${GAP - 26} 8 L ${GAP - 8} 20 L ${GAP - 26} 32`} fill="none" stroke={MINT} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" opacity={draw} />
    </svg>
  );
}

/** Поток: карточки слева направо, между ними пунктирные стрелки. */
export function Flow({ items, times, offset }: VisualProps) {
  const n = Math.max(1, items.length);
  const width = Math.min(300, Math.floor((1740 - (n - 1) * GAP) / n));
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", alignItems: "center" }}>
        {items.map((item, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center" }}>
            {i > 0 ? <Arrow at={times[i]} offset={offset} /> : null}
            <Node item={item} at={times[i]} offset={offset} width={width} />
          </div>
        ))}
      </div>
    </div>
  );
}
