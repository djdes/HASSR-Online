import { Img, interpolate, staticFile, useCurrentFrame } from "remotion";

import type { ScreenKey } from "@/lib/weekly-video/topics";

import { revealStyle, useReveal } from "./motion";
import { INDIGO, LAYOUT, VIOLET, clamp } from "./theme";

const W = 1240;
const H = LAYOUT.stageHeight - 20;
const BAR = 48;

/** Скриншот продукта в окне браузера: плавный наезд и сдвиг внутри рамки. */
export function Screen({ screen, offset }: { screen: ScreenKey; offset: number }) {
  const frame = useCurrentFrame() - offset;
  const p = useReveal(0.2, offset, 18);
  const drift = interpolate(frame, [0, 240], [1, 1.07], clamp);
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ position: "relative", width: W, height: H, ...revealStyle(p, 50) }}>
        <div style={{ position: "absolute", inset: -40, borderRadius: 60, background: `radial-gradient(ellipse at 50% 50%, ${INDIGO}55, ${VIOLET}00 70%)`, filter: "blur(24px)" }} />
        <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 28, overflow: "hidden", background: "#0e1430", border: "2px solid rgba(255,255,255,0.14)", boxShadow: "0 40px 90px rgba(0,0,0,0.55)" }}>
          <div style={{ height: BAR, display: "flex", alignItems: "center", gap: 10, padding: "0 20px", background: "rgba(255,255,255,0.07)", borderBottom: "2px solid rgba(255,255,255,0.08)" }}>
            {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
              <span key={c} style={{ width: 14, height: 14, borderRadius: "50%", background: c }} />
            ))}
            <span style={{ marginLeft: 24, padding: "4px 22px", borderRadius: 999, background: "rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.6)", fontSize: 22, fontWeight: 600 }}>wesetup.ru</span>
          </div>
          <div style={{ position: "absolute", top: BAR, left: 0, right: 0, bottom: 0, overflow: "hidden" }}>
            <Img src={staticFile(`landing/screens/2026-11-21/${screen}-desktop.webp`)} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top left", transform: `scale(${drift})`, transformOrigin: "20% 15%" }} />
          </div>
        </div>
      </div>
    </div>
  );
}
