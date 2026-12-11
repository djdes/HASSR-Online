import { interpolate, useCurrentFrame } from "remotion";

import type { IconKey } from "@/lib/weekly-video/icons";
import type { ItemState } from "./theme";

import { GlossyIcon } from "./glossy-icon";
import { revealStyle, useReveal } from "./motion";
import { LAYOUT, MINT } from "./theme";

const KIND_ICON: Record<string, { icon: IconKey; state: ItemState }> = {
  hook: { icon: "rocket", state: "neutral" },
  problem: { icon: "alert", state: "bad" },
  feature: { icon: "shield", state: "neutral" },
  how: { icon: "phone", state: "neutral" },
  proof: { icon: "chart", state: "ok" },
  cta: { icon: "rocket", state: "neutral" },
};

/** Запасной визуал для слайда без схемы: крупная иконка вида слайда с кольцами-пульсом. */
export function Fallback({ kind, offset }: { kind: string; offset: number }) {
  const frame = useCurrentFrame() - offset;
  const p = useReveal(0.2, offset, 12);
  const { icon, state } = KIND_ICON[kind] ?? KIND_ICON.feature;
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "grid", placeItems: "center" }}>
      <div style={{ position: "relative", display: "grid", placeItems: "center" }}>
        {[0, 1].map((k) => {
          const t = ((frame + k * 45) % 90) / 90;
          return <div key={k} style={{ position: "absolute", width: 300, height: 300, borderRadius: "50%", border: `3px solid ${MINT}`, opacity: interpolate(t, [0, 0.2, 1], [0, 0.35, 0], { extrapolateRight: "clamp" }), transform: `scale(${1 + t * 0.9})` }} />;
        })}
        <div style={revealStyle(p, 30)}>
          <GlossyIcon icon={icon} size={260} state={state} />
        </div>
      </div>
    </div>
  );
}
