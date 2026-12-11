import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD, LAYOUT } from "./theme";
import type { VisualItem, VisualProps } from "./types";

function Tile({ item, at, offset, width }: { item: VisualItem; at: number; offset: number; width: number }) {
  const p = useReveal(at, offset);
  return (
    <div style={{ ...CARD, ...revealStyle(p), width, height: 250, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22, padding: "0 20px", boxSizing: "border-box" }}>
      <GlossyIcon icon={item.icon} size={112} state={item.state} />
      <div style={{ fontSize: 30, fontWeight: 700, color: "#fff", textAlign: "center", lineHeight: 1.15 }}>{item.label}</div>
    </div>
  );
}

/** Сетка иконок: до 3 в ряд, до двух рядов. */
export function IconsGrid({ items, times, offset }: VisualProps) {
  const cols = items.length <= 3 ? Math.max(1, items.length) : items.length === 4 ? 2 : 3;
  const width = cols === 2 ? 420 : 400;
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 36, justifyContent: "center", width: cols * width + (cols - 1) * 36 }}>
        {items.map((item, i) => (
          <Tile key={i} item={item} at={times[i]} offset={offset} width={width} />
        ))}
      </div>
    </div>
  );
}
