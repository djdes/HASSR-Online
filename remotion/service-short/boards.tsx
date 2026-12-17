import type { ReactNode } from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { KitchenBg } from "./kitchen";
import { PRODUCT_HEIGHT, ProductArt, type Product } from "./products";
import { FONT, GREEN, NAVY, clamp } from "./theme";

/**
 * Разделочные доски (ролик №2): стойка с шестью досками, ошибка «курица и салат
 * на одной доске», цветовая схема 2×3 и правило «Сырое / Готовое».
 * Стиль — как у холодильника: 2D, светлая кухня, мягкие тени, продукты падают
 * на своё слово с отскоком. Все времена в пропсах — секунды ролика.
 */

export type BoardColor = "red" | "yellow" | "blue" | "green" | "white" | "brown";
export type BoardProduct = "steak" | "chicken" | "fish" | "vegetables" | "bread" | "cookedMeat";
export type BoardItem = { color: BoardColor; product: BoardProduct; boardAt: number; productAt: number };

const SHADES: Record<BoardColor, { face: string; edge: string; stroke?: string; scratch: string }> = {
  red: { face: "#D63A32", edge: "#9f241e", scratch: "#ec7b72" },
  yellow: { face: "#F2C230", edge: "#c08f10", scratch: "#f9dc7c" },
  blue: { face: "#2F6FD6", edge: "#1d4c9c", scratch: "#6f9be6" },
  green: { face: "#3BA55C", edge: "#26763f", scratch: "#78c58f" },
  white: { face: "#F4F1EA", edge: "#cfc7b7", stroke: "#b9b0a0", scratch: "#ffffff" },
  brown: { face: "#8A5A3B", edge: "#5f3b24", scratch: "#ad8062" },
};

/** Цвет «дыры» в ручке доски — фон кухни за доской. */
const HOLE = "#f3e7d3";
const RAW_PINK = "#ee7d8f";

/* ---------------------------------------------------------------------
 * Рисунки досок
 * ------------------------------------------------------------------- */

/** Доска, лежащая на столе (вид спереди-сверху): лицевая сторона, торец снизу, тень. Ручка-прорезь справа или сверху. */
function FlatBoard({ w, h, color, hole = "right", shadow = 1 }: { w: number; h: number; color: BoardColor; hole?: "right" | "top"; shadow?: number }) {
  const c = SHADES[color];
  const slot = hole === "right" ? { x: w - 62, y: h / 2 - 42, sw: 30, sh: 84 } : { x: w / 2 - 50, y: 34, sw: 100, sh: 30 };
  return (
    <g>
      <rect x={10} y={30} width={w} height={h} rx={34} fill="#3a2414" opacity={0.16 * shadow} />
      <rect x={4} y={22} width={w} height={h} rx={34} fill="#3a2414" opacity={0.1 * shadow} />
      <rect x={0} y={16} width={w} height={h} rx={32} fill={c.edge} />
      <rect x={0} y={0} width={w} height={h} rx={32} fill={c.face} stroke={c.stroke} strokeWidth={c.stroke ? 4 : 0} />
      {/* следы ножа */}
      {[
        [0.16, 0.3, 0.42, 0.24],
        [0.22, 0.62, 0.5, 0.7],
        [0.5, 0.4, 0.7, 0.46],
        [0.3, 0.84, 0.46, 0.8],
      ].map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x1 * w} y1={y1 * h} x2={x2 * w} y2={y2 * h} stroke={c.scratch} strokeWidth={3} strokeLinecap="round" opacity={0.55} />
      ))}
      {/* блик по верхней кромке */}
      <rect x={26} y={10} width={w * 0.55} height={9} rx={4.5} fill="#fff" opacity={0.3} />
      {/* прорезь-ручка: видно торец и фон за доской */}
      <rect x={slot.x} y={slot.y} width={slot.sw} height={slot.sh} rx={Math.min(slot.sw, slot.sh) / 2} fill={c.edge} />
      <rect x={slot.x} y={slot.y + 7} width={slot.sw} height={slot.sh - 7} rx={Math.min(slot.sw, slot.sh) / 2} fill={HOLE} />
    </g>
  );
}

/** Доска стоит в стойке (вид спереди, чуть сбоку): лицевая сторона и торец справа, прорезь сверху. */
function UprightBoard({ w, h, color, id, sweep }: { w: number; h: number; color: BoardColor; id: string; sweep: number }) {
  const c = SHADES[color];
  const T = 22;
  return (
    <g>
      <defs>
        <clipPath id={`${id}-clip`}>
          <rect x={0} y={0} width={w} height={h} rx={24} />
        </clipPath>
      </defs>
      <polygon points={`${w - 6},${10} ${w + T},${2} ${w + T},${h - 8} ${w - 6},${h}`} fill={c.edge} />
      <rect x={0} y={0} width={w} height={h} rx={24} fill={c.face} stroke={c.stroke} strokeWidth={c.stroke ? 4 : 0} />
      <rect x={12} y={20} width={9} height={h - 60} rx={4.5} fill="#fff" opacity={0.22} />
      {/* лёгкий проблеск света, бежит по стойке */}
      <g clipPath={`url(#${id}-clip)`}>
        <polygon points={`${sweep - 60},${-20} ${sweep + 10},${-20} ${sweep - 90},${h + 20} ${sweep - 160},${h + 20}`} fill="#fff" opacity={0.28} />
      </g>
      <rect x={w / 2 - 20} y={30} width={40} height={78} rx={20} fill={c.edge} />
      <rect x={w / 2 - 20} y={36} width={40} height={72} rx={20} fill={HOLE} />
    </g>
  );
}

/* ---------------------------------------------------------------------
 * Падение продукта на доску (как на полку холодильника)
 * ------------------------------------------------------------------- */

const FALL = 9;

function Drop({ f, scale, height, children, shadowW = 90 }: { f: number; scale: number; height: number; children: ReactNode; shadowW?: number }) {
  if (f < 0) return null;
  const dist = height * scale * 0.5 + 110;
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
  // Короткое падение с проявлением: продукт не пролетает над соседней доской сверху.
  const fade = Math.min(1, f / 3);
  return (
    <g opacity={fade}>
      <ellipse cx={0} cy={2} rx={shadowW * scale * (0.55 + 0.45 * near)} ry={10 * scale} fill="#1c1208" opacity={0.22 * near} />
      <g transform={`translate(0 ${y}) rotate(${rot}) scale(${scale * sx} ${scale * sy})`}>{children}</g>
      {puff !== null
        ? [-1, 1].map((side) => (
            <g key={side} opacity={1 - puff}>
              <circle cx={side * (70 * scale + puff * 50)} cy={-8 - puff * 20} r={9 * (1 - puff * 0.6)} fill="#fff" />
              <circle cx={side * (50 * scale + puff * 34)} cy={-22 - puff * 30} r={6 * (1 - puff * 0.6)} fill="#fff" />
            </g>
          ))
        : null}
    </g>
  );
}

/** Продукт доски: одна картинка или овощи (морковь, огурец, помидор) — падают по очереди через 3 кадра. */
function BoardProductDrop({ product, f, scale }: { product: BoardProduct; f: number; scale: number }) {
  if (product === "vegetables") {
    const veg: { p: Product; x: number; k: number; d: number }[] = [
      { p: "carrot", x: -96, k: 0.78, d: 0 },
      { p: "cucumber", x: 0, k: 0.82, d: 3 },
      { p: "tomato", x: 92, k: 0.95, d: 6 },
    ];
    return (
      <g>
        {veg.map((v) => (
          <g key={v.p} transform={`translate(${v.x * scale} 0)`}>
            <Drop f={f - v.d} scale={v.k * scale} height={PRODUCT_HEIGHT[v.p]} shadowW={50}>
              <ProductArt product={v.p} />
            </Drop>
          </g>
        ))}
      </g>
    );
  }
  return (
    <Drop f={f} scale={scale} height={PRODUCT_HEIGHT[product]}>
      <ProductArt product={product} bare />
    </Drop>
  );
}

/* ---------------------------------------------------------------------
 * 1. Стойка с шестью досками (хук: ответ не показываем)
 * ------------------------------------------------------------------- */

const RACK_ORDER: BoardColor[] = ["red", "yellow", "blue", "green", "white", "brown"];
const COUNTER_Y = 1250;

export function BoardRackScene({ beatStart, bounceAt, length }: { beatStart: number; bounceAt?: number; length: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const bounceFrame = bounceAt === undefined ? undefined : Math.round((bounceAt - beatStart) * fps);
  const W = 124;
  const STEP = 150;
  const x0 = (1080 - (RACK_ORDER.length - 1) * STEP - W - 22) / 2;
  const heights = [780, 740, 800, 760, 720, 770];
  const tilts = [-2.2, 1.4, -1, 1.8, -1.6, 2.4];
  const base = COUNTER_Y - 18;
  // Камера: медленный наезд 0.86 → 0.9 за бит, чтобы стоп-кадр жил. Меньше 1: крайние доски
  // не должны попасть под обрезку боков в Shorts на высоких телефонах.
  const push = interpolate(frame, [0, Math.max(1, length)], [0.86, 0.9], clamp);
  return (
    <AbsoluteFill>
      <KitchenBg floorY={COUNTER_Y} />
      <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: "540px 900px" }}>
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {/* тень стойки на столешнице */}
          <ellipse cx={540} cy={COUNTER_Y + 22} rx={500} ry={26} fill="#3a2414" opacity={0.25} />
          {/* задняя перекладина стойки */}
          <rect x={x0 - 40} y={base - 250} width={RACK_ORDER.length * STEP + 50} height={16} rx={8} fill="#a9b3bf" />
          {RACK_ORDER.map((color, i) => {
            const h = heights[i];
            const f = bounceFrame === undefined ? -1 : frame - bounceFrame - Math.round(i * 2.5);
            // Подскок на «досок»: вверх ~56 px за 4 кадра, вниз, приземление с лёгким «сплющиванием».
            let up = 0;
            let sq = 0;
            if (f >= 0 && f < 9) up = -56 * Math.sin((Math.PI * f) / 9);
            else if (f >= 9) sq = Math.exp(-(f - 9) / 3) * Math.cos((f - 9) * 1.4) * 0.05;
            const sweep = ((frame * 7 + i * 60) % 900) - 200;
            return (
              <g key={color} transform={`translate(${x0 + i * STEP} ${base + up}) rotate(${tilts[i]}) scale(${1 + sq} ${1 - sq})`}>
                <g transform={`translate(0 ${-h})`}>
                  <UprightBoard w={W} h={h} color={color} id={`rack-${color}`} sweep={sweep} />
                </g>
              </g>
            );
          })}
          {/* передняя часть стойки: прутья-разделители и основание */}
          {RACK_ORDER.map((_, i) => (
            <rect key={i} x={x0 + i * STEP - 18} y={base - 210} width={12} height={216} rx={6} fill="#c3ccd6" stroke="#8f99a6" strokeWidth={2} />
          ))}
          <rect x={x0 + RACK_ORDER.length * STEP - 18} y={base - 210} width={12} height={216} rx={6} fill="#c3ccd6" stroke="#8f99a6" strokeWidth={2} />
          <rect x={x0 - 40} y={base - 6} width={RACK_ORDER.length * STEP + 50} height={26} rx={10} fill="#d5dce4" stroke="#8f99a6" strokeWidth={3} />
          <rect x={x0 - 30} y={base - 2} width={RACK_ORDER.length * STEP + 30} height={6} rx={3} fill="#fff" opacity={0.7} />
          <rect x={x0 - 30} y={base + 18} width={30} height={12} rx={4} fill="#7d8794" />
          <rect x={x0 + RACK_ORDER.length * STEP - 20} y={base + 18} width={30} height={12} rx={4} fill="#7d8794" />
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/* ---------------------------------------------------------------------
 * 2. Ошибка: сырая курица и салат на одной зелёной доске (вид сверху)
 * ------------------------------------------------------------------- */

/** Деревянная столешница сверху: доски, волокна, тёплый свет. */
function WorktopTop() {
  return (
    <AbsoluteFill style={{ background: "#c79461", overflow: "hidden" }}>
      <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <linearGradient id="worktop-shade" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#d8a873" />
            <stop offset="1" stopColor="#a87445" />
          </linearGradient>
        </defs>
        <rect width={1080} height={1920} fill="url(#worktop-shade)" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i}>
            <line x1={i * 216} x2={i * 216} y1={0} y2={1920} stroke="#8a5a34" strokeWidth={4} opacity={0.4} />
            {[0, 1, 2, 3].map((k) => (
              <path
                key={k}
                d={`M${i * 216 + 30 + k * 46},0 C${i * 216 + 50 + k * 46},500 ${i * 216 + 10 + k * 46},1100 ${i * 216 + 40 + k * 46},1920`}
                stroke="#9b6a3e"
                strokeWidth={2.5}
                fill="none"
                opacity={0.28}
              />
            ))}
          </g>
        ))}
      </svg>
      <AbsoluteFill style={{ background: "radial-gradient(circle at 18% 8%, rgba(255,214,150,0.5), rgba(255,214,150,0) 55%)" }} />
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 55%, rgba(60,32,12,0.3) 100%)" }} />
    </AbsoluteFill>
  );
}

/** Кусок сырого куриного филе сверху. */
function ChickenPiece({ x, y, r, s }: { x: number; y: number; r: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}>
      <path d="M-70,-8 C-74,-44 -30,-58 10,-54 C52,-50 78,-30 72,4 C66,38 20,50 -20,44 C-56,40 -68,22 -70,-8Z" fill="#e9a08f" />
      <path d="M-62,-10 C-64,-40 -26,-50 10,-46 C46,-42 68,-26 62,2 C56,30 18,40 -18,36 C-50,32 -60,16 -62,-10Z" fill="#f6c3b3" />
      <path d="M-40,-22 C-10,-34 26,-30 46,-14" stroke="#fde3d8" strokeWidth={9} fill="none" strokeLinecap="round" opacity={0.85} />
      <path d="M-34,10 C-6,2 22,6 44,16" stroke="#eaa695" strokeWidth={5} fill="none" strokeLinecap="round" opacity={0.7} />
      <ellipse cx={-22} cy={-30} rx={16} ry={6} fill="#fff" opacity={0.55} />
    </g>
  );
}

function CucumberSlice({ x, y, r = 50 }: { x: number; y: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={r} fill="#2f7a31" />
      <circle r={r * 0.86} fill="#cfe9a6" />
      <circle r={r * 0.46} fill="#e6f5c9" />
      {[0, 1, 2, 3, 4, 5].map((k) => {
        const a = (k / 6) * Math.PI * 2;
        return <ellipse key={k} cx={Math.cos(a) * r * 0.3} cy={Math.sin(a) * r * 0.3} rx={4} ry={7} transform={`rotate(${(a * 180) / Math.PI + 90} ${Math.cos(a) * r * 0.3} ${Math.sin(a) * r * 0.3})`} fill="#b3d68a" />;
      })}
      <ellipse cx={-r * 0.35} cy={-r * 0.4} rx={r * 0.3} ry={r * 0.12} fill="#fff" opacity={0.45} />
    </g>
  );
}

function TomatoSlice({ x, y, r = 58 }: { x: number; y: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={r} fill="#d9362c" />
      <circle r={r * 0.88} fill="#ef5a49" />
      {[0, 1, 2, 3].map((k) => {
        const a = (k / 4) * Math.PI * 2 + 0.4;
        const cx = Math.cos(a) * r * 0.5;
        const cy = Math.sin(a) * r * 0.5;
        return (
          <g key={k}>
            <ellipse cx={cx} cy={cy} rx={r * 0.26} ry={r * 0.18} transform={`rotate(${(a * 180) / Math.PI + 90} ${cx} ${cy})`} fill="#f9a08b" />
            <circle cx={cx} cy={cy} r={3.5} fill="#f6d97a" />
          </g>
        );
      })}
      <circle r={r * 0.18} fill="#f48a74" />
      <ellipse cx={-r * 0.35} cy={-r * 0.45} rx={r * 0.28} ry={r * 0.1} fill="#fff" opacity={0.4} />
    </g>
  );
}

function Knife({ x, y, r, residue }: { x: number; y: number; r: number; residue: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r})`}>
      <path d="M0,-18 L300,-24 C350,-22 380,-4 392,10 L0,14Z" fill="#d6dde5" />
      <path d="M0,4 L392,10 L0,14Z" fill="#aab4c0" />
      <path d="M30,-12 L280,-16" stroke="#fff" strokeWidth={5} opacity={0.7} strokeLinecap="round" />
      <g opacity={residue}>
        <ellipse cx={210} cy={-2} rx={34} ry={9} fill={RAW_PINK} opacity={0.7} />
        <ellipse cx={300} cy={0} rx={20} ry={6} fill={RAW_PINK} opacity={0.6} />
      </g>
      <rect x={-200} y={-22} width={206} height={40} rx={16} fill="#1e2230" />
      {[-160, -96, -32].map((cx) => (
        <circle key={cx} cx={cx} cy={-2} r={6} fill="#c3ccd6" />
      ))}
    </g>
  );
}

/** Появление сверху «на доску»: из крупного масштаба с тенью, с отскоком. */
function popIn(f: number): { s: number; o: number; shadow: number } {
  if (f < 0) return { s: 1.5, o: 0, shadow: 0 };
  if (f < 6) {
    const p = f / 6;
    return { s: 1.5 - 0.5 * p * p, o: Math.min(1, p * 2), shadow: p };
  }
  const g = f - 6;
  return { s: 1 - Math.exp(-g / 3) * Math.cos(g * 1.2) * 0.08, o: 1, shadow: 1 };
}

export function BoardWrongScene({
  beatStart,
  length,
  chickenAt,
  saladAt,
  spreadAt,
}: {
  beatStart: number;
  length: number;
  chickenAt?: number;
  saladAt?: number;
  spreadAt?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const at = (t?: number) => (t === undefined ? -1000 : Math.round((t - beatStart) * fps));
  const chickenF = at(chickenAt);
  const saladF = at(saladAt);
  const spreadF = spreadAt === undefined ? undefined : at(spreadAt);
  // Доска сверху: x 130…950, y 230…1330 (подписи ниже, на столешнице).
  const BX = 130;
  const BY = 230;
  const BW = 820;
  const BH = 1100;
  const chicken = [
    { x: 320, y: 540, r: -14, s: 1.45 },
    { x: 300, y: 720, r: 16, s: 1.35 },
    { x: 330, y: 900, r: -6, s: 1.4 },
  ];
  const salad: { kind: "c" | "t"; x: number; y: number }[] = [
    { kind: "c", x: 660, y: 560 },
    { kind: "c", x: 790, y: 520 },
    { kind: "c", x: 740, y: 650 },
    { kind: "t", x: 640, y: 770 },
    { kind: "c", x: 830, y: 760 },
    { kind: "t", x: 760, y: 900 },
    { kind: "c", x: 640, y: 930 },
  ];
  const puddle = interpolate(frame, [chickenF + 4, chickenF + 22], [0, 1], { ...clamp, easing: Easing.out(Easing.quad) });
  // Сок течёт к салату: дорожка растёт за ~0.6 с, на огурце расплывается пятно.
  const spread = spreadF === undefined ? 0 : interpolate(frame, [spreadF, spreadF + Math.round(0.6 * fps)], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const stain = spreadF === undefined ? 0 : interpolate(frame, [spreadF + Math.round(0.5 * fps), spreadF + Math.round(0.9 * fps)], [0, 1], clamp);
  const TRAIL = "M440,740 C500,730 540,700 580,720 C610,736 630,760 640,770";
  const TRAIL_LEN = 230;
  // Камера: медленный наезд на место, где сок касается салата.
  const push = interpolate(frame, [0, Math.max(1, length)], [1, 1.16], { ...clamp, easing: Easing.inOut(Easing.sin) });
  return (
    <AbsoluteFill>
      <WorktopTop />
      <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: "560px 760px" }}>
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <g transform={`translate(${BX} ${BY})`}>
            <FlatBoard w={BW} h={BH} color="green" hole="top" shadow={1.4} />
          </g>
          {/* лужица сока под курицей */}
          <g opacity={puddle * 0.8}>
            <path d="M190,560 C200,500 300,470 400,500 C470,520 470,600 450,660 C440,700 460,730 450,770 C440,820 470,900 440,960 C410,1010 300,1020 230,990 C180,960 200,900 210,840 C220,780 180,720 190,660Z" fill={RAW_PINK} />
            <ellipse cx={420} cy={640} rx={26} ry={9} fill="#fff" opacity={0.45} />
            <ellipse cx={230} cy={960} rx={30} ry={8} fill="#fff" opacity={0.4} />
          </g>
          {/* дорожка сока к салату */}
          {spread > 0 ? (
            <>
              <path d={TRAIL} stroke={RAW_PINK} strokeWidth={30} strokeLinecap="round" fill="none" opacity={0.8} strokeDasharray={TRAIL_LEN} strokeDashoffset={TRAIL_LEN * (1 - spread)} />
              <circle cx={520} cy={704} r={7 * spread} fill={RAW_PINK} opacity={0.8} />
              <circle cx={600} cy={700} r={6 * spread} fill={RAW_PINK} opacity={0.7} />
            </>
          ) : null}
          <Knife x={250} y={1160} r={-14} residue={puddle} />
          {chicken.map((c, i) => {
            const p = popIn(frame - chickenF - i * 2);
            if (p.o <= 0) return null;
            return (
              <g key={i} opacity={p.o}>
                <ellipse cx={c.x + 10} cy={c.y + 22} rx={72 * c.s} ry={44 * c.s} fill="#123b1e" opacity={0.25 * p.shadow} />
                <g transform={`translate(${c.x} ${c.y}) scale(${p.s}) translate(${-c.x} ${-c.y})`}>
                  <ChickenPiece x={c.x} y={c.y} r={c.r} s={c.s} />
                </g>
              </g>
            );
          })}
          {salad.map((s, i) => {
            const p = popIn(frame - saladF - i);
            if (p.o <= 0) return null;
            return (
              <g key={i} opacity={p.o}>
                <ellipse cx={s.x + 8} cy={s.y + 14} rx={s.kind === "t" ? 58 : 50} ry={s.kind === "t" ? 50 : 42} fill="#123b1e" opacity={0.25 * p.shadow} />
                <g transform={`translate(${s.x} ${s.y}) scale(${p.s}) translate(${-s.x} ${-s.y})`}>
                  {s.kind === "c" ? <CucumberSlice x={s.x} y={s.y} /> : <TomatoSlice x={s.x} y={s.y} />}
                </g>
              </g>
            );
          })}
          {/* сок затекает под салат: розовое пятно по краю ломтиков */}
          {stain > 0 ? (
            <g opacity={stain * 0.75}>
              <path d="M600,760 C620,730 660,740 668,770 C676,800 640,820 612,806 C594,796 590,776 600,760Z" fill={RAW_PINK} />
              <ellipse cx={690} cy={700} rx={22 * stain} ry={10 * stain} fill={RAW_PINK} />
            </g>
          ) : null}
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/* ---------------------------------------------------------------------
 * 3. Схема: шесть досок 2×3, доска въезжает на цвет, продукт падает на слово продукта
 * ------------------------------------------------------------------- */

const GRID = { w: 440, h: 290, cols: [58, 582], rows: [210, 600, 990] };

export function BoardsScene({ items, beatStart, length }: { items: BoardItem[]; beatStart: number; length: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const at = (t: number) => (t < beatStart ? -1000 : Math.round((t - beatStart) * fps));
  // 0.84: сетка досок целиком внутри безопасной зоны Shorts (бока срезаются) и ниже логотипа.
  const push = interpolate(frame, [0, Math.max(1, length)], [0.84, 0.87], clamp);
  return (
    <AbsoluteFill>
      <KitchenBg floorY={1380} />
      <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: "540px 760px" }}>
        <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {items.map((item, i) => {
            const col = i % 2;
            const row = Math.floor(i / 2) % 3;
            const x = GRID.cols[col];
            const y = GRID.rows[row];
            const bf = frame - at(item.boardAt);
            if (bf < 0) return null;
            // Въезд сбоку с перелётом (левая колонка — слева, правая — справа) и «поп» на месте.
            const t = spring({ frame: bf, fps, config: { damping: 12, stiffness: 190, mass: 0.7 } });
            const dx = (1 - t) * (col === 0 ? -720 : 720);
            const rot = (1 - t) * (col === 0 ? -10 : 10);
            const pop = 1 + interpolate(bf, [5, 9, 14], [0, 0.05, 0], clamp);
            const cx = x + GRID.w / 2;
            const cy = y + GRID.h / 2;
            const pf = frame - at(item.productAt);
            return (
              <g key={i} transform={`translate(${dx} 0) rotate(${rot} ${cx} ${cy}) translate(${cx} ${cy}) scale(${pop}) translate(${-cx} ${-cy})`}>
                <g transform={`translate(${x} ${y})`}>
                  <FlatBoard w={GRID.w} h={GRID.h} color={item.color} />
                  <g transform={`translate(${GRID.w / 2 - 22} ${GRID.h * 0.76})`}>
                    <BoardProductDrop product={item.product} f={pf} scale={item.product === "vegetables" ? 1.15 : 1.35} />
                  </g>
                </g>
              </g>
            );
          })}
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/* ---------------------------------------------------------------------
 * 4. Правило: «Сырое» и «Готовое» — на разных досках
 * ------------------------------------------------------------------- */

function Label({ text, color, t, rotate }: { text: string; color: string; t: number; rotate: number }) {
  return (
    <div
      style={{
        padding: "12px 40px 16px",
        borderRadius: 24,
        background: color,
        color: "#fff",
        fontFamily: FONT,
        fontSize: 70,
        fontWeight: 800,
        boxShadow: `0 12px 0 ${NAVY}`,
        transform: `rotate(${rotate}deg) scale(${t})`,
        opacity: t > 0.01 ? 1 : 0,
      }}
    >
      {text}
    </div>
  );
}

export function BoardsRuleScene({ beatStart, rawAt, readyAt, dividerAt }: { beatStart: number; rawAt?: number; readyAt?: number; dividerAt?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const at = (t: number | undefined, fallback: number) => (t === undefined ? fallback : Math.round((t - beatStart) * fps));
  const rise = { damping: 16, stiffness: 220, mass: 0.7 };
  const pop = { damping: 9, stiffness: 200, mass: 0.6 };
  const W = 400; // две доски + зазор ≈ 880 px: не заходят в срезаемые края
  const H = 640;
  const Y = 560;
  const divF = at(dividerAt, 30);
  // На «разных» доски чуть расходятся, между ними прочерчивается пунктир.
  const apart = interpolate(frame, [divF, divF + 8], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
  const line = interpolate(frame, [divF, divF + 10], [0, 1], { ...clamp, easing: Easing.out(Easing.quad) });
  const gap = 40 + apart * 40;
  const left = (1080 - 2 * W - gap) / 2;
  const boards = [
    {
      id: "raw",
      color: "red" as BoardColor,
      x: left,
      label: "Сырое",
      labelColor: "#e0463a",
      labelT: spring({ frame: frame - at(rawAt, 10), fps, config: pop }),
      t: spring({ frame: frame + 4, fps, config: rise }),
      products: [
        { p: "chicken" as Product, y: 300, s: 1.45 },
        { p: "steak" as Product, y: 560, s: 1.45 },
      ],
    },
    {
      id: "ready",
      color: "white" as BoardColor,
      x: left + W + gap,
      label: "Готовое",
      labelColor: GREEN,
      labelT: spring({ frame: frame - at(readyAt, 16), fps, config: pop }),
      t: spring({ frame: frame + 1, fps, config: rise }),
      products: [
        { p: "bread" as Product, y: 300, s: 1.45 },
        { p: "cookedMeat" as Product, y: 560, s: 1.45 },
      ],
    },
  ];
  const midX = left + W + gap / 2;
  return (
    <AbsoluteFill>
      <KitchenBg floorY={1380} />
      <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
        {boards.map((b) => (
          <g key={b.id} transform={`translate(${b.x} ${Y + (1 - b.t) * 1300})`}>
            <FlatBoard w={W} h={H} color={b.color} hole="top" />
            {b.products.map((pr) => (
              <g key={pr.p} transform={`translate(${W / 2} ${pr.y}) scale(${pr.s})`}>
                <ellipse cx={0} cy={2} rx={90} ry={10} fill="#1c1208" opacity={0.2} />
                <ProductArt product={pr.p} bare />
              </g>
            ))}
          </g>
        ))}
        {line > 0 ? (
          <line x1={midX} y1={Y - 150} x2={midX} y2={Y - 150 + (H + 220) * line} stroke={NAVY} strokeWidth={8} strokeDasharray="26 18" strokeLinecap="round" opacity={0.75} />
        ) : null}
      </svg>
      {boards.map((b, i) => (
        <div key={`${b.id}-label`} style={{ position: "absolute", top: Y - 170, left: b.x, width: W, display: "flex", justifyContent: "center" }}>
          <Label text={b.label} color={b.labelColor} t={b.labelT} rotate={i ? 3 : -3} />
        </div>
      ))}
    </AbsoluteFill>
  );
}
