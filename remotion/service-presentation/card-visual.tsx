import { Check, X } from "lucide-react";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD, GREEN, LAYOUT, MINT, RED } from "./theme";
import type { VisualItem, VisualProps } from "./types";

function Line({ item, at, offset }: { item: VisualItem; at: number; offset: number }) {
  const p = useReveal(at, offset);
  const bad = item.state === "bad";
  return (
    <div style={{ ...revealStyle(p, 22), display: "flex", alignItems: "center", gap: 24, height: 80, padding: "0 20px", borderRadius: 22, background: "rgba(255,255,255,0.05)" }}>
      <GlossyIcon icon={item.icon} size={52} state={item.state === "ok" || !item.state ? "neutral" : item.state} />
      <div style={{ flex: 1, fontSize: 34, fontWeight: 700, color: "#fff" }}>{item.label}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 20px 8px 14px", borderRadius: 999, background: bad ? "rgba(255,90,79,0.18)" : "rgba(52,211,153,0.18)", color: bad ? RED : GREEN, fontSize: 26, fontWeight: 800 }}>
        {bad ? <X size={26} strokeWidth={3.4} /> : <Check size={26} strokeWidth={3.6} />}
        {bad ? "нет" : "да"}
      </div>
    </div>
  );
}

/** Карточка интерфейса: первый пункт — шапка, остальные — строки со статусом, акцентная плашка внизу. */
export function InterfaceCard({ items, times, offset, accent }: VisualProps & { accent?: string }) {
  const [head, ...rows] = items;
  const pCard = useReveal(0.2, offset);
  const pBtn = useReveal((times[times.length - 1] ?? 0.3) + 0.4, offset);
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ ...CARD, ...revealStyle(pCard, 40), width: 1120, padding: 28, boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 14 }}>
        {head ? (
          <div style={{ display: "flex", alignItems: "center", gap: 28, paddingBottom: 16, borderBottom: "2px solid rgba(255,255,255,0.1)" }}>
            <GlossyIcon icon={head.icon} size={88} state={head.state} />
            <div style={{ fontSize: 46, fontWeight: 800, color: "#fff", letterSpacing: "-0.02em" }}>{head.label}</div>
          </div>
        ) : null}
        {rows.map((item, i) => (
          <Line key={i} item={item} at={times[i + 1]} offset={offset} />
        ))}
        {accent ? (
          <div style={{ ...revealStyle(pBtn, 20), alignSelf: "flex-start", marginTop: 8, padding: "16px 40px", borderRadius: 999, background: MINT, color: "#0b1024", fontSize: 34, fontWeight: 800 }}>{accent}</div>
        ) : null}
      </div>
    </div>
  );
}
