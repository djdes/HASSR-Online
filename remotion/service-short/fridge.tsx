import type { ReactNode } from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { KitchenBg } from "./kitchen";
import { PRODUCT_HEIGHT, ProductArt, VEGETABLES, type Product } from "./products";
import { FONT, GREEN, INDIGO, NAVY, RED, YELLOW, clamp } from "./theme";

/**
 * Нарисованный холодильник: корпус, открытая дверца с бутылками, подсветка,
 * три стеклянные полки и ящик для овощей. Координаты SVG: корпус 40…800 по x,
 * 20…1280 по y; дверца открыта вправо до x ≈ 985.
 */
export type Shelf = "top" | "middle" | "bottom" | "drawer";
export type FridgeItem = { product: Product; shelf: Shelf; at: number };

/** Пол каждого отсека (на нём стоят продукты) и потолок (из-под него они падают). */
const FLOOR: Record<Shelf, number> = { top: 318, middle: 588, bottom: 848, drawer: 1040 };
const CEIL: Record<Shelf, number> = { top: 64, middle: 330, bottom: 600, drawer: 860 };
const SHELF_FRONTS = [330, 600, 860];
/** Низ камеры и низ корпуса. */
const IN_Y1 = 1060;
const BODY_BOTTOM = 1100;
const IN_X0 = 80;
const IN_X1 = 760;
const FALL = 9;

export const DEFAULT_SHELF_LABELS: Record<Shelf, { text: string; color: string }> = {
  top: { text: "Готовая еда", color: GREEN },
  middle: { text: "Молочка и яйца", color: INDIGO },
  bottom: { text: "Сырое мясо и рыба", color: "#e0463a" },
  drawer: { text: "Овощи", color: "#3f8f3a" },
};

/** Продукт с вычисленным местом: `x` в координатах холодильника, `startFrame` — начало падения. */
export type PlacedItem = { product: Product; shelf: Shelf; x: number; scale: number; startFrame: number };

/** Раскладка: продукты одной полки делят её ширину поровну в порядке перечисления. */
export function layoutItems(items: { product: Product; shelf: Shelf; startFrame: number }[]): PlacedItem[] {
  const byShelf = new Map<Shelf, typeof items>();
  for (const item of items) byShelf.set(item.shelf, [...(byShelf.get(item.shelf) ?? []), item]);
  const placed: PlacedItem[] = [];
  for (const [shelf, list] of byShelf) {
    const n = list.length;
    const left = shelf === "drawer" ? 120 : IN_X0 + 10;
    const right = shelf === "drawer" ? 720 : IN_X1 - 10;
    const slot = (right - left) / n;
    list.forEach((item, i) => {
      const veg = VEGETABLES.includes(item.product);
      const base = veg ? 1.05 : 1.12;
      placed.push({ ...item, x: left + slot * (i + 0.5), scale: Math.min(base, (slot - 10) / (veg ? 125 : 190)) });
    });
  }
  return placed;
}

function DroppingItem({ item, frame }: { item: PlacedItem; frame: number }) {
  const f = frame - item.startFrame;
  if (f < 0) return null;
  const height = PRODUCT_HEIGHT[item.product] * item.scale;
  const dist = FLOOR[item.shelf] - CEIL[item.shelf] + height + 10;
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
  const puff = g >= 0 && g < 10 ? g / 10 : null;
  return (
    <g transform={`translate(${item.x} ${FLOOR[item.shelf]})`}>
      <ellipse cx={0} cy={2} rx={95 * item.scale * (0.55 + 0.45 * near)} ry={9 * item.scale} fill="#1c2a3a" opacity={0.2 * near} />
      <g transform={`translate(0 ${y}) rotate(${rot}) scale(${item.scale * sx} ${item.scale * sy})`}>
        <ProductArt product={item.product} />
      </g>
      {puff !== null
        ? [-1, 1].map((side) => (
            <g key={side} opacity={1 - puff}>
              <circle cx={side * (70 * item.scale + puff * 50)} cy={-8 - puff * 20} r={9 * (1 - puff * 0.6)} fill="#fff" />
              <circle cx={side * (50 * item.scale + puff * 34)} cy={-22 - puff * 30} r={6 * (1 - puff * 0.6)} fill="#fff" />
            </g>
          ))
        : null}
    </g>
  );
}

function ShelfLabel({ x, y, text, color, t }: { x: number; y: number; text: string; color: string; t: number }) {
  if (t <= 0.001) return null;
  const w = text.length * 30 + 64;
  return (
    <g transform={`translate(${x} ${y}) scale(${t}) rotate(${(1 - t) * -8})`}>
      <rect x={0} y={8} width={w} height={80} rx={40} fill={NAVY} opacity={0.4} />
      <rect x={0} y={0} width={w} height={80} rx={40} fill={color} stroke="#fff" strokeWidth={5} />
      <text x={w / 2} y={56} textAnchor="middle" fontFamily={FONT} fontWeight={800} fontSize={50} fill="#fff">
        {text}
      </text>
    </g>
  );
}

function DoorBin({ y, bottles }: { y: number; bottles: { color: string; cap: string; h: number }[] }) {
  const slope = 30 / 156;
  return (
    <g>
      {bottles.map((b, i) => {
        const x = 830 + i * 46;
        const bottom = y + 44 - (x - 812) * slope;
        return (
          <g key={i}>
            <rect x={x} y={bottom - b.h} width={34} height={b.h} rx={10} fill={b.color} />
            <rect x={x + 9} y={bottom - b.h - 14} width={16} height={18} rx={4} fill={b.cap} />
            <rect x={x + 5} y={bottom - b.h + 12} width={6} height={b.h - 28} rx={3} fill="#fff" opacity={0.35} />
          </g>
        );
      })}
      <polygon points={`812,${y - 4} 968,${y - 34} 968,${y + 34} 812,${y + 60}`} fill="#e3f1f8" opacity={0.88} />
      <line x1={812} y1={y - 4} x2={968} y2={y - 34} stroke="#fff" strokeWidth={6} />
    </g>
  );
}

export function FridgeArt({
  items,
  frame,
  door = true,
  doorSwing = 1,
  lightOn = 1,
  labels,
  id,
  badge = true,
  children,
}: {
  items: PlacedItem[];
  frame: number;
  door?: boolean;
  /** Насколько раскрыта дверца (0 — у петли, 1 — открыта, >1 — перелёт при открытии). */
  doorSwing?: number;
  lightOn?: number;
  labels?: Partial<Record<Shelf, { text: string; color: string } | null>>;
  id: string;
  /** Табло «+3 °C» на корпусе (false — кадр без текста). */
  badge?: boolean;
  children?: ReactNode;
}) {
  const { fps } = useVideoConfig();
  const shelves: Shelf[] = ["top", "middle", "bottom", "drawer"];
  return (
    <>
      <defs>
        <radialGradient id={`${id}-glow`} cx="0.5" cy="0" r="0.9">
          <stop offset="0" stopColor="#fffbe8" stopOpacity={0.95} />
          <stop offset="0.6" stopColor="#f4fbff" stopOpacity={0.25} />
          <stop offset="1" stopColor="#f4fbff" stopOpacity={0} />
        </radialGradient>
        <linearGradient id={`${id}-body`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f6f8fa" />
          <stop offset="0.85" stopColor="#e9edf2" />
          <stop offset="1" stopColor="#d3dae2" />
        </linearGradient>
        {shelves.map((shelf) => (
          <clipPath key={shelf} id={`${id}-clip-${shelf}`}>
            <rect x={IN_X0} y={CEIL[shelf]} width={IN_X1 - IN_X0} height={FLOOR[shelf] - CEIL[shelf] + 18} />
          </clipPath>
        ))}
      </defs>
      {/* тень на полу и ножки */}
      <ellipse cx={door ? 500 : 420} cy={BODY_BOTTOM + 6} rx={door ? 500 : 420} ry={22} fill="#3b2410" opacity={0.28} />
      <rect x={90} y={BODY_BOTTOM - 10} width={60} height={18} rx={6} fill="#8d97a5" />
      <rect x={690} y={BODY_BOTTOM - 10} width={60} height={18} rx={6} fill="#8d97a5" />
      {/* корпус */}
      <rect x={40} y={20} width={760} height={BODY_BOTTOM - 20} rx={52} fill={`url(#${id}-body)`} stroke="#c3ccd7" strokeWidth={4} />
      {badge ? (
        <>
          <rect x={376} y={30} width={88} height={26} rx={8} fill="#1d2433" />
          <text x={420} y={50} textAnchor="middle" fontFamily={FONT} fontWeight={800} fontSize={20} fill="#a3f7d7">
            +3 °C
          </text>
        </>
      ) : null}
      {/* камера: задняя стенка, боковины, потолок, дно */}
      <rect x={IN_X0} y={64} width={IN_X1 - IN_X0} height={IN_Y1 - 64} rx={26} fill="#dce9f2" />
      <rect x={128} y={100} width={584} height={IN_Y1 - 136} fill="#eef6fb" />
      <polygon points={`80,64 128,100 128,${IN_Y1 - 36} 80,${IN_Y1}`} fill="#d2e1ec" />
      <polygon points={`760,64 712,100 712,${IN_Y1 - 36} 760,${IN_Y1}`} fill="#c9d9e5" />
      <polygon points="80,64 760,64 712,100 128,100" fill="#e2edf5" />
      <rect x={IN_X0} y={64} width={IN_X1 - IN_X0} height={IN_Y1 - 64} rx={26} fill={`url(#${id}-glow)`} opacity={lightOn} />
      <rect x={340} y={68} width={160} height={18} rx={9} fill={lightOn > 0.5 ? "#fffbe0" : "#cfd6de"} />
      {/* стеклянные полки */}
      {SHELF_FRONTS.map((s) => (
        <polygon key={s} points={`${IN_X0},${s} ${IN_X1},${s} 712,${s - 28} 128,${s - 28}`} fill="#cfe8f3" opacity={0.6} />
      ))}
      {/* ящик: внутренность */}
      <rect x={100} y={870} width={640} height={180} rx={14} fill="#d3e5ee" />
      {/* продукты по отсекам */}
      {shelves.map((shelf) => (
        <g key={shelf} clipPath={`url(#${id}-clip-${shelf})`}>
          {items
            .filter((item) => item.shelf === shelf)
            .map((item, i) => (
              <DroppingItem key={`${item.product}-${i}`} item={item} frame={frame} />
            ))}
        </g>
      ))}
      {/* кромки полок */}
      {SHELF_FRONTS.map((s) => (
        <g key={s}>
          <rect x={IN_X0} y={s - 2} width={IN_X1 - IN_X0} height={13} fill="#f4fbff" opacity={0.95} />
          <rect x={IN_X0} y={s + 9} width={IN_X1 - IN_X0} height={3} fill="#a9c6d6" />
        </g>
      ))}
      {/* передняя панель ящика — полупрозрачная */}
      <rect x={92} y={978} width={656} height={80} rx={18} fill="#bfe6d8" opacity={0.45} stroke="#93cdb9" strokeWidth={4} />
      <rect x={330} y={986} width={180} height={14} rx={7} fill="#fff" opacity={0.75} />
      {/* темнота до того, как зажёгся свет */}
      <rect x={IN_X0} y={64} width={IN_X1 - IN_X0} height={IN_Y1 - 64} rx={26} fill="#1b2533" opacity={(1 - lightOn) * 0.75} />
      {/* подписи полок — когда приземлился первый продукт */}
      {labels
        ? shelves.map((shelf) => {
            const label = labels[shelf];
            const first = Math.min(...items.filter((it) => it.shelf === shelf).map((it) => it.startFrame));
            if (!label || !Number.isFinite(first)) return null;
            const t = spring({ frame: frame - first - FALL, fps, config: { damping: 11, stiffness: 220, mass: 0.6 } });
            const y = shelf === "drawer" ? 976 : CEIL[shelf] + (shelf === "top" ? 14 : 10);
            return <ShelfLabel key={shelf} x={shelf === "drawer" ? 108 : 92} y={y} text={label.text} color={label.color} t={t} />;
          })
        : null}
      {/* открытая дверца */}
      {door && doorSwing > 0.001 ? (
        <g transform={`translate(800 0) scale(${doorSwing} 1) translate(-800 0)`}>
          <polygon points="800,34 985,0 985,1120 800,1086" fill="#dfe5ec" stroke="#c3ccd7" strokeWidth={4} />
          <polygon points="812,60 968,32 968,1088 812,1060" fill="#f3f6f9" stroke="#cfd7e0" strokeWidth={6} />
          <DoorBin
            y={290}
            bottles={[
              { color: "#bfe3f5", cap: "#4d8be8", h: 150 },
              { color: "#d8322b", cap: "#fff", h: 120 },
              { color: "#f6a33a", cap: "#3f8f3a", h: 136 },
            ]}
          />
          <DoorBin
            y={590}
            bottles={[
              { color: "#7cb342", cap: "#fff", h: 110 },
              { color: "#f3e3b5", cap: "#b8442a", h: 96 },
              { color: "#bfe3f5", cap: "#4d8be8", h: 140 },
            ]}
          />
          <DoorBin
            y={890}
            bottles={[
              { color: "#fff", cap: "#4d8be8", h: 124 },
              { color: "#e85d3f", cap: "#fff", h: 104 },
              { color: "#ffd23f", cap: "#e0463a", h: 92 },
            ]}
          />
        </g>
      ) : null}
      {children}
    </>
  );
}

/** Свет мигает и зажигается, как при открытии дверцы. */
function lightAt(frame: number): number {
  if (frame < 3) return 0;
  return [0.2, 0.9, 0.4, 1][frame - 3] ?? 1;
}

/**
 * Камера холодильника: `s` — пикселей на единицу рисунка, `x0`/`y0` — где на
 * экране точка (0, 0) рисунка. Холодильник целиком в кадре и по центру:
 * открытый — по центру корпус + дверца (40…985), закрытый — по центру корпус
 * (40…800). Ножки стоят на y = 1360, полоса подписей (1380–1600) — на полу,
 * верх холодильника ниже плашки логотипа (до y ≈ 130).
 */
export type FridgeCam = { s: number; x0: number; y0: number };
/** Линия пола всех холодильных сцен (экранные пиксели). */
export const FLOOR_Y = 1360;
const camFor = (s: number, open: number): FridgeCam => {
  // Центр корпуса — 420, центр корпуса с открытой дверцей — (40 + 985) / 2.
  // `open` > 1 — перелёт дверцы при открытии: камера идёт следом, чтобы край дверцы не упирался в кадр.
  const mid = 420 + (512.5 - 420) * Math.max(0, Math.min(1.3, open));
  return { s, x0: 540 - mid * s, y0: FLOOR_Y - BODY_BOTTOM * s };
};
const BIG_S = 0.98;
export const BIG_CAM: FridgeCam = camFor(BIG_S, 1);
const TITLED_CAM: FridgeCam = camFor(0.92, 1);

/** Как сцена появляется: `slide` — холодильник въезжает снизу, `none` — уже стоит (повторный кадр),
 *  `closed` — уже стоит с закрытой дверцей и открывается в `openAt`. */
export type FridgeEntrance = "slide" | "none" | "closed";

/** Холодильник целиком на кухонном фоне. `zoom` — наезд камеры: масштаб, точка-якорь и сдвиг в пикселях экрана. */
function FridgeStage({
  cam,
  entrance = "slide",
  children,
  zoom,
}: {
  cam: FridgeCam;
  entrance?: FridgeEntrance;
  children: ReactNode;
  zoom?: { scale: number; origin: [number, number]; shift?: [number, number] };
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = entrance !== "slide" ? 1 : spring({ frame, fps, config: { damping: 14, stiffness: 150, mass: 0.8 } });
  const floorY = cam.y0 + BODY_BOTTOM * cam.s;
  const shift = zoom?.shift ?? [0, 0];
  return (
    <AbsoluteFill>
      <KitchenBg floorY={floorY} />
      <AbsoluteFill
        style={{
          transform: zoom ? `translate(${shift[0]}px, ${shift[1]}px) scale(${zoom.scale})` : undefined,
          transformOrigin: zoom ? `${zoom.origin[0]}px ${zoom.origin[1]}px` : undefined,
        }}
      >
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible", transform: `translateY(${(1 - enter) * 1300}px)` }}>
          <g transform={`translate(${cam.x0} ${cam.y0}) scale(${cam.s})`}>{children}</g>
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** Точка рисунка → пиксели экрана (без наезда). */
const toScreen = (cam: FridgeCam, x: number, y: number): [number, number] => [cam.x0 + x * cam.s, cam.y0 + y * cam.s];

function Sticker({ text, color = YELLOW, ink = NAVY, top, rotate = -2, delay = 4, size = 66 }: { text: string; color?: string; ink?: string; top: number; rotate?: number; delay?: number; size?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = spring({ frame: frame - delay, fps, config: { damping: 10, stiffness: 200, mass: 0.6 } });
  return (
    <div style={{ position: "absolute", top, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
      <div
        style={{
          padding: "14px 40px 18px",
          borderRadius: 22,
          background: color,
          color: ink,
          fontFamily: FONT,
          fontSize: size,
          fontWeight: 800,
          letterSpacing: "-0.01em",
          boxShadow: `0 12px 0 ${NAVY}`,
          transform: `rotate(${rotate}deg) scale(${t})`,
        }}
      >
        {text}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------
 * Сцены
 * ------------------------------------------------------------------- */

/** Холодильник: продукты падают на полки в моменты `at` (секунды ролика). */
export function FridgeScene({
  items,
  title,
  labels,
  beatStart,
}: {
  items: FridgeItem[];
  title?: string;
  labels?: Partial<Record<Shelf, string>>;
  beatStart: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const placed = layoutItems(
    items.map((item) => ({
      product: item.product,
      shelf: item.shelf,
      // Положенное до начала бита уже лежит.
      startFrame: item.at < beatStart ? -1000 : Math.round((item.at - beatStart) * fps),
    })),
  );
  const shelfLabels = Object.fromEntries(
    (Object.keys(DEFAULT_SHELF_LABELS) as Shelf[]).map((shelf) => [shelf, { ...DEFAULT_SHELF_LABELS[shelf], text: labels?.[shelf] ?? DEFAULT_SHELF_LABELS[shelf].text }]),
  ) as Record<Shelf, { text: string; color: string }>;
  return (
    <AbsoluteFill>
      <FridgeStage cam={title ? TITLED_CAM : BIG_CAM}>
        <FridgeArt id="fridge" items={placed} frame={frame} lightOn={lightAt(frame)} labels={shelfLabels} />
      </FridgeStage>
      {title ? <Sticker text={title} top={74} /> : null}
    </AbsoluteFill>
  );
}

/**
 * Закрытая дверца — лицевая сторона: ручка слева (петли справа), табло +3 °C,
 * магниты с запиской и детским рисунком (без читаемого текста). `sx` — ширина
 * при повороте на петлях (1 — закрыта, 0 — ребром к зрителю), `glow` — дыхание табло.
 */
function ClosedDoor({ sx, glow, id }: { sx: number; glow: number; id: string }) {
  if (sx <= 0.001) return null;
  // Свободный край при открытии идёт на зрителя — чуть растёт по высоте.
  const e = (1 - sx) * 70;
  const left = 800 - 760 * sx;
  const shade = (1 - sx) * 0.35;
  const swinging = sx < 0.999;
  return (
    <g>
      <defs>
        <linearGradient id={`${id}-door`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#f1f4f7" />
          <stop offset="1" stopColor="#dde3ea" />
        </linearGradient>
        <filter id={`${id}-led`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={6} />
        </filter>
      </defs>
      {swinging ? (
        <polygon points={`800,20 ${left},${20 - e} ${left},${1100 + e} 800,1100`} fill={`url(#${id}-door)`} stroke="#b9c3ce" strokeWidth={5} />
      ) : (
        <>
          <rect x={40} y={20} width={760} height={1080} rx={52} fill={`url(#${id}-door)`} stroke="#b9c3ce" strokeWidth={5} />
          {/* уплотнитель по краю и блик */}
          <rect x={52} y={32} width={736} height={1056} rx={44} fill="none" stroke="#e6ebf0" strokeWidth={4} />
          <rect x={150} y={70} width={26} height={980} rx={13} fill="#fff" opacity={0.7} />
        </>
      )}
      <g transform={`translate(800 0) scale(${sx} 1) translate(-800 0)`}>
        {/* ручка */}
        <rect x={78} y={318} width={46} height={420} rx={23} fill="#9aa6b4" />
        <rect x={70} y={310} width={46} height={420} rx={23} fill="#c9d2dc" stroke="#8d99a8" strokeWidth={4} />
        <rect x={82} y={330} width={12} height={380} rx={6} fill="#fff" opacity={0.8} />
        {/* табло */}
        <rect x={300} y={96} width={240} height={96} rx={22} fill="#1d2433" stroke="#9aa6b4" strokeWidth={5} />
        <text x={420} y={164} textAnchor="middle" fontFamily={FONT} fontWeight={800} fontSize={60} fill="#a3f7d7" filter={`url(#${id}-led)`} opacity={0.35 + glow * 0.45}>
          +3 °C
        </text>
        <text x={420} y={164} textAnchor="middle" fontFamily={FONT} fontWeight={800} fontSize={60} fill="#a3f7d7">
          +3 °C
        </text>
        {/* записка под красным магнитом */}
        <g transform="rotate(-6 470 420)">
          <rect x={386} y={330} width={180} height={210} rx={6} fill="#000" opacity={0.08} transform="translate(6 8)" />
          <rect x={386} y={330} width={180} height={210} rx={6} fill="#fff3a6" />
          {[388, 420, 452, 484].map((y, i) => (
            <rect key={y} x={410} y={y} width={i === 3 ? 80 : 130} height={10} rx={5} fill="#c9b765" />
          ))}
        </g>
        <circle cx={470} cy={332} r={22} fill="#e0463a" stroke="#a82c22" strokeWidth={4} />
        <circle cx={463} cy={325} r={7} fill="#fff" opacity={0.6} />
        {/* детский рисунок: солнце и домик, под синим магнитом */}
        <g transform="rotate(5 640 700)">
          <rect x={540} y={600} width={200} height={190} rx={6} fill="#000" opacity={0.08} transform="translate(6 8)" />
          <rect x={540} y={600} width={200} height={190} rx={6} fill="#ffffff" stroke="#e3e7ec" strokeWidth={3} />
          <circle cx={700} cy={640} r={20} fill="#ffcf3f" />
          <polygon points="580,720 630,672 680,720" fill="#e85d3f" />
          <rect x={592} y={720} width={76} height={50} fill="#5aa9e6" />
          <rect x={620} y={738} width={20} height={32} fill="#7a5236" />
          <rect x={552} y={770} width={176} height={8} rx={4} fill="#7cb342" />
        </g>
        <circle cx={640} cy={604} r={20} fill="#4d8be8" stroke="#2f62b3" strokeWidth={4} />
        {/* ещё магниты: зелёное яблоко и жёлтая звезда */}
        <circle cx={300} cy={560} r={34} fill="#7cb342" stroke="#4f7d22" strokeWidth={4} />
        <rect x={296} y={516} width={8} height={18} rx={4} fill="#6b462d" />
        <ellipse cx={316} cy={520} rx={14} ry={7} fill="#3f8f3a" transform="rotate(-25 316 520)" />
        <polygon
          points="300,830 312,864 348,864 319,885 330,920 300,899 270,920 281,885 252,864 288,864"
          fill="#ffd23f"
          stroke="#c9a21c"
          strokeWidth={4}
          strokeLinejoin="round"
        />
      </g>
      {/* при повороте дверца уходит в тень */}
      {swinging ? <polygon points={`800,20 ${left},${20 - e} ${left},${1100 + e} 800,1100`} fill="#1c2a3a" opacity={shade} /> : null}
    </g>
  );
}

/** Облачко холода из открывшейся дверцы: `f` — кадры с начала, оседает вниз и тает за ~22 кадра. */
function ColdPuff({ f, id }: { f: number; id: string }) {
  if (f < 0 || f > 24) return null;
  const p = f / 24;
  const blobs = [
    { x: 70, y: 260, dx: -60, dy: 30, r: 60 },
    { x: 60, y: 520, dx: -80, dy: 50, r: 75 },
    { x: 80, y: 780, dx: -70, dy: 70, r: 70 },
    { x: 140, y: 1040, dx: -40, dy: 40, r: 80 },
    { x: 360, y: 1060, dx: 0, dy: 50, r: 90 },
    { x: 600, y: 1060, dx: 40, dy: 45, r: 80 },
    { x: 260, y: 700, dx: -30, dy: 60, r: 70 },
    { x: 520, y: 420, dx: 10, dy: 50, r: 60 },
  ];
  return (
    <>
      <defs>
        <filter id={`${id}-puff`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={18} />
        </filter>
      </defs>
      <g filter={`url(#${id}-puff)`} opacity={(1 - p) * 0.85}>
        {blobs.map((b, i) => (
          <circle key={i} cx={b.x + b.dx * p * 1.6} cy={b.y + b.dy * p * 1.6} r={b.r * (0.5 + p * 0.9)} fill="#ffffff" />
        ))}
      </g>
    </>
  );
}

/** Капля сока: `k` — размер (1 — обычная, 2+ — крупный план). */
function juiceDrop(key: string, x: number, y: number, k: number) {
  return (
    <path
      key={key}
      d={`M${x},${y - 34 * k} C${x - 14 * k},${y - 4 * k} ${x - 14 * k},${y + 10 * k} ${x},${y + 13 * k} C${x + 14 * k},${y + 10 * k} ${x + 14 * k},${y - 4 * k} ${x},${y - 34 * k}Z`}
      fill="#c8323f"
    />
  );
}

/**
 * Неправильно: сырая курица над салатом, сок капает в салат снова и снова.
 * `entrance: "none"` — холодильник уже стоит и свет горит (повторный кадр после фото);
 * `focus: "drip"` — крупный план курицы над салатом (≈1.8×), большая капля падает и разлетается брызгами.
 * `entrance: "closed"` — холодильник стоит закрытым (внутри ничего не видно), в `openAt` дверца
 * распахивается с перелётом, мигает свет, выходит облачко холода и начинает капать; с `zoomAt`
 * камера за ~0,6 с наезжает 1 → 1.8× на курицу над салатом, и падает большая капля. Время — секунды ролика.
 */
export function FridgeWrongScene({
  length,
  entrance = "slide",
  focus,
  beatStart = 0,
  openAt,
  zoomAt,
}: {
  length: number;
  entrance?: FridgeEntrance;
  focus?: "drip";
  beatStart?: number;
  openAt?: number;
  zoomAt?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const closed = entrance === "closed";
  const openFrame = closed ? Math.round(((openAt ?? beatStart) - beatStart) * fps) : -1000;
  const zoomFrame = closed && zoomAt !== undefined ? Math.round((zoomAt - beatStart) * fps) : undefined;
  // Дверца: пружина с перелётом: раскрыта к 5-му кадру, перелёт ~1.17 и успокаивается к ~12-му. До 0.45 поворачивается лицевая сторона, дальше — внутренняя с полками.
  const swing = closed ? spring({ frame: frame - openFrame, fps, config: { damping: 10, stiffness: 150, mass: 0.7 } }) : 1;
  const FRONT = 0.45;
  const frontSx = swing < FRONT ? Math.cos(((swing / FRONT) * Math.PI) / 2) : 0;
  const innerSx = swing < FRONT ? 0 : swing <= 1 ? Math.sin((((swing - FRONT) / (1 - FRONT)) * Math.PI) / 2) : 1 + (swing - 1) * 1.4;
  const close = focus === "drip" || zoomFrame !== undefined;
  const X = 300;
  const items: PlacedItem[] = [
    { product: "chicken", shelf: "top", x: X, scale: 1.2, startFrame: -1000 },
    { product: "milk", shelf: "top", x: 600, scale: 1.1, startFrame: -1000 },
    { product: "salad", shelf: "middle", x: X, scale: 1.2, startFrame: -1000 },
    { product: "cheese", shelf: "middle", x: 590, scale: 1.1, startFrame: -1000 },
    { product: "sausage", shelf: "bottom", x: 250, scale: 1.1, startFrame: -1000 },
    { product: "eggs", shelf: "bottom", x: 560, scale: 1.1, startFrame: -1000 },
    { product: "carrot", shelf: "drawer", x: 230, scale: 1.1, startFrame: -1000 },
    { product: "tomato", shelf: "drawer", x: 420, scale: 1.1, startFrame: -1000 },
    { product: "pepper", shelf: "drawer", x: 600, scale: 1.1, startFrame: -1000 },
  ];
  // Цикл капли: набухает на кромке (0–10), падает (10–18), разбивается о салат (18–PERIOD).
  const DRIP_START = closed ? (zoomFrame ?? openFrame) + 2 : close ? 2 : 8;
  const PERIOD = close ? 30 : 22;
  const lipY = 342;
  const saladTop = FLOOR.middle - 118 * 1.2;
  const columns = close
    ? [
        { dx: 6, offset: 0, k: 2.3 },
        // При открытии дверцы мелкая капля уже срывается — до наезда видно, что сок течёт.
        { dx: -44, offset: closed ? openFrame + 5 - DRIP_START : 15, k: 1.1 },
      ]
    : [
        { dx: -36, offset: 0, k: 1 },
        { dx: 8, offset: 9, k: 1 },
        { dx: 42, offset: 15, k: 1 },
      ];
  const drops: ReactNode[] = [];
  let landed = 0;
  columns.forEach((col, ci) => {
    const local = frame - DRIP_START - col.offset;
    if (local < 0) return;
    const g = local % PERIOD;
    // Капля долетает до салата на 18-м кадре цикла — столько пятен уже на салате.
    landed += local >= 18 ? Math.floor((local - 18) / PERIOD) + 1 : 0;
    const x = X + col.dx;
    const k = col.k;
    if (g < 10) {
      const r = (3 + g * 0.7) * k;
      drops.push(<path key={`d${ci}`} d={`M${x},${lipY - 2} C${x - r},${lipY + r} ${x - r},${lipY + r * 2} ${x},${lipY + r * 2.2} C${x + r},${lipY + r * 2} ${x + r},${lipY + r} ${x},${lipY - 2}Z`} fill="#c8323f" />);
    } else if (g < 18) {
      const p = (g - 10) / 8;
      const from = lipY + 20 * k;
      const to = saladTop - 10 * k;
      drops.push(juiceDrop(`d${ci}`, x, from + (to - from) * p * p, k));
    } else {
      const p = Math.min(1, (g - 18) / (close ? 10 : 4));
      drops.push(<ellipse key={`d${ci}`} cx={x} cy={saladTop + 6} rx={(8 + p * 22) * k} ry={(3 + p * 6) * k} fill="#c8323f" opacity={0.85 * (1 - p)} />);
      // Брызги веером по параболе.
      if (k > 1.5) {
        [-2.4, -1.6, -0.8, 0.8, 1.6, 2.4].forEach((a, i) => {
          const vx = a * 11 * k;
          const vy = (16 - Math.abs(a) * 3) * k;
          drops.push(<circle key={`s${ci}-${i}`} cx={x + vx * p * 2} cy={saladTop - vy * p * 2 + 40 * k * p * p * 2} r={(4.5 - Math.abs(a)) * k * (1 - p * 0.5)} fill="#c8323f" opacity={1 - p} />);
        });
      }
    }
  });
  const stains: [number, number, number][] = [
    [-30, 14, 9],
    [12, 4, 8],
    [44, 18, 10],
    [-8, 30, 7],
    [26, 34, 8],
    [-46, 34, 7],
    [60, 4, 6],
  ];
  const warnAt = closed
    ? (zoomFrame ?? openFrame) + Math.round(0.7 * fps)
    : Math.min(Math.round((close ? 0.7 : 1.1) * fps), Math.round(length * 0.45));
  const warn = spring({ frame: frame - warnAt, fps, config: { damping: 9, stiffness: 220, mass: 0.6 } });
  const pulse = frame >= warnAt ? 0.5 + 0.5 * Math.sin((frame - warnAt) / 3) : 0;
  // Камера: закрытый — по центру корпус, по мере открытия дверцы плавно сдвигается к центру корпуса с дверцей.
  const cam = closed ? camFor(BIG_S, innerSx) : BIG_CAM;
  // Обычный кадр: лёгкий наезд 1 → 1.08 на курицу с салатом. Крупный план: 1.8 → 1.95, точка между ними — в центре кадра.
  const anchor = toScreen(cam, X, 440);
  const fullShift: [number, number] = [540 - anchor[0], 840 - anchor[1]];
  const ZOOM_IN = Math.round(0.6 * fps);
  const idle = closed ? 1 + 0.015 * Math.min(1, frame / Math.max(1, zoomFrame ?? openFrame + 30)) : 1;
  const push = zoomFrame !== undefined ? interpolate(frame, [zoomFrame, zoomFrame + ZOOM_IN], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) }) : 0;
  const sway = closed ? Math.sin(frame / 22) * 3 * (1 - push) : 0;
  const zoom = closed
    ? {
        scale:
          frame < (zoomFrame ?? Infinity) + ZOOM_IN
            ? idle + (1.8 - idle) * push
            : interpolate(frame, [(zoomFrame ?? 0) + ZOOM_IN, Math.max((zoomFrame ?? 0) + ZOOM_IN + 1, length)], [1.8, 1.95], clamp),
        origin: anchor,
        shift: [fullShift[0] * push + sway, fullShift[1] * push] as [number, number],
      }
    : close
    ? { scale: interpolate(frame, [0, Math.max(1, length)], [1.8, 1.95], clamp), origin: anchor, shift: [540 - anchor[0], 840 - anchor[1]] as [number, number] }
    : { scale: interpolate(frame, [0, Math.max(1, length)], [1, 1.08], clamp), origin: toScreen(cam, 330, 420) };
  return (
    <AbsoluteFill>
      <FridgeStage cam={cam} entrance={entrance} zoom={zoom}>
        <FridgeArt
          id="fridge-wrong"
          items={items}
          frame={frame}
          doorSwing={innerSx}
          lightOn={entrance === "none" ? 1 : lightAt(frame - (closed ? openFrame : 0))}
        >
          {/* лужица сока под лотком и потёк по кромке */}
          <ellipse cx={X} cy={326} rx={120} ry={9} fill="#d9545f" opacity={0.55} />
          <rect x={X - 44} y={328} width={96} height={12} rx={6} fill="#d9545f" opacity={0.5} />
          {stains.slice(0, Math.min(stains.length, landed + (close ? 2 : 0))).map(([dx, dy, r], i) => (
            <ellipse key={i} cx={X + dx} cy={saladTop + dy} rx={r} ry={r * 0.6} fill="#b8283a" opacity={0.75} />
          ))}
          {drops}
          {frame >= warnAt && !close ? (
            <circle cx={X} cy={(lipY + saladTop) / 2} r={150 + pulse * 10} fill="none" stroke={RED} strokeWidth={10} strokeDasharray="28 18" opacity={warn} />
          ) : null}
        </FridgeArt>
        {closed ? (
          <>
            <ColdPuff f={frame - openFrame - 2} id="fridge-wrong" />
            <ClosedDoor sx={frontSx} glow={0.5 + 0.5 * Math.sin(frame / 9)} id="fridge-wrong" />
          </>
        ) : null}
      </FridgeStage>
      {/* предупреждение */}
      <AbsoluteFill style={{ boxShadow: `inset 0 0 0 ${14 + pulse * 8}px rgba(255,77,66,${0.75 * warn})`, pointerEvents: "none" }} />
      {frame >= warnAt ? (
        <div
          style={{
            position: "absolute",
            // Ниже логотипа канала (он сверху по центру) и не у края: Shorts на высоких телефонах срезает бока.
            ...(close ? { top: 250, right: 110 } : { top: 270, right: 110 }),
            display: "flex",
            alignItems: "center",
            gap: 18,
            transform: `rotate(5deg) scale(${warn})`,
            transformOrigin: "100% 50%",
          }}
        >
          <div style={{ width: 120, height: 120, borderRadius: "50%", background: RED, color: "#fff", fontFamily: FONT, fontSize: 92, fontWeight: 800, display: "grid", placeItems: "center", boxShadow: `0 10px 0 ${NAVY}` }}>!</div>
          <div style={{ padding: "16px 30px", borderRadius: 22, background: "#fff", color: RED, fontFamily: FONT, fontSize: 50, fontWeight: 800, lineHeight: 1.05, boxShadow: `0 10px 0 ${NAVY}` }}>
            сырое
            <br />
            над готовым
          </div>
        </div>
      ) : null}
    </AbsoluteFill>
  );
}

/** Кафе: два холодильника — «Сырое» и «Готовое». */
export function TwoFridgesScene() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const raw = layoutItems([
    { product: "chicken", shelf: "top", startFrame: 8 },
    { product: "steak", shelf: "middle", startFrame: 13 },
    { product: "fish", shelf: "bottom", startFrame: 18 },
    { product: "carrot", shelf: "drawer", startFrame: 22 },
    { product: "cucumber", shelf: "drawer", startFrame: 24 },
    { product: "tomato", shelf: "drawer", startFrame: 26 },
  ]);
  const ready = layoutItems([
    { product: "cake", shelf: "top", startFrame: 12 },
    { product: "salad", shelf: "middle", startFrame: 16 },
    { product: "soup", shelf: "middle", startFrame: 19 },
    { product: "sausage", shelf: "bottom", startFrame: 22 },
    { product: "cheese", shelf: "bottom", startFrame: 25 },
  ]);
  // Въезд короткий и начинается «на ходу»: склейка сюда идёт без свайпа, пустая кухня не должна мелькать.
  const rise = { damping: 16, stiffness: 220, mass: 0.7 };
  const second = spring({ frame: frame + 1, fps, config: rise });
  // Два корпуса целиком в кадре, пара — по центру, между ними узкий зазор; ножки — на общей линии пола.
  const S = 0.63;
  const GAP = 28;
  const width = 760 * S;
  const left = (1080 - 2 * width - GAP) / 2;
  const y0 = FLOOR_Y - BODY_BOTTOM * S;
  const floorY = FLOOR_Y;
  const fridges = [
    { id: "raw", items: raw, x0: left - 40 * S, label: "Сырое", color: "#e0463a", t: spring({ frame: frame + 4, fps, config: rise }), local: frame },
    { id: "ready", items: ready, x0: left + width + GAP - 40 * S, label: "Готовое", color: GREEN, t: second, local: frame },
  ];
  const top = y0 - 160;
  return (
    <AbsoluteFill>
      <KitchenBg floorY={floorY} />
      {fridges.map((f, i) => (
        <svg key={f.id} width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible", transform: `translateY(${(1 - f.t) * 1300}px)` }}>
          <g transform={`translate(${f.x0} ${y0}) scale(${S})`}>
            <FridgeArt id={`two-${f.id}`} items={f.items} frame={f.local} door={false} lightOn={lightAt(frame - i * 5)} />
          </g>
        </svg>
      ))}
      {fridges.map((f, i) => (
        <div key={`${f.id}-sign`} style={{ position: "absolute", top, left: f.x0 + 40 * S, width, display: "flex", justifyContent: "center" }}>
          <div
            style={{
              padding: "12px 40px 16px",
              borderRadius: 24,
              background: f.color,
              color: "#fff",
              fontFamily: FONT,
              fontSize: 70,
              fontWeight: 800,
              boxShadow: `0 12px 0 ${NAVY}`,
              transform: `rotate(${i ? 3 : -3}deg) scale(${spring({ frame: frame - 10 - i * 6, fps, config: { damping: 9, stiffness: 200, mass: 0.6 } })})`,
            }}
          >
            {f.label}
          </div>
        </div>
      ))}
    </AbsoluteFill>
  );
}
