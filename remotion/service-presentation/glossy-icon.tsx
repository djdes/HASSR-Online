import { ICON_COMPONENTS } from "./icon-map";
import { STATE_GRADIENT, type ItemState } from "./theme";
import type { IconKey } from "@/lib/weekly-video/icons";

/** «Глянцевая объёмная» иконка: плитка с градиентом, бликом и тенью, глиф lucide. */
export function GlossyIcon({ icon, size = 96, state = "neutral" }: { icon: IconKey; size?: number; state?: ItemState }) {
  const Glyph = ICON_COMPONENTS[icon];
  const [a, b] = STATE_GRADIENT[state];
  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        flex: "none",
        borderRadius: size * 0.3,
        display: "grid",
        placeItems: "center",
        background: `linear-gradient(150deg, ${a}, ${b})`,
        boxShadow: `0 ${size * 0.14}px ${size * 0.3}px ${b}88, inset 0 -${size * 0.06}px ${size * 0.1}px rgba(0,0,0,0.25), inset 0 ${size * 0.03}px 0 rgba(255,255,255,0.45)`,
        overflow: "hidden",
      }}
    >
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: "52%", background: "linear-gradient(180deg, rgba(255,255,255,0.38), rgba(255,255,255,0))", borderRadius: `${size * 0.3}px ${size * 0.3}px 60% 60% / ${size * 0.3}px ${size * 0.3}px 25% 25%` }} />
      <Glyph size={size * 0.52} color="#fff" strokeWidth={2.2} style={{ position: "relative", filter: "drop-shadow(0 3px 4px rgba(0,0,0,0.3))" }} />
    </div>
  );
}
