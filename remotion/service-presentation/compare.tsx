import { ArrowRight } from "lucide-react";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { CARD, GREEN, LAYOUT, MINT, MUTED, RED } from "./theme";
import type { VisualItem, VisualProps } from "./types";

function Row({ item, at, offset, state }: { item: VisualItem; at: number; offset: number; state: "ok" | "bad" }) {
  const p = useReveal(at, offset);
  return (
    <div style={{ ...CARD, ...revealStyle(p, 28), height: 104, borderRadius: 28, display: "flex", alignItems: "center", gap: 24, padding: "0 28px 0 20px", borderColor: state === "ok" ? `${GREEN}66` : `${RED}55` }}>
      <GlossyIcon icon={item.icon} size={64} state={item.state ?? state} />
      <div style={{ fontSize: 34, fontWeight: 700, color: "#fff", lineHeight: 1.12 }}>{item.label}</div>
    </div>
  );
}

function Column({ title, color, rows, state, times, offset, from }: { title: string; color: string; rows: VisualItem[]; state: "ok" | "bad"; times: number[]; offset: number; from: number }) {
  const p = useReveal(times[from] ?? 0.3, offset);
  return (
    <div style={{ width: 700, display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ ...revealStyle(p, 16), fontSize: 30, fontWeight: 800, letterSpacing: "0.14em", textTransform: "uppercase", color, paddingLeft: 8 }}>{title}</div>
      {rows.map((item, i) => (
        <Row key={i} item={item} at={times[from + i]} offset={offset} state={state} />
      ))}
    </div>
  );
}

/** «Было / стало»: первая половина items слева, вторая справа, между ними стрелка. */
export function Compare({ items, times, offset }: VisualProps) {
  const half = Math.floor(items.length / 2);
  const was = items.slice(0, half);
  const became = items.slice(half);
  const arrow = useReveal(times[half] ?? 0.6, offset);
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center", gap: 56 }}>
      {was.length ? (
        <>
          <Column title="было" color={MUTED} rows={was} state="bad" times={times} offset={offset} from={0} />
          <div style={{ ...revealStyle(arrow, 0), width: 96, height: 96, borderRadius: "50%", background: MINT, display: "grid", placeItems: "center", boxShadow: `0 0 48px ${MINT}66`, flex: "none" }}>
            <ArrowRight size={54} color="#0b1024" strokeWidth={2.8} />
          </div>
        </>
      ) : null}
      <Column title="стало" color={GREEN} rows={became} state="ok" times={times} offset={offset} from={half} />
    </div>
  );
}
