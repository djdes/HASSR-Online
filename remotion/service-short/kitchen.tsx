import { AbsoluteFill, useCurrentFrame } from "remotion";
import { CREAM } from "./theme";

/**
 * Фон нарисованных сцен: светлая кухня — кафельный «кабанчик», тёплый свет
 * из окна слева сверху и деревянный пол. Пол начинается на `floorY`, чтобы
 * холодильник стоял на нём, а подписи внизу шли по спокойному тёмному полу.
 * `frame` — свой отсчёт для дрейфа плитки (сцена-продолжение не должна дёргать фон на склейке).
 */
export function KitchenBg({ floorY = 1380, frame: frameProp }: { floorY?: number; frame?: number }) {
  const local = useCurrentFrame();
  const frame = frameProp ?? local;
  const drift = Math.sin(frame / 40) * 6;
  return (
    <AbsoluteFill style={{ background: CREAM, overflow: "hidden" }}>
      <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <pattern id="kitchen-tiles" width={180} height={180} patternUnits="userSpaceOnUse" patternTransform={`translate(${drift} 0)`}>
            <rect width={180} height={180} fill="#fffaf1" />
            <rect x={3} y={3} width={174} height={84} rx={10} fill="#fffdf8" stroke="#eedfc8" strokeWidth={3} />
            <rect x={-87} y={93} width={174} height={84} rx={10} fill="#fffdf8" stroke="#eedfc8" strokeWidth={3} />
            <rect x={93} y={93} width={174} height={84} rx={10} fill="#fffdf8" stroke="#eedfc8" strokeWidth={3} />
          </pattern>
          <linearGradient id="kitchen-floor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#c89a6b" />
            <stop offset="1" stopColor="#7a5236" />
          </linearGradient>
        </defs>
        <rect width={1080} height={floorY} fill="url(#kitchen-tiles)" />
        <rect y={floorY} width={1080} height={1920 - floorY} fill="url(#kitchen-floor)" />
        {/* доски пола */}
        {[0.18, 0.42, 0.7].map((k) => (
          <line key={k} x1={0} x2={1080} y1={floorY + (1920 - floorY) * k} y2={floorY + (1920 - floorY) * k} stroke="#6b462d" strokeWidth={4} opacity={0.35} />
        ))}
        <rect y={floorY - 14} width={1080} height={18} fill="#e9dcc6" />
      </svg>
      {/* тёплый свет из окна и мягкая виньетка */}
      <AbsoluteFill style={{ background: "radial-gradient(circle at 18% 6%, rgba(255,206,140,0.55), rgba(255,206,140,0) 55%)" }} />
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 40%, rgba(0,0,0,0) 55%, rgba(70,40,15,0.22) 100%)" }} />
    </AbsoluteFill>
  );
}
