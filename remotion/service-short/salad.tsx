import type { ReactNode } from "react";
import { AbsoluteFill, Easing, interpolate, interpolateColors, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { KitchenBg } from "./kitchen";
import { FridgeArt, layoutItems } from "./fridge";
import { FONT, NAVY, RED, YELLOW, clamp } from "./theme";

/**
 * Салат с майонезом (ролик №3): миска салата из сырых овощей и банка майонеза
 * на столешнице, та же миска в холодильнике рядом с кухонным таймером (12 часов);
 * яйца, горошек и банка превращают её в оливье (6 часов). Плюс
 * холодильная витрина кафе со «вчерашним» салатом. Стиль — как у холодильника:
 * 2D, светлая кухня, мягкие тени, всё падает на своё слово с отскоком.
 * Все времена в пропсах — секунды ролика.
 */

export type SaladClockMode = "question" | "timer" | "shrink";

const FALL = 9;
/** «Не случится»: кадр далеко за концом бита (interpolate не принимает Infinity). */
const NEVER = 1e6;

/** Кадр события от начала бита. Не задано — `fallback` (обычно «уже случилось»). */
const eventFrame = (at: number | undefined, beatStart: number, fps: number, fallback = -1000) => (at === undefined ? fallback : Math.round((at - beatStart) * fps));

/** Детерминированный «шум» 0…1 — раскладка кубиков одинакова в каждом кадре. */
const rnd = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Падение с отскоком (как у продуктов на полке): поза предмета на кадре `f` от начала падения. */
function dropPose(f: number, dist: number) {
  if (f < 0) return null;
  let y = 0;
  let sx = 1;
  let sy = 1;
  let rot = 0;
  let near = 1;
  if (f < FALL) {
    const p = f / FALL;
    y = -dist * (1 - p * p);
    sx = 0.95;
    sy = 1.06;
    rot = (1 - p) * -7;
    near = p * p;
  } else {
    const g = f - FALL;
    const squash = Math.exp(-g / 3.2) * Math.cos(g * 1.3) * 0.16;
    sx = 1 + squash;
    sy = 1 - squash;
    rot = Math.exp(-g / 5) * Math.sin(g * 0.9) * 4;
  }
  const g = f - FALL;
  return { y, sx, sy, rot, near, fade: Math.min(1, f / 3), puff: g >= 0 && g < 10 ? g / 10 : null };
}

/** Предмет падает в точку (0, 0) своей группы: тень, отскок и белые облачка при приземлении. */
function Drop({ f, dist, shadowW, children, puffW = 60 }: { f: number; dist: number; shadowW: number; children: ReactNode; puffW?: number }) {
  const pose = dropPose(f, dist);
  if (!pose) return null;
  return (
    <g opacity={pose.fade}>
      {shadowW > 0 ? <ellipse cx={0} cy={2} rx={shadowW * (0.55 + 0.45 * pose.near)} ry={shadowW * 0.12} fill="#3a2414" opacity={0.22 * pose.near} /> : null}
      <g transform={`translate(0 ${pose.y}) rotate(${pose.rot}) scale(${pose.sx} ${pose.sy})`}>{children}</g>
      {pose.puff !== null
        ? [-1, 1].map((side) => (
            <g key={side} opacity={1 - pose.puff!}>
              <circle cx={side * (puffW + pose.puff! * 50)} cy={-8 - pose.puff! * 20} r={10 * (1 - pose.puff! * 0.6)} fill="#fff" />
              <circle cx={side * (puffW * 0.7 + pose.puff! * 34)} cy={-24 - pose.puff! * 30} r={7 * (1 - pose.puff! * 0.6)} fill="#fff" />
            </g>
          ))
        : null}
    </g>
  );
}

/* ---------------------------------------------------------------------
 * Рисунки: салат в стеклянной миске, банка майонеза, яйца, горошек, банка
 * ------------------------------------------------------------------- */

type PieceKind = "potato" | "carrot" | "pickle" | "egg" | "pea" | "meat" | "cucumber" | "tomato" | "cabbage" | "leaf";
const PIECE_COLORS: Record<PieceKind, { face: string; side: string }> = {
  potato: { face: "#f4e2a6", side: "#d9c07c" },
  carrot: { face: "#f59a3a", side: "#d27a20" },
  pickle: { face: "#8db04f", side: "#5f8a2e" },
  egg: { face: "#fffdf3", side: "#e2dcc6" },
  pea: { face: "#72c04a", side: "#4f9a30" },
  meat: { face: "#e7b9a6", side: "#c48f7b" },
  cucumber: { face: "#d8eeb0", side: "#3f7d2a" },
  tomato: { face: "#ef4b3a", side: "#b8281f" },
  cabbage: { face: "#eef6d6", side: "#c9dea0" },
  leaf: { face: "#62b04a", side: "#3f8a30" },
};
/** Салат в миске — только сырые овощи: огурец, помидор, капуста, зелень (никаких яиц и горошка). */
const PIECE_MIX: PieceKind[] = ["cucumber", "cucumber", "tomato", "tomato", "cabbage", "cabbage", "cabbage", "leaf", "cucumber", "tomato", "leaf", "cabbage"];

/** Обод миски: задний край y = −176, передний — −124. Горка салата — до y ≈ −218. */
const RIM_Y = -150;
const SALAD_CLIP = "M-186,-150 C-150,-246 150,-246 186,-150 C181,-60 120,-18 70,-16 L-70,-16 C-120,-18 -181,-60 -186,-150Z";

const PIECES = Array.from({ length: 96 }, (_, i) => {
  const u = rnd(i) * 2 - 1;
  const x = u * 176;
  const top = RIM_Y - 70 * (1 - u * u);
  const y = top + 6 + rnd(i + 100) * (-24 - top - 6);
  const kind = PIECE_MIX[Math.floor(rnd(i + 200) * PIECE_MIX.length)];
  return { x, y, kind, rot: rnd(i + 300) * 70 - 35, size: kind === "cabbage" ? 26 + rnd(i + 400) * 8 : kind === "cucumber" ? 19 + rnd(i + 400) * 5 : 17 + rnd(i + 400) * 6 };
}).sort((a, b) => a.y - b.y);

function Piece({ x, y, kind, rot, size, dull = 0 }: { x: number; y: number; kind: PieceKind; rot: number; size: number; dull?: number }) {
  const c = PIECE_COLORS[kind];
  const face = dull ? interpolateColors(dull, [0, 1], [c.face, "#b9a988"]) : c.face;
  const side = dull ? interpolateColors(dull, [0, 1], [c.side, "#8f7f62"]) : c.side;
  if (kind === "cucumber") {
    // кружок огурца: тёмная кожица, светлая мякоть, семечки
    const r = size / 2;
    return (
      <g transform={`rotate(${rot} ${x} ${y})`}>
        <ellipse cx={x} cy={y + 3} rx={r} ry={r * 0.82} fill={side} />
        <ellipse cx={x} cy={y} rx={r} ry={r * 0.82} fill={side} />
        <ellipse cx={x} cy={y} rx={r - 3} ry={r * 0.82 - 3} fill={face} />
        {[-0.35, 0, 0.35].map((k) => (
          <ellipse key={k} cx={x + k * r} cy={y + (k === 0 ? -r * 0.2 : r * 0.12)} rx={2.2} ry={3.2} fill="#a9cf7c" />
        ))}
      </g>
    );
  }
  if (kind === "tomato") {
    // долька помидора: красная корка, светлая сердцевина с семенами
    const r = size / 2;
    return (
      <g transform={`rotate(${rot} ${x} ${y})`}>
        <path d={`M${x - r},${y + 3} A${r},${r * 0.9} 0 0 1 ${x + r},${y + 3}Z`} fill={side} />
        <path d={`M${x - r},${y} A${r},${r * 0.9} 0 0 1 ${x + r},${y}Z`} fill={face} />
        <path d={`M${x - r + 5},${y} A${r - 5},${r * 0.9 - 5} 0 0 1 ${x + r - 5},${y}Z`} fill="#ff7b5e" />
        <circle cx={x - r * 0.3} cy={y - r * 0.3} r={2.4} fill="#ffd36a" />
        <circle cx={x + r * 0.3} cy={y - r * 0.3} r={2.4} fill="#ffd36a" />
      </g>
    );
  }
  if (kind === "cabbage" || kind === "leaf") {
    // тонкая соломка капусты / рваный листик зелени
    const w = size;
    const h = kind === "cabbage" ? 7 : 13;
    return (
      <g transform={`rotate(${rot} ${x} ${y})`}>
        <path d={`M${x - w / 2},${y + 3} Q${x},${y - h + 3} ${x + w / 2},${y + 3} Q${x},${y + h * 0.6 + 3} ${x - w / 2},${y + 3}Z`} fill={side} />
        <path d={`M${x - w / 2},${y} Q${x},${y - h} ${x + w / 2},${y} Q${x},${y + h * 0.6} ${x - w / 2},${y}Z`} fill={face} />
      </g>
    );
  }
  if (kind === "pea") {
    return (
      <g>
        <circle cx={x} cy={y + 2} r={size} fill={side} />
        <circle cx={x} cy={y} r={size} fill={face} />
        <circle cx={x - size * 0.35} cy={y - size * 0.35} r={size * 0.3} fill="#fff" opacity={0.45} />
      </g>
    );
  }
  return (
    <g transform={`rotate(${rot} ${x} ${y})`}>
      <rect x={x - size / 2} y={y - size / 2 + 4} width={size} height={size} rx={4} fill={side} />
      <rect x={x - size / 2} y={y - size / 2} width={size} height={size} rx={4} fill={face} />
      {kind === "egg" ? <rect x={x - size / 4} y={y - size / 4} width={size / 2} height={size / 2} rx={3} fill="#f7c843" /> : null}
    </g>
  );
}

/** Шапка майонеза: глянцевая белая «волна» с бликом. Центр низа — (0, 0). */
function Dollop() {
  return (
    <g>
      {/* нижний ярус */}
      <path d="M-78,-4 C-92,-26 -70,-46 -40,-44 L44,-44 C74,-46 92,-26 78,-4 C50,8 -50,8 -78,-4Z" fill="#e9dcb8" />
      <path d="M-78,-10 C-92,-32 -70,-52 -40,-50 L44,-50 C74,-52 92,-32 78,-10 C50,2 -50,2 -78,-10Z" fill="#fffcf2" />
      {/* средний ярус */}
      <path d="M-54,-42 C-66,-62 -44,-80 -16,-78 L22,-78 C50,-80 66,-62 54,-42 C30,-34 -30,-34 -54,-42Z" fill="#e9dcb8" />
      <path d="M-54,-48 C-66,-68 -44,-86 -16,-84 L22,-84 C50,-86 66,-68 54,-48 C30,-40 -30,-40 -54,-48Z" fill="#fffdf6" />
      {/* хвостик */}
      <path d="M-26,-80 C-30,-100 -6,-108 6,-124 C12,-108 34,-100 26,-80 C12,-74 -12,-74 -26,-80Z" fill="#fffef9" stroke="#ece2c4" strokeWidth={2} />
      {/* блики */}
      <path d="M-56,-30 C-46,-40 -26,-42 -10,-40" stroke="#fff" strokeWidth={7} fill="none" strokeLinecap="round" />
      <path d="M-34,-66 C-26,-74 -12,-76 0,-74" stroke="#fff" strokeWidth={6} fill="none" strokeLinecap="round" />
      <ellipse cx={-4} cy={-104} rx={5} ry={3} fill="#fff" />
    </g>
  );
}

/** Половинка варёного яйца сверху: белок и желток. */
function EggHalf({ x, y, r = 0 }: { x: number; y: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r})`}>
      <ellipse cx={0} cy={4} rx={40} ry={24} fill="#e3dccb" />
      <ellipse cx={0} cy={0} rx={40} ry={24} fill="#fffdf6" />
      <circle cx={2} cy={-1} r={15} fill="#f2b630" />
      <circle cx={0} cy={-3} r={12} fill="#f9cc46" />
      <ellipse cx={-18} cy={-10} rx={10} ry={4} fill="#fff" />
    </g>
  );
}

const PEA_CLUSTER: [number, number][] = [
  [-120, 22],
  [-100, 30],
  [-136, 34],
  [104, 18],
  [124, 28],
  [86, 30],
  [-60, 40],
  [60, 42],
  [-26, -6],
  [-8, -10],
  [10, -8],
  [28, -4],
  [-18, 6],
  [2, 4],
  [20, 8],
  [-36, 8],
  [36, 10],
  [-4, -20],
  [14, -22],
];

function Peas() {
  return (
    <g>
      {PEA_CLUSTER.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y + 2.5} r={10} fill="#4f9a30" />
          <circle cx={x} cy={y} r={10} fill="#78c84e" />
          <circle cx={x - 3.5} cy={y - 3.5} r={3} fill="#fff" opacity={0.55} />
        </g>
      ))}
    </g>
  );
}

/** Маленькая жестяная банка без этикетки, крышка отогнута. Центр низа — (0, 0). */
function TinCan({ id }: { id: string }) {
  return (
    <g>
      <defs>
        <linearGradient id={`${id}-tin`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#aeb7c2" />
          <stop offset="0.3" stopColor="#eef2f6" />
          <stop offset="0.65" stopColor="#c7cfd8" />
          <stop offset="1" stopColor="#8f99a6" />
        </linearGradient>
      </defs>
      <rect x={-46} y={-104} width={92} height={104} rx={8} fill={`url(#${id}-tin)`} />
      {[-82, -54, -26].map((y) => (
        <rect key={y} x={-46} y={y} width={92} height={5} fill="#8f99a6" opacity={0.45} />
      ))}
      <ellipse cx={0} cy={-104} rx={46} ry={13} fill="#c7cfd8" />
      <ellipse cx={0} cy={-103} rx={39} ry={10} fill="#5c6672" />
      {[-22, -8, 6, 20, -14, 0, 14].map((x, i) => (
        <circle key={i} cx={x} cy={i < 4 ? -101 : -106} r={6} fill="#78c84e" />
      ))}
      {/* отогнутая крышка */}
      <g transform="translate(30 -110) rotate(-62)">
        <ellipse cx={34} cy={0} rx={40} ry={11} fill="#dfe5ec" stroke="#9aa4b0" strokeWidth={3} />
        <ellipse cx={34} cy={0} rx={26} ry={6} fill="none" stroke="#b5bec9" strokeWidth={2.5} />
      </g>
      <rect x={-36} y={-96} width={10} height={88} rx={5} fill="#fff" opacity={0.6} />
    </g>
  );
}

/** Простая банка майонеза: белое содержимое за стеклом, крышка без надписей. Центр низа — (0, 0). */
function MayoJar() {
  return (
    <g>
      <rect x={-70} y={-196} width={140} height={196} rx={30} fill="#dfe9ee" />
      <rect x={-62} y={-180} width={124} height={172} rx={24} fill="#fffcf2" />
      <path d="M26,-176 Q60,-176 60,-140 L60,-34 Q60,-10 30,-10 Z" fill="#efe6cf" />
      <rect x={-48} y={-168} width={14} height={148} rx={7} fill="#fff" />
      <rect x={-26} y={-168} width={6} height={120} rx={3} fill="#fff" opacity={0.8} />
      <rect x={-56} y={-214} width={112} height={24} rx={8} fill="#e6edf1" />
      <rect x={-64} y={-262} width={128} height={52} rx={14} fill="#f5f7f9" stroke="#cfd7de" strokeWidth={4} />
      {[-44, -26, -8, 10, 28, 46].map((x) => (
        <rect key={x} x={x - 2} y={-254} width={4} height={36} rx={2} fill="#dbe2e8" />
      ))}
      <rect x={-56} y={-256} width={50} height={8} rx={4} fill="#fff" />
    </g>
  );
}

/**
 * Стеклянная миска салата из сырых овощей. Центр низа — (0, 0), ширина ≈ 390, высота ≈ 230.
 * `dressed` 0…1 — салат становится сливочным, `dollop` — шапка майонеза сверху
 * (`spread` 0…1 — растеклась), `sweep` — блик по стеклу, `extras` — поверх горки.
 */
function SaladBowl({ id, dressed, dollop, spread = 0, sweep, extras }: { id: string; dressed: number; dollop?: ReactNode; spread?: number; sweep?: number; extras?: ReactNode }) {
  return (
    <g>
      <defs>
        <clipPath id={`${id}-salad`}>
          <path d={SALAD_CLIP} />
        </clipPath>
        <clipPath id={`${id}-glass`}>
          <path d="M-194,-150 C-188,-56 -122,-8 -72,-6 L72,-6 C122,-8 188,-56 194,-150 Q0,-98 -194,-150Z" />
        </clipPath>
        <linearGradient id={`${id}-cream`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffaea" />
          <stop offset="1" stopColor="#f3e6c2" />
        </linearGradient>
      </defs>
      {/* тень на поверхности */}
      <ellipse cx={0} cy={2} rx={170} ry={16} fill="#3a2414" opacity={0.2} />
      {/* задний край обода */}
      <ellipse cx={0} cy={RIM_Y} rx={194} ry={28} fill="#e9f4f9" stroke="#b9d6e3" strokeWidth={4} />
      {/* салат: основа, кубики, сливочный слой */}
      <g clipPath={`url(#${id}-salad)`}>
        <path d={SALAD_CLIP} fill="#cfe3a3" />
        {PIECES.map((p, i) => (
          <Piece key={i} {...p} />
        ))}
        <path d={SALAD_CLIP} fill={`url(#${id}-cream)`} opacity={0.5 * dressed} />
        {dressed > 0
          ? PIECES.filter((_, i) => i % 3 === 0).map((p, i) => <ellipse key={i} cx={p.x + 4} cy={p.y - 5} rx={6} ry={3} fill="#fff" opacity={0.85 * dressed} />)
          : null}
      </g>
      {/* шапка майонеза растекается по горке */}
      {dollop ? (
        <g transform={`translate(0 ${-206 + spread * 6}) scale(${1 + spread * 0.45} ${1 - spread * 0.4})`}>{dollop}</g>
      ) : null}
      {extras}
      {/* стекло спереди */}
      <path d="M-194,-150 C-188,-56 -122,-8 -72,-6 L72,-6 C122,-8 188,-56 194,-150 Q0,-98 -194,-150Z" fill="#dff1f8" opacity={0.3} stroke="#a9cddd" strokeWidth={5} />
      <g clipPath={`url(#${id}-glass)`}>
        <path d="M-160,-130 C-156,-80 -128,-48 -100,-34 L-88,-46 C-112,-62 -136,-90 -140,-128Z" fill="#fff" opacity={0.7} />
        <path d="M150,-122 C146,-84 130,-60 112,-46" stroke="#fff" strokeWidth={8} fill="none" opacity={0.45} strokeLinecap="round" />
        {sweep !== undefined ? <polygon points={`${sweep - 40},-170 ${sweep + 20},-170 ${sweep - 50},0 ${sweep - 110},0`} fill="#fff" opacity={0.35} /> : null}
      </g>
      <path d="M-194,-150 Q0,-98 194,-150" stroke="#fff" strokeWidth={7} fill="none" opacity={0.85} strokeLinecap="round" />
      {/* ножка */}
      <ellipse cx={0} cy={-6} rx={84} ry={12} fill="#d4e8f1" stroke="#a9cddd" strokeWidth={4} />
    </g>
  );
}

/** Кухонный таймер: белый циферблат, 12 рисок без цифр, дуга `p` (0…1) по часовой от 12. */
function TimerDial({ p, color, id }: { p: number; color: string; id: string }) {
  const R = 130;
  const r = R - 56;
  const C = 2 * Math.PI * r;
  const a = (p * 360 - 90) * (Math.PI / 180);
  return (
    <g>
      <defs>
        <linearGradient id={`${id}-bezel`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d3dae2" />
        </linearGradient>
      </defs>
      {/* ножки и тень */}
      <ellipse cx={0} cy={R + 16} rx={110} ry={12} fill="#1c2a3a" opacity={0.18} />
      <rect x={-84} y={R - 6} width={34} height={22} rx={8} fill="#9aa6b4" />
      <rect x={50} y={R - 6} width={34} height={22} rx={8} fill="#9aa6b4" />
      {/* кнопка сверху */}
      <rect x={-22} y={-R - 30} width={44} height={40} rx={10} fill="#dfe5ec" stroke="#9aa6b4" strokeWidth={4} />
      <circle cx={0} cy={0} r={R} fill={`url(#${id}-bezel)`} stroke="#9aa6b4" strokeWidth={5} />
      <circle cx={0} cy={0} r={R - 16} fill="#ffffff" stroke="#e3e8ee" strokeWidth={3} />
      {Array.from({ length: 12 }).map((_, k) => {
        const ang = (k * 30 - 90) * (Math.PI / 180);
        const major = k % 3 === 0;
        const r1 = R - 24;
        const r2 = R - (major ? 42 : 34);
        return <line key={k} x1={Math.cos(ang) * r1} y1={Math.sin(ang) * r1} x2={Math.cos(ang) * r2} y2={Math.sin(ang) * r2} stroke={NAVY} strokeWidth={major ? 7 : 4} strokeLinecap="round" opacity={0.75} />;
      })}
      <circle cx={0} cy={0} r={r} fill="none" stroke="#eef1f5" strokeWidth={30} />
      {p > 0.001 ? (
        <circle cx={0} cy={0} r={r} fill="none" stroke={color} strokeWidth={30} strokeDasharray={`${p * C} ${C}`} transform="rotate(-90)" strokeLinecap={p < 0.995 ? "round" : "butt"} />
      ) : null}
      <line x1={0} y1={0} x2={Math.cos(a) * (r - 4)} y2={Math.sin(a) * (r - 4)} stroke={NAVY} strokeWidth={9} strokeLinecap="round" />
      <circle cx={0} cy={0} r={15} fill={NAVY} />
      <circle cx={-4} cy={-4} r={5} fill="#fff" opacity={0.7} />
      <path d={`M${-R + 26},-40 A${R - 20},${R - 20} 0 0 1 -40,${-R + 26}`} stroke="#fff" strokeWidth={8} fill="none" opacity={0.8} strokeLinecap="round" />
    </g>
  );
}

/** Жёлтый стикер-ключевое слово (как наклейки холодильника), центр по `cx`. */
function KeySticker({ text, cx, top, t, rotate = -3, shake = 0 }: { text: string; cx: number; top: number; t: number; rotate?: number; shake?: number }) {
  if (t <= 0.001) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: cx,
        top,
        transform: `translateX(-50%) translateX(${shake * 2}px) rotate(${rotate + shake}deg) scale(${t})`,
        padding: "14px 40px 18px",
        borderRadius: 22,
        background: YELLOW,
        color: NAVY,
        fontFamily: FONT,
        fontSize: 72,
        fontWeight: 800,
        letterSpacing: "-0.01em",
        whiteSpace: "nowrap",
        boxShadow: `0 12px 0 ${NAVY}`,
      }}
    >
      {text}
    </div>
  );
}

/* ---------------------------------------------------------------------
 * 1. Салат и часы: question / timer / shrink
 * ------------------------------------------------------------------- */

/** Деревянная столешница спереди и шкафчики под ней (вопрос). */
function Counter({ top, front }: { top: number; front: number }) {
  return (
    <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
      <defs>
        <linearGradient id="counter-top" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c98f58" />
          <stop offset="1" stopColor="#e0ad74" />
        </linearGradient>
      </defs>
      <rect x={0} y={top} width={1080} height={front - top} fill="url(#counter-top)" />
      {[0.3, 0.62].map((k) => (
        <line key={k} x1={0} x2={1080} y1={top + (front - top) * k} y2={top + (front - top) * k} stroke="#b47a46" strokeWidth={3} opacity={0.5} />
      ))}
      <rect x={0} y={front} width={1080} height={34} fill="#9a6534" />
      <rect x={0} y={front + 34} width={1080} height={1920 - front - 34} fill="#f1e6d2" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x={i * 360 + 14} y={front + 56} width={332} height={1920 - front - 40} rx={16} fill="#f8f0e2" stroke="#e1d2b8" strokeWidth={4} />
          <rect x={i * 360 + 140} y={front + 90} width={80} height={14} rx={7} fill="#b9a88c" />
        </g>
      ))}
      <rect x={0} y={front + 34} width={1080} height={40} fill="#3a2414" opacity={0.12} />
    </svg>
  );
}

/** Холодильник крупно (камера на средней полке) для `timer` / `shrink`. */
const FRIDGE_S = 1.3;
/** Центр группы «миска — банка — таймер» (x ≈ 432 в координатах холодильника) — по центру кадра. */
const FRIDGE_X0 = 540 - 432 * FRIDGE_S;
const FRIDGE_Y0 = 190;
/** Где стоят миска, банка и таймер (координаты холодильника; пол средней полки — 588). */
const SHELF_FLOOR = 588;
const BOWL_X = 228;
const BOWL_S = 0.74;
/** Банка горошка между миской и таймером: ≈ 150 px шириной в кадре. */
const CAN_X = 446;
const CAN_S = 1.35;
const DIAL_X = 640;
const DIAL_S = 0.9;
/** Ножки таймера (R + 16 = 146) стоят на полке. */
const DIAL_Y = SHELF_FLOOR - 146 * DIAL_S;

/** Остальные полки пустые: в кадре читаются только миска, таймер и банка. */
const FRIDGE_ITEMS = layoutItems([]);

/**
 * `question` — крупно миска салата из сырых овощей (огурец, помидор, капуста; матовый,
 * без заправки) и банка майонеза; в `dollopAt` сверху падает шапка майонеза, салат
 * становится сливочным (не задано — не падает). Наезд камеры идёт с первого кадра.
 * `timer` — та же заправленная миска на полке открытого холодильника, рядом таймер;
 * в `ringFullAt` зелёная дуга обегает круг (~0,6 с), под таймером стикер «12 часов».
 * `shrink` — продолжение `timer` (начинается с полной дуги и «12 часов»): в `eggsAt`
 * на салат падают половинки яиц, в `peasAt` — горошек, в `canAt` рядом встаёт банка
 * горошка — салат становится оливье; в `ringHalfAt` дуга
 * сжимается до половины и краснеет, стикер меняется на «6 часов» с тряской.
 * Не заданные времена в `timer`/`shrink` — событие уже случилось к началу бита.
 */
export function SaladClockScene({
  mode,
  beatStart,
  length,
  dollopAt,
  ringFullAt,
  eggsAt,
  peasAt,
  canAt,
  ringHalfAt,
}: {
  mode: SaladClockMode;
  beatStart: number;
  length: number;
  dollopAt?: number;
  ringFullAt?: number;
  eggsAt?: number;
  peasAt?: number;
  canAt?: number;
  ringHalfAt?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const at = (t: number | undefined, fallback = -1000) => eventFrame(t, beatStart, fps, fallback);
  if (mode === "question") {
    const dollopF = at(dollopAt, NEVER);
    const f = frame - dollopF;
    const dressed = interpolate(f, [FALL, FALL + 12], [0, 1], { ...clamp, easing: Easing.out(Easing.quad) });
    const spread = interpolate(f, [FALL + 4, FALL + 20], [0, 0.35], { ...clamp, easing: Easing.out(Easing.quad) });
    // Крупный план с первого кадра: миска ≈ 75 % ширины, медленный наезд идёт сразу (до шапки уже есть движение).
    const push = interpolate(frame, [0, Math.max(1, length)], [1, 1.1], clamp);
    const sweep = ((frame * 9) % 700) - 250;
    const BX = 520;
    const BY = 1220;
    const BS = 2.08;
    return (
      <AbsoluteFill>
        <KitchenBg floorY={1920} />
        <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: `${BX}px 920px` }}>
          <Counter top={820} front={1360} />
          <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
            <g transform={`translate(880 940) scale(1.5)`}>
              <ellipse cx={0} cy={2} rx={84} ry={12} fill="#3a2414" opacity={0.22} />
              <MayoJar />
            </g>
            <g transform={`translate(${BX} ${BY}) scale(${BS})`}>
              <SaladBowl
                id="q-bowl"
                dressed={dressed}
                sweep={sweep}
                spread={spread}
                dollop={
                  f >= 0 ? (
                    <Drop f={f} dist={400} shadowW={0} puffW={80}>
                      <Dollop />
                    </Drop>
                  ) : undefined
                }
              />
            </g>
          </svg>
        </AbsoluteFill>
      </AbsoluteFill>
    );
  }

  // timer / shrink: одна и та же раскладка — склейка между ними незаметна.
  const fullF = mode === "shrink" ? -1000 : at(ringFullAt);
  const halfF = mode === "shrink" ? at(ringHalfAt) : NEVER;
  const SWEEP = Math.round(0.6 * fps);
  const fill = interpolate(frame, [fullF, fullF + SWEEP], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const half = interpolate(frame, [halfF, halfF + Math.round(0.4 * fps)], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const p = fill - 0.5 * half;
  const arcColor = interpolateColors(half, [0, 1], ["#22b35e", "#ff5a36"]);
  // Таймер чуть «подпрыгивает», когда дуга замкнулась и когда сжалась.
  const bumpAt = (f0: number) => {
    const g = frame - f0;
    return g >= 0 && g < 18 ? Math.exp(-g / 4) * Math.sin(g * 0.9) * 0.06 : 0;
  };
  const dialBump = 1 + bumpAt(fullF + SWEEP) + bumpAt(halfF + 6);
  const sticker12 = mode === "shrink" ? 1 - interpolate(frame, [halfF, halfF + 4], [0, 1], clamp) : spring({ frame: frame - (fullF + SWEEP - 4), fps, config: { damping: 10, stiffness: 200, mass: 0.6 } });
  const sticker6 = mode === "shrink" ? spring({ frame: frame - (halfF + 3), fps, config: { damping: 9, stiffness: 220, mass: 0.6 } }) : 0;
  const g6 = frame - (halfF + 3);
  const shake = g6 >= 0 && g6 < 24 ? Math.sin(g6 * 1.7) * 5 * Math.exp(-g6 / 7) : 0;
  const eggsF = mode === "shrink" ? at(eggsAt) : NEVER;
  const peasF = mode === "shrink" ? at(peasAt) : NEVER;
  const canF = mode === "shrink" ? at(canAt) : NEVER;
  // shrink: медленный наезд на миску и таймер; timer — без наезда (кадр ровно стыкуется).
  const push = mode === "shrink" ? interpolate(frame, [0, Math.max(1, length)], [1, 1.06], { ...clamp, easing: Easing.inOut(Easing.quad) }) : 1;
  const sx = (x: number) => FRIDGE_X0 + x * FRIDGE_S;
  // Стикер под таймером, но не ближе 110 px к правому краю (ширина ≈ 450 px).
  const STICKER_X = Math.min(sx(DIAL_X), 740);
  const sy = (y: number) => FRIDGE_Y0 + y * FRIDGE_S;
  return (
    <AbsoluteFill>
      <KitchenBg floorY={sy(1100)} frame={Math.round(beatStart * fps) + frame} />
      <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: `${sx(400)}px ${sy(470)}px` }}>
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <g transform={`translate(${FRIDGE_X0} ${FRIDGE_Y0}) scale(${FRIDGE_S})`}>
            <FridgeArt id="salad-fridge" items={FRIDGE_ITEMS} frame={frame} lightOn={1} badge={false}>
              {/* банка горошка встаёт рядом с миской */}
              <g transform={`translate(${CAN_X} ${SHELF_FLOOR}) scale(${CAN_S})`}>
                <Drop f={frame - canF} dist={190} shadowW={60} puffW={56}>
                  <TinCan id="salad-can" />
                </Drop>
              </g>
              <g transform={`translate(${BOWL_X} ${SHELF_FLOOR}) scale(${BOWL_S})`}>
                <SaladBowl
                  id="f-bowl"
                  dressed={1}
                  spread={0.35}
                  dollop={<Dollop />}
                  extras={
                    <>
                      <g transform="translate(0 -196)">
                        <Drop f={frame - eggsF} dist={170} shadowW={0} puffW={110}>
                          <EggHalf x={-88} y={-6} r={-8} />
                          <EggHalf x={92} y={-4} r={10} />
                          <EggHalf x={8} y={-30} r={4} />
                        </Drop>
                      </g>
                      <g transform="translate(-30 -178)">
                        <Drop f={frame - peasF} dist={150} shadowW={0} puffW={70}>
                          <Peas />
                        </Drop>
                      </g>
                    </>
                  }
                />
              </g>
              <g transform={`translate(${DIAL_X} ${DIAL_Y}) scale(${DIAL_S * dialBump})`}>
                <TimerDial p={p} color={arcColor} id="salad-dial" />
              </g>
            </FridgeArt>
          </g>
        </svg>
        <KeySticker text="12 часов" cx={STICKER_X} top={sy(SHELF_FLOOR) + 30} t={sticker12} rotate={-3} />
        <KeySticker text="6 часов" cx={STICKER_X} top={sy(SHELF_FLOOR) + 30} t={sticker6} rotate={3} shake={shake} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/* ---------------------------------------------------------------------
 * 2. Холодильная витрина кафе и «вчерашний» салат
 * ------------------------------------------------------------------- */

type SmallSalad = "olivier" | "greens" | "beet";

/** Колотый лёд в витрине: [x 0…1, y, r] для верхних кусочков и [x, r] для переднего края. */
const ICE = Array.from({ length: 70 }, (_, i) => [rnd(i + 1200), 4 + rnd(i + 1300) * 30, 9 + rnd(i + 1400) * 12] as const);
const ICE_FRONT = Array.from({ length: 40 }, (_, i) => [(i + rnd(i + 1500) * 0.6) / 40, 12 + rnd(i + 1600) * 8] as const);

/** Маленькая белая порционная миска с салатом. Центр низа — (0, 0), ширина ≈ 200. */
function SaladPortion({ kind, dull = 0, seed = 0 }: { kind: SmallSalad; dull?: number; seed?: number }) {
  const mound = "M-94,-64 C-84,-158 84,-158 94,-64Z";
  const palette: Record<SmallSalad, PieceKind[]> = {
    olivier: ["potato", "potato", "carrot", "pickle", "egg", "pea", "pea"],
    greens: ["pickle", "pea", "pickle", "pea", "carrot"],
    beet: ["potato", "carrot", "pickle"],
  };
  const pieces = Array.from({ length: 30 }, (_, i) => {
    const u = rnd(i + seed * 50) * 2 - 1;
    const top = -64 - 64 * (1 - u * u);
    return {
      x: u * 82,
      y: top + 6 + rnd(i + seed * 50 + 100) * (-60 - top - 6),
      kind: palette[kind][Math.floor(rnd(i + seed * 50 + 200) * palette[kind].length)],
      rot: rnd(i + 300) * 50 - 25,
      size: 13 + rnd(i + 400) * 5,
    };
  }).sort((a, b) => a.y - b.y);
  const base = kind === "beet" ? "#9e2f52" : kind === "greens" ? "#5fae45" : "#ead6a0";
  return (
    <g>
      <defs>
        <clipPath id={`portion-${kind}-${seed}`}>
          <path d={mound} />
        </clipPath>
      </defs>
      <ellipse cx={0} cy={2} rx={92} ry={11} fill="#1c2a3a" opacity={0.18} />
      <g clipPath={`url(#portion-${kind}-${seed})`}>
        <path d={mound} fill={dull ? interpolateColors(dull, [0, 1], [base, "#a08f6c"]) : base} />
        {pieces.map((p, i) =>
          kind === "beet" && p.kind === "potato" ? (
            <Piece key={i} {...p} kind="meat" dull={dull} />
          ) : kind === "greens" && i % 4 === 0 ? (
            <circle key={i} cx={p.x} cy={p.y} r={10} fill={dull ? "#9a8a5a" : "#e84a3a"} />
          ) : (
            <Piece key={i} {...p} dull={dull} />
          ),
        )}
        {kind === "beet"
          ? pieces.filter((_, i) => i % 2 === 0).map((p, i) => <rect key={`b${i}`} x={p.x - 7} y={p.y - 7} width={14} height={14} rx={3} fill={dull ? "#6e4a4f" : "#b8325e"} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)
          : null}
        {kind === "olivier" ? <path d={mound} fill="#fff6e0" opacity={0.35 * (1 - dull * 0.6)} /> : null}
        {dull ? <path d={mound} fill="#7d6b4c" opacity={0.28 * dull} /> : null}
      </g>
      {/* миска */}
      <path d="M-100,-70 L100,-70 Q96,-4 0,0 Q-96,-4 -100,-70Z" fill="#ffffff" stroke="#dfe5ec" strokeWidth={4} />
      <path d="M40,-68 L98,-68 Q92,-12 30,-2Z" fill="#e8edf2" />
      <rect x={-104} y={-76} width={208} height={12} rx={6} fill="#f3f6f9" stroke="#dfe5ec" strokeWidth={3} />
      <path d="M-78,-56 Q-72,-26 -46,-12" stroke="#fff" strokeWidth={6} fill="none" opacity={0.9} strokeLinecap="round" />
    </g>
  );
}

/** Отрывной листок календаря без цифр: красная шапка, перфорация, рваный низ. */
function CalendarSheet() {
  const torn = "M0,0 L120,0 L120,132 L108,126 L96,134 L84,126 L72,134 L60,126 L48,134 L36,126 L24,134 L12,126 L0,132Z";
  return (
    <g>
      <path d={torn} fill="#000" opacity={0.12} transform="translate(6 6)" />
      <path d={torn} fill="#fffdf6" stroke="#e5ddcb" strokeWidth={3} />
      <rect x={0} y={0} width={120} height={32} rx={4} fill="#e0463a" />
      {[24, 60, 96].map((x) => (
        <circle key={x} cx={x} cy={12} r={5} fill="#fffdf6" />
      ))}
      {[58, 80, 102].map((y, i) => (
        <rect key={y} x={18} y={y} width={i === 2 ? 50 : 84} height={6} rx={3} fill="#e8e1cf" />
      ))}
    </g>
  );
}

/**
 * Холодильная витрина кафе с тремя порциями салата (крупно, ≈ 45 % высоты кадра):
 * въезжает справа в начале бита, в `dishesAt` три миски по очереди подпрыгивают,
 * в `glowAt` подсветка мигает и разгорается холодным светом; в `yesterdayAt` справа
 * на стойку перед витриной (ниже её стекла, отдельно от мисок внутри) въезжает
 * тусклая «вчерашняя» миска с листком календаря, в `crossAt` на неё падает красный
 * крест, и она уезжает из кадра.
 * Не задано: `glowAt` — горит с начала, `dishesAt` / `yesterdayAt` / `crossAt` — не случается.
 */
export function ColdDisplayScene({
  beatStart,
  glowAt,
  dishesAt,
  yesterdayAt,
  crossAt,
}: {
  beatStart: number;
  glowAt?: number;
  dishesAt?: number;
  yesterdayAt?: number;
  crossAt?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const glowF = eventFrame(glowAt, beatStart, fps);
  const yF = eventFrame(yesterdayAt, beatStart, fps, NEVER);
  const xF = eventFrame(crossAt, beatStart, fps, NEVER);
  const dF = eventFrame(dishesAt, beatStart, fps, NEVER);
  /** Подскок миски `i` на `dishesAt`: по очереди слева направо, с приплющиванием при посадке. */
  const dishPose = (i: number) => {
    const g = frame - dF - i * 5;
    if (g < 0 || g > 22) return { y: 0, sx: 1, sy: 1 };
    const UP = 10;
    if (g < UP) {
      const k = Math.sin((g / UP) * Math.PI);
      return { y: -46 * k, sx: 1 - 0.05 * k, sy: 1 + 0.08 * k };
    }
    const h = g - UP;
    const sq = Math.exp(-h / 3) * Math.cos(h * 1.4) * 0.12;
    return { y: 0, sx: 1 + sq, sy: 1 - sq };
  };
  const enter = spring({ frame, fps, config: { damping: 15, stiffness: 170, mass: 0.8 } });
  // Свет: до `glowAt` — приглушённый, на нём — мигание и холодное сияние.
  const gf = frame - glowF;
  const light = gf < 0 ? 0 : ([0.7, 0.2, 1, 0.55, 1][gf] ?? 1);
  const halo = gf < 0 ? 0 : interpolate(gf, [0, 4, 16], [0, 1, 0.7], clamp);
  // «Вчерашняя» миска въезжает справа на стойку перед витриной; после креста уезжает вправо.
  const yIn = spring({ frame: frame - yF, fps, config: { damping: 14, stiffness: 170, mass: 0.7 } });
  const OUT_DELAY = Math.round(0.55 * fps);
  const yOut = interpolate(frame, [xF + OUT_DELAY, xF + OUT_DELAY + 10], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  const stamp = spring({ frame: frame - xF, fps, config: { damping: 11, stiffness: 260, mass: 0.6 } });
  const xHit = frame - xF;
  const thud = xHit >= 0 && xHit < 10 ? Math.sin(xHit * 2.2) * 7 * (1 - xHit / 10) : 0;
  // Витрина — герой кадра: во всю безопасную ширину, от y ≈ 325 до 1190 (≈ 45 % высоты).
  const CASE_L = 112;
  const CASE_W = 856;
  const TOP = 420;
  const DECK = 1000;
  /** Стальной цоколь витрины с решёткой, ниже — стойка раздачи (на ней «вчерашняя» миска). */
  const SURFACE = 1225;
  const EDGE = 1400;
  const yesterdayX = 750 + (1 - yIn) * 600 + yOut * 700;
  const lampSwing = Math.sin(frame / 18) * 1.5;
  const push = interpolate(frame, [0, 4 * fps], [1, 1.04], { ...clamp, easing: Easing.inOut(Easing.quad) });
  return (
    <AbsoluteFill>
      <KitchenBg floorY={1920} />
      <AbsoluteFill style={{ transform: `translateX(${thud}px) scale(${push})`, transformOrigin: "540px 900px" }}>
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <defs>
            <linearGradient id="cd-steel" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f4f7fa" />
              <stop offset="1" stopColor="#b9c3ce" />
            </linearGradient>
            <linearGradient id="cd-inner" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#eaf7fe" />
              <stop offset="1" stopColor="#cbe4f2" />
            </linearGradient>
            <linearGradient id="cd-beam" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f4fcff" stopOpacity={0.95} />
              <stop offset="1" stopColor="#d9f1ff" stopOpacity={0.1} />
            </linearGradient>
            <radialGradient id="cd-halo" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#bde8ff" stopOpacity={0.95} />
              <stop offset="1" stopColor="#bde8ff" stopOpacity={0} />
            </radialGradient>
            <linearGradient id="cd-wood" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#b98250" />
              <stop offset="1" stopColor="#8a5a34" />
            </linearGradient>
            <linearGradient id="cd-top" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#dfe4ea" />
              <stop offset="1" stopColor="#f3f6f9" />
            </linearGradient>
          </defs>
          {/* подвесные лампы кафе */}
          {[250, 830].map((x, i) => (
            <g key={x} transform={`rotate(${lampSwing * (i ? -1 : 1)} ${x} 0)`}>
              <line x1={x} y1={0} x2={x} y2={170} stroke="#3a3f4a" strokeWidth={4} />
              <rect x={x - 12} y={164} width={24} height={20} rx={4} fill="#3a3f4a" />
              <path d={`M${x - 74},${240} Q${x},${140} ${x + 74},${240}Z`} fill="#2f3d4f" />
              <ellipse cx={x} cy={242} rx={44} ry={12} fill="#ffe9a8" />
              <polygon points={`${x - 64},246 ${x + 64},246 ${x + 150},${TOP - 34} ${x - 150},${TOP - 34}`} fill="#ffe7b0" opacity={0.18} />
            </g>
          ))}
          {/* стойка раздачи: столешница с глубиной и деревянный фасад */}
          <rect x={0} y={SURFACE - 30} width={1080} height={EDGE - SURFACE + 30} fill="url(#cd-top)" />
          <rect x={0} y={EDGE} width={1080} height={16} fill="#a9b3bf" />
          <rect x={0} y={EDGE + 16} width={1080} height={1920 - EDGE} fill="url(#cd-wood)" />
          {Array.from({ length: 12 }).map((_, i) => (
            <rect key={i} x={i * 92 + 20} y={EDGE + 40} width={8} height={1920} fill="#6b462d" opacity={0.25} />
          ))}
          <rect x={0} y={EDGE + 16} width={1080} height={30} fill="#3a2414" opacity={0.15} />
          <g transform={`translate(${(1 - enter) * 1000} 0)`}>
            {/* холодное сияние вокруг витрины */}
            <ellipse cx={CASE_L + CASE_W / 2} cy={(TOP + DECK) / 2} rx={CASE_W * 0.7} ry={480} fill="url(#cd-halo)" opacity={0.7 * halo} />
            {/* тень и цоколь */}
            <ellipse cx={CASE_L + CASE_W / 2} cy={SURFACE + 8} rx={CASE_W / 2 + 30} ry={16} fill="#3a2414" opacity={0.18} />
            <rect x={CASE_L - 16} y={DECK} width={CASE_W + 32} height={SURFACE - DECK + 6} rx={10} fill="url(#cd-steel)" stroke="#9aa6b4" strokeWidth={3} />
            {/* решётка компрессора на цоколе */}
            {Array.from({ length: 7 }).map((_, k) => (
              <rect key={k} x={CASE_L + 60} y={DECK + 60 + k * 15} width={CASE_W - 120} height={6} rx={3} fill="#8d98a6" opacity={0.55} />
            ))}
            {/* камера витрины */}
            <rect x={CASE_L} y={TOP} width={CASE_W} height={DECK - TOP} fill="url(#cd-inner)" />
            <polygon points={`${CASE_L + 20},${TOP + 40} ${CASE_L + CASE_W - 20},${TOP + 40} ${CASE_L + CASE_W},${DECK} ${CASE_L},${DECK}`} fill="url(#cd-beam)" opacity={0.15 + 0.75 * light} />
            <rect x={CASE_L} y={DECK - 24} width={CASE_W} height={24} fill="#d6e7f0" />
            {/* ложе из колотого льда */}
            <rect x={CASE_L} y={DECK - 64} width={CASE_W} height={64} fill="#eef8fd" />
            {ICE.map(([x, y, r], k) => (
              <circle key={k} cx={CASE_L + x * CASE_W} cy={DECK - 64 + y} r={r} fill={k % 3 ? "#f8fdff" : "#d8eef8"} />
            ))}
            {/* порции: крупно, на `dishesAt` подпрыгивают по очереди */}
            {(["olivier", "greens", "beet"] as SmallSalad[]).map((kind, i) => {
              const d = dishPose(i);
              return (
                <g key={kind} transform={`translate(${CASE_L + (CASE_W * (i + 0.5)) / 3} ${DECK - 40}) translate(0 ${d.y}) scale(${1.36 * d.sx} ${1.36 * d.sy})`}>
                  <SaladPortion kind={kind} seed={i} />
                </g>
              );
            })}
            {/* передний край льда прикрывает донышки мисок */}
            {ICE_FRONT.map(([x, r], k) => (
              <circle key={k} cx={CASE_L + x * CASE_W} cy={DECK - 22} r={r} fill={k % 2 ? "#f4fbff" : "#e2f2fa"} />
            ))}
            <rect x={CASE_L} y={DECK - 22} width={CASE_W} height={22} fill="#eaf6fc" />
            {/* до включения внутри полумрак */}
            <rect x={CASE_L} y={TOP} width={CASE_W} height={DECK - TOP} fill="#24384a" opacity={0.3 * (1 - light)} />
            {/* верхняя рама с лампой */}
            <rect x={CASE_L - 16} y={TOP - 34} width={CASE_W + 32} height={50} rx={12} fill="url(#cd-steel)" stroke="#9aa6b4" strokeWidth={3} />
            <rect x={CASE_L + 30} y={TOP + 18} width={CASE_W - 60} height={14} rx={7} fill={interpolateColors(light, [0, 1], ["#c7d0da", "#f6fdff"])} />
            {light > 0 ? <rect x={CASE_L + 30} y={TOP + 18} width={CASE_W - 60} height={14} rx={7} fill="#e6f8ff" opacity={light} style={{ filter: "blur(8px)" }} /> : null}
            {/* стекло спереди: блики и конденсат по краям */}
            <rect x={CASE_L} y={TOP + 32} width={CASE_W} height={DECK - TOP - 32} fill="#e2f3fb" opacity={0.14} />
            <polygon points={`${CASE_L + 70},${TOP + 34} ${CASE_L + 130},${TOP + 34} ${CASE_L + 50},${DECK - 34} ${CASE_L - 10},${DECK - 34}`} fill="#fff" opacity={0.3} />
            <polygon points={`${CASE_L + 160},${TOP + 34} ${CASE_L + 184},${TOP + 34} ${CASE_L + 104},${DECK - 34} ${CASE_L + 80},${DECK - 34}`} fill="#fff" opacity={0.24} />
            <polygon points={`${CASE_L + CASE_W - 120},${TOP + 34} ${CASE_L + CASE_W - 104},${TOP + 34} ${CASE_L + CASE_W - 170},${DECK - 34} ${CASE_L + CASE_W - 186},${DECK - 34}`} fill="#fff" opacity={0.18} />
            {Array.from({ length: 64 }).map((_, i) => {
              const side = i % 4;
              const t = rnd(i + 900);
              const cx = side === 0 ? CASE_L + 6 + rnd(i + 950) * 30 : side === 1 ? CASE_L + CASE_W - 6 - rnd(i + 950) * 30 : CASE_L + t * CASE_W;
              const cy = side >= 2 ? (side === 2 ? DECK - 30 - rnd(i + 970) * 26 : TOP + 40 + rnd(i + 970) * 22) : TOP + 40 + t * (DECK - TOP - 70);
              return <circle key={i} cx={cx} cy={cy} r={2.5 + rnd(i + 990) * 4.5} fill="#fff" opacity={0.6} />;
            })}
            {/* стойки рамы */}
            <rect x={CASE_L - 16} y={TOP - 14} width={18} height={DECK - TOP + 14} rx={6} fill="url(#cd-steel)" stroke="#9aa6b4" strokeWidth={3} />
            <rect x={CASE_L + CASE_W - 2} y={TOP - 14} width={18} height={DECK - TOP + 14} rx={6} fill="url(#cd-steel)" stroke="#9aa6b4" strokeWidth={3} />
            {/* искорки холода при включении */}
            {gf >= 0 && gf < 28
              ? [
                  [CASE_L + 90, TOP + 110],
                  [CASE_L + CASE_W - 80, TOP + 140],
                  [CASE_L + CASE_W / 2 + 50, TOP + 80],
                  [CASE_L + CASE_W / 2 - 160, TOP + 150],
                ].map(([x, y], i) => {
                  const k = interpolate(gf, [i * 2, i * 2 + 8, 28], [0, 1, 0], clamp);
                  return (
                    <g key={i} transform={`translate(${x} ${y}) scale(${k}) rotate(${gf * 4})`} opacity={k}>
                      {[0, 60, 120].map((a) => (
                        <rect key={a} x={-3.5} y={-24} width={7} height={48} rx={3.5} fill="#fff" transform={`rotate(${a})`} />
                      ))}
                    </g>
                  );
                })
              : null}
          </g>
          {/* вчерашний салат — снаружи витрины, на стойке перед ней */}
          {frame >= yF ? (
            <g transform={`translate(${yesterdayX} ${EDGE - 30})`}>
              <ellipse cx={20} cy={4} rx={170} ry={15} fill="#3a2414" opacity={0.2} />
              <g transform="scale(1.45)">
                <SaladPortion kind="olivier" dull={0.75} seed={7} />
              </g>
              <g transform="translate(64 -6) rotate(-12) translate(0 -150)">
                <CalendarSheet />
              </g>
              {stamp > 0.01 ? (
                <g transform={`translate(20 -108) scale(${1.9 - 0.9 * stamp}) rotate(-6)`} opacity={Math.min(1, stamp * 1.6)}>
                  {[45, -45].map((a) => (
                    <rect key={a} x={-138} y={-21} width={276} height={42} rx={21} fill={RED} transform={`rotate(${a})`} stroke="#fff" strokeWidth={6} />
                  ))}
                  <rect x={-132} y={-15} width={264} height={30} rx={15} fill={RED} transform="rotate(45)" />
                </g>
              ) : null}
            </g>
          ) : null}
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
