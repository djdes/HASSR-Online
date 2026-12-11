import type { CSSProperties } from "react";
import { interpolate, useCurrentFrame } from "remotion";

import { revealStyle, useReveal } from "./motion";
import { INDIGO, LAYOUT, MINT, MUTED, VIOLET } from "./theme";

const GRADIENT: CSSProperties = {
  backgroundImage: `linear-gradient(100deg, ${MINT} 0%, #c9b8ff 100%)`,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
};

/** Крупная цифра на мягком свечении; под ней поясняющая строка. */
export function Stat({ stat, note, offset }: { stat: string; note?: string; offset: number }) {
  const frame = useCurrentFrame() - offset;
  const p = useReveal(0.25, offset, 12);
  const pNote = useReveal(0.9, offset);
  const glow = interpolate(Math.sin(frame / 24), [-1, 1], [0.28, 0.46]);
  const size = stat.length > 8 ? 190 : stat.length > 5 ? 240 : 300;
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 28 }}>
      <div style={{ position: "relative", display: "grid", placeItems: "center" }}>
        <div style={{ position: "absolute", width: 1200, height: 460, borderRadius: "50%", background: `radial-gradient(ellipse, ${VIOLET}, ${INDIGO}00 70%)`, opacity: glow * Math.min(1, p), filter: "blur(30px)" }} />
        <div style={{ ...revealStyle(p, 30), ...GRADIENT, fontSize: size, fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1.05, padding: "0 20px" }}>{stat}</div>
      </div>
      {note ? <div style={{ ...revealStyle(pNote, 20), maxWidth: 1300, textAlign: "center", fontSize: 42, fontWeight: 600, color: MUTED, lineHeight: 1.25 }}>{note}</div> : null}
    </div>
  );
}
