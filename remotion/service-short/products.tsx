import type { ReactElement } from "react";

/**
 * Нарисованные продукты для инфографики холодильника. Каждый рисуется в
 * собственных координатах: центр низа (то, чем продукт стоит на полке) —
 * точка (0, 0), рисунок уходит вверх (y < 0), ширина ≈ 200, высота ≤ 190.
 * Сырое — розовое на подложке под плёнкой, готовое — в посуде или упаковке.
 */
export type Product =
  | "chicken"
  | "steak"
  | "fish"
  /** Сырое мясо (стейк и куриное бедро) в закрытом прозрачном контейнере с крышкой. */
  | "meatBox"
  | "sausage"
  | "milk"
  | "eggs"
  | "cheese"
  | "yogurt"
  | "soup"
  | "salad"
  | "cake"
  | "carrot"
  | "tomato"
  | "cucumber"
  | "pepper"
  | "apple"
  /** Хлеб: буханка и два ломтя. */
  | "bread"
  /** Готовое мясо: запечённый кусок с корочкой и серо-коричневые ломти (не розовое). */
  | "cookedMeat";

export const RAW_PRODUCTS: readonly Product[] = ["chicken", "steak", "fish", "meatBox"];
export const VEGETABLES: readonly Product[] = ["carrot", "tomato", "cucumber", "pepper", "apple"];

/** Высота рисунка — для падения и тени. */
export const PRODUCT_HEIGHT: Record<Product, number> = {
  chicken: 120,
  steak: 100,
  fish: 104,
  meatBox: 122,
  sausage: 70,
  milk: 192,
  eggs: 112,
  cheese: 90,
  yogurt: 100,
  soup: 150,
  salad: 122,
  cake: 140,
  carrot: 175,
  tomato: 100,
  cucumber: 150,
  pepper: 128,
  apple: 116,
  bread: 124,
  cookedMeat: 104,
};

/** Подложка для сырого: пенопластовый лоток. */
function Tray({ w = 210 }: { w?: number }) {
  return (
    <g>
      <path d={`M${-w / 2 + 10},0 L${w / 2 - 10},0 L${w / 2},-24 L${-w / 2},-24 Z`} fill="#d7e4ee" />
      <rect x={-w / 2 - 2} y={-30} width={w + 4} height={9} rx={4.5} fill="#eef5fa" />
    </g>
  );
}

/** Блик плёнки поверх сырого. */
function Film({ w = 210, h = 120 }: { w?: number; h?: number }) {
  return (
    <g opacity={0.42}>
      <path d={`M${-w / 2 + 34},${-h} L${-w / 2 + 62},${-h} L${-w / 2 + 22},-30 L${-w / 2 - 6},-30 Z`} fill="#fff" />
      <path d={`M${-w / 2 + 78},${-h + 8} L${-w / 2 + 90},${-h + 8} L${-w / 2 + 56},-30 L${-w / 2 + 44},-30 Z`} fill="#fff" />
    </g>
  );
}

/** `bare` — без лотка и плёнки (сырое лежит прямо на разделочной доске). */
type ArtProps = { bare?: boolean };

function Chicken({ bare }: ArtProps) {
  return (
    <g transform={bare ? "translate(0 18)" : undefined}>
      {bare ? null : <Tray />}
      {/* ножки вверх */}
      <ellipse cx={-60} cy={-84} rx={38} ry={22} transform="rotate(-38 -60 -84)" fill="#eeac97" />
      <ellipse cx={60} cy={-84} rx={38} ry={22} transform="rotate(38 60 -84)" fill="#eeac97" />
      <circle cx={-84} cy={-112} r={12} fill="#fbe6da" />
      <circle cx={84} cy={-112} r={12} fill="#fbe6da" />
      {/* крылья */}
      <ellipse cx={-80} cy={-50} rx={22} ry={14} fill="#eeac97" />
      <ellipse cx={80} cy={-50} rx={22} ry={14} fill="#eeac97" />
      {/* тушка */}
      <ellipse cx={0} cy={-64} rx={80} ry={46} fill="#f7c9b6" />
      <ellipse cx={10} cy={-46} rx={70} ry={24} fill="#eaa48e" opacity={0.65} />
      <path d="M-34,-98 Q0,-114 34,-98" stroke="#e59d87" strokeWidth={5} fill="none" strokeLinecap="round" />
      <ellipse cx={-28} cy={-86} rx={30} ry={10} fill="#fff" opacity={0.5} />
      {[
        [-40, -60],
        [-18, -72],
        [22, -64],
        [44, -78],
        [6, -54],
        [-52, -76],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={2.6} fill="#df9580" />
      ))}
      {bare ? null : <Film />}
    </g>
  );
}

function Steak({ bare }: ArtProps) {
  const meat = "M-88,-46 C-92,-80 -40,-98 10,-94 C62,-92 94,-74 88,-50 C84,-32 40,-28 0,-30 C-40,-30 -84,-28 -88,-46Z";
  return (
    <g transform={bare ? "translate(0 18)" : undefined}>
      {bare ? null : <Tray />}
      <path d={meat} transform="translate(0 12)" fill="#9c2431" />
      <path d={meat} fill="#d63d4b" />
      <path d="M-84,-52 C-90,-80 -40,-96 10,-92 C40,-91 66,-84 80,-72" stroke="#f8e3d6" strokeWidth={10} fill="none" strokeLinecap="round" />
      <path d="M-50,-60 C-30,-70 -10,-56 14,-66 C30,-72 44,-62 60,-66" stroke="#f3b3b5" strokeWidth={4} fill="none" strokeLinecap="round" opacity={0.85} />
      <path d="M-40,-44 C-20,-50 0,-40 22,-48" stroke="#f3b3b5" strokeWidth={3} fill="none" strokeLinecap="round" opacity={0.7} />
      <path d="M10,-80 C26,-82 40,-76 52,-80" stroke="#f3b3b5" strokeWidth={3} fill="none" strokeLinecap="round" opacity={0.7} />
      <ellipse cx={-30} cy={-78} rx={26} ry={7} fill="#fff" opacity={0.35} />
      {bare ? null : <Film h={104} />}
    </g>
  );
}

function Fish({ bare }: ArtProps) {
  return (
    <g transform={bare ? "translate(0 24)" : undefined}>
      {bare ? null : <Tray w={224} />}
      <path d="M62,-62 L108,-94 L98,-62 L108,-30 Z" fill="#7f9db3" />
      <path d="M-20,-92 Q10,-112 34,-90 Z" fill="#7f9db3" />
      <path d="M-100,-60 C-74,-102 28,-106 68,-62 C28,-22 -74,-20 -100,-60Z" fill="#a9c0d1" />
      <path d="M-96,-56 C-64,-38 20,-32 64,-60 C28,-26 -70,-24 -96,-56Z" fill="#eef3f7" />
      <path d="M-86,-74 C-50,-98 20,-98 56,-72 C20,-88 -50,-88 -86,-74Z" fill="#6f8ea6" />
      <ellipse cx={-54} cy={-56} rx={20} ry={13} fill="#f4b7b0" opacity={0.6} />
      <path d="M-58,-84 Q-46,-62 -58,-40" stroke="#e07d7b" strokeWidth={5} fill="none" strokeLinecap="round" />
      <circle cx={-76} cy={-66} r={9} fill="#fff" />
      <circle cx={-76} cy={-66} r={5} fill="#1d2433" />
      <path d="M-20,-40 L0,-26 L10,-42 Z" fill="#8eabc0" />
      <path d="M-10,-70 C10,-74 30,-70 46,-64" stroke="#d6e2ec" strokeWidth={3} fill="none" opacity={0.8} />
      {bare ? null : <Film w={224} h={104} />}
    </g>
  );
}

/** Закрытая тара: прозрачный контейнер, внутри розовый стейк и куриное бедро, сверху крышка на защёлках. */
function MeatBox() {
  const wall = "M-90,0 L90,0 Q96,0 97,-8 L102,-96 L-102,-96 L-97,-8 Q-96,0 -90,0Z";
  const steak = "M-88,-46 C-92,-80 -40,-98 10,-94 C62,-92 94,-74 88,-50 C84,-32 40,-28 0,-30 C-40,-30 -84,-28 -88,-46Z";
  return (
    <g>
      {/* задняя стенка */}
      <path d={wall} fill="#d6ecf6" opacity={0.75} />
      {/* сок на дне */}
      <path d="M-92,-4 L92,-4 L93,-16 L-93,-16Z" fill="#d9545f" opacity={0.45} />
      {/* стейк */}
      <g transform="translate(-34 -8) scale(0.62)">
        <path d={steak} transform="translate(0 12)" fill="#9c2431" />
        <path d={steak} fill="#d63d4b" />
        <path d="M-84,-52 C-90,-80 -40,-96 10,-92 C40,-91 66,-84 80,-72" stroke="#f8e3d6" strokeWidth={10} fill="none" strokeLinecap="round" />
        <path d="M-50,-60 C-30,-70 -10,-56 14,-66 C30,-72 44,-62 60,-66" stroke="#f3b3b5" strokeWidth={5} fill="none" strokeLinecap="round" />
      </g>
      {/* куриное бедро */}
      <path d="M8,-30 C4,-62 30,-84 58,-78 C86,-72 92,-44 78,-26 C64,-12 16,-12 8,-30Z" fill="#f2b7a2" />
      <path d="M16,-30 C14,-52 34,-70 58,-66 C78,-62 82,-42 72,-30Z" fill="#f7c9b6" />
      <ellipse cx={44} cy={-60} rx={16} ry={6} fill="#fff" opacity={0.45} />
      {[
        [30, -44],
        [52, -38],
        [64, -54],
        [40, -56],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={2.6} fill="#df9580" />
      ))}
      {/* передняя стенка — прозрачная */}
      <path d={wall} fill="#eaf7fd" opacity={0.3} stroke="#8fbdd3" strokeWidth={5} />
      <path d="M-84,-84 L-62,-84 L-76,-12 L-90,-12Z" fill="#fff" opacity={0.55} />
      <path d="M-50,-84 L-42,-84 L-54,-12 L-62,-12Z" fill="#fff" opacity={0.4} />
      {/* крышка на защёлках */}
      <rect x={-110} y={-118} width={220} height={28} rx={12} fill="#4d8be8" />
      <rect x={-100} y={-124} width={200} height={12} rx={6} fill="#7aa8f0" />
      <rect x={-92} y={-112} width={120} height={6} rx={3} fill="#fff" opacity={0.45} />
      <rect x={-116} y={-104} width={14} height={34} rx={5} fill="#3b74c9" />
      <rect x={102} y={-104} width={14} height={34} rx={5} fill="#3b74c9" />
    </g>
  );
}

function Sausage() {
  const specks = [
    [-60, -48],
    [-40, -30],
    [-16, -46],
    [36, -30],
    [52, -50],
    [64, -34],
    [-70, -30],
  ];
  return (
    <g>
      <ellipse cx={34} cy={-7} rx={26} ry={8} fill="#c96f66" />
      <ellipse cx={34} cy={-10} rx={26} ry={8} fill="#eaa29a" />
      {[
        [26, -11],
        [40, -8],
        [34, -13],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={2.4} fill="#fff3ee" />
      ))}
      <rect x={-92} y={-66} width={178} height={52} rx={26} fill="#a8402f" />
      <rect x={-92} y={-38} width={178} height={24} rx={12} fill="#86321f" opacity={0.6} />
      {specks.map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={3.2} fill="#f3d6c8" opacity={0.6} />
      ))}
      <rect x={-12} y={-68} width={46} height={56} fill="#fff4dc" />
      <rect x={-12} y={-50} width={46} height={10} fill="#e0463a" />
      <ellipse cx={-90} cy={-40} rx={14} ry={26} fill="#e9a199" />
      {[
        [-92, -48],
        [-88, -34],
        [-93, -30],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={2.4} fill="#fff3ee" />
      ))}
      <path d="M86,-42 L100,-48 M86,-38 L102,-36" stroke="#d8c39a" strokeWidth={4} strokeLinecap="round" />
      <rect x={-70} y={-60} width={120} height={8} rx={4} fill="#fff" opacity={0.28} />
    </g>
  );
}

function Milk() {
  return (
    <g>
      <polygon points="30,-152 58,-162 58,-12 30,0" fill="#dfe7ef" />
      <rect x={-42} y={-152} width={72} height={152} fill="#ffffff" />
      <polygon points="-42,-152 30,-152 18,-180 -30,-180" fill="#e9eef4" />
      <polygon points="30,-152 58,-162 18,-180" fill="#cfd9e3" />
      <rect x={-32} y={-192} width={50} height={13} rx={2} fill="#f6f8fb" />
      <path d="M-42,-74 Q-22,-90 -6,-76 T30,-78 L30,0 L-42,0 Z" fill="#4d8be8" />
      <polygon points="30,-78 58,-88 58,-12 30,0" fill="#3b74c9" />
      <text x={-6} y={-104} textAnchor="middle" fontFamily="Manrope, sans-serif" fontWeight={800} fontSize={15} fill="#2f5fb0">
        МОЛОКО
      </text>
      <path d="M-6,-48 C-14,-36 -14,-28 -6,-24 C2,-28 2,-36 -6,-48Z" fill="#fff" />
      <rect x={-36} y={-146} width={8} height={60} rx={4} fill="#fff" opacity={0.7} />
    </g>
  );
}

function Eggs() {
  const xs = [-66, -22, 22, 66];
  return (
    <g>
      <polygon points="-92,-58 92,-58 82,-112 -82,-112" fill="#c9b18a" />
      <polygon points="-82,-108 82,-108 78,-100 -78,-100" fill="#b89f78" />
      {xs.map((x) => (
        <g key={x}>
          <ellipse cx={x} cy={-66} rx={20} ry={26} fill="#f4dcc0" />
          <ellipse cx={x - 7} cy={-76} rx={5} ry={8} fill="#fff" opacity={0.7} />
        </g>
      ))}
      <rect x={-94} y={-54} width={188} height={54} rx={8} fill="#d8c29c" />
      {xs.map((x) => (
        <path key={x} d={`M${x - 22},-52 Q${x},-34 ${x + 22},-52`} fill="#e3d0ad" />
      ))}
      <rect x={-94} y={-14} width={188} height={14} rx={6} fill="#c4ad85" />
    </g>
  );
}

function Cheese() {
  return (
    <g>
      <polygon points="-90,-30 80,-72 98,-86 -70,-44" fill="#ffe27a" />
      <polygon points="80,0 98,-12 98,-86 80,-72" fill="#e9b22a" />
      <polygon points="-90,0 80,0 80,-72 -90,-30" fill="#ffd23f" />
      {[
        [-46, -16, 9],
        [-6, -30, 12],
        [40, -22, 8],
        [56, -52, 7],
        [14, -10, 6],
      ].map(([x, y, r]) => (
        <ellipse key={`${x}${y}`} cx={x} cy={y} rx={r} ry={r * 0.85} fill="#e8a91d" />
      ))}
      <polygon points="-90,0 80,0 80,-6 -90,-6" fill="#e9b22a" opacity={0.6} />
    </g>
  );
}

function YogurtCup({ x, band }: { x: number; band: string }) {
  return (
    <g>
      <path d={`M${x - 32},-94 L${x + 32},-94 L${x + 25},0 L${x - 25},0 Z`} fill="#ffffff" />
      <path d={`M${x - 30},-66 L${x + 30},-66 L${x + 28},-34 L${x - 28},-34 Z`} fill={band} />
      <circle cx={x} cy={-50} r={9} fill="#fff" opacity={0.9} />
      <circle cx={x} cy={-50} r={5} fill={band} />
      <ellipse cx={x} cy={-94} rx={34} ry={8} fill="#c9d2dc" />
      <ellipse cx={x - 8} cy={-96} rx={14} ry={3} fill="#fff" opacity={0.8} />
      <rect x={x - 26} y={-86} width={6} height={74} rx={3} fill="#eef2f6" />
    </g>
  );
}

function Yogurt() {
  return (
    <g>
      <YogurtCup x={-40} band="#f48fb1" />
      <YogurtCup x={40} band="#8e7cf0" />
    </g>
  );
}

function Soup() {
  return (
    <g>
      <rect x={-96} y={-92} width={24} height={16} rx={8} fill="#b8442a" />
      <rect x={72} y={-92} width={24} height={16} rx={8} fill="#b8442a" />
      <path d="M-76,-104 L76,-104 L76,-16 Q76,0 60,0 L-60,0 Q-76,0 -76,-16Z" fill="#e8603f" />
      <path d="M40,-104 L76,-104 L76,-16 Q76,0 60,0 L40,0Z" fill="#c94b2e" opacity={0.6} />
      <rect x={-82} y={-110} width={164} height={11} rx={5.5} fill="#cf4f31" />
      <path d="M-74,-110 Q0,-150 74,-110 Z" fill="#ef7553" />
      <rect x={-14} y={-150} width={28} height={13} rx={6.5} fill="#3a2a2a" />
      <rect x={-62} y={-92} width={10} height={70} rx={5} fill="#fff" opacity={0.3} />
      <g transform="rotate(-4 0 -52)">
        <rect x={-40} y={-72} width={80} height={36} rx={4} fill="#fffbe8" />
        <text x={0} y={-48} textAnchor="middle" fontFamily="Manrope, sans-serif" fontWeight={800} fontSize={15} fill="#3b3b3b">
          суп · 14.12
        </text>
      </g>
    </g>
  );
}

function Salad() {
  return (
    <g>
      {[
        [-52, -80, 28, "#6dbb4f"],
        [-16, -96, 30, "#6dbb4f"],
        [26, -92, 28, "#6dbb4f"],
        [60, -76, 24, "#6dbb4f"],
        [-30, -70, 24, "#4e9a39"],
        [40, -70, 22, "#4e9a39"],
        [6, -106, 18, "#9ad372"],
      ].map(([x, y, r, c]) => (
        <circle key={`${x}${y}`} cx={x as number} cy={y as number} r={r as number} fill={c as string} />
      ))}
      <circle cx={-30} cy={-92} r={15} fill="#e84a3a" />
      <circle cx={-30} cy={-92} r={9} fill="#f7a08f" />
      <circle cx={36} cy={-98} r={14} fill="#e84a3a" />
      <circle cx={36} cy={-98} r={8} fill="#f7a08f" />
      <circle cx={6} cy={-78} r={14} fill="#3f8f3a" />
      <circle cx={6} cy={-78} r={10} fill="#d4ecae" />
      <path d="M-92,-66 L92,-66 Q86,0 0,0 Q-86,0 -92,-66Z" fill="#ffffff" />
      <path d="M-84,-40 Q0,-30 84,-40" stroke="#5566f6" strokeWidth={6} fill="none" opacity={0.55} />
      <rect x={-96} y={-72} width={192} height={12} rx={6} fill="#e7eef3" />
      <path d="M-70,-54 Q-64,-20 -40,-10" stroke="#fff" strokeWidth={6} fill="none" opacity={0.8} strokeLinecap="round" />
    </g>
  );
}

function Cake() {
  return (
    <g>
      <ellipse cx={0} cy={-6} rx={98} ry={12} fill="#e3eaf0" />
      <rect x={-76} y={-108} width={152} height={100} rx={10} fill="#f2c98e" />
      <rect x={-76} y={-78} width={152} height={11} fill="#fff6ea" />
      <rect x={-76} y={-48} width={152} height={11} fill="#f7a1b5" />
      <rect x={-80} y={-120} width={160} height={20} rx={10} fill="#fff6ea" />
      {[-60, -30, 0, 30, 60].map((x) => (
        <circle key={x} cx={x} cy={-100} r={8} fill="#fff6ea" />
      ))}
      {[
        [-28, -128],
        [20, -130],
      ].map(([x, y]) => (
        <g key={x}>
          <path d={`M${x - 14},${y} Q${x},${y - 8} ${x + 14},${y} Q${x + 10},${y + 18} ${x},${y + 20} Q${x - 10},${y + 18} ${x - 14},${y}Z`} fill="#e8394f" />
          <path d={`M${x - 8},${y - 2} L${x},${y - 10} L${x + 8},${y - 2}`} stroke="#4fa13a" strokeWidth={4} fill="none" strokeLinecap="round" />
        </g>
      ))}
      <rect x={-66} y={-100} width={10} height={84} rx={5} fill="#fff" opacity={0.25} />
    </g>
  );
}

function Carrot() {
  return (
    <g transform="rotate(-10)">
      <ellipse cx={-12} cy={-150} rx={8} ry={28} transform="rotate(-22 -12 -150)" fill="#4fa13a" />
      <ellipse cx={4} cy={-158} rx={8} ry={30} fill="#5fb446" />
      <ellipse cx={18} cy={-148} rx={8} ry={26} transform="rotate(24 18 -148)" fill="#4fa13a" />
      <path d="M-24,-130 Q0,-138 24,-130 Q14,-40 0,0 Q-14,-40 -24,-130Z" fill="#f58a2c" />
      <path d="M8,-128 Q4,-60 0,-6 L0,0 Q14,-40 24,-130Z" fill="#dd7118" opacity={0.55} />
      {[-104, -78, -52].map((y) => (
        <path key={y} d={`M-14,${y} L-4,${y + 4}`} stroke="#d86e18" strokeWidth={3} strokeLinecap="round" />
      ))}
    </g>
  );
}

function Tomato() {
  return (
    <g>
      <circle cx={0} cy={-48} r={48} fill="#e8453a" />
      <path d="M20,-90 A48,48 0 0 1 0,0 A48,48 0 0 0 20,-90Z" fill="#c9332b" opacity={0.5} />
      <ellipse cx={-18} cy={-70} rx={13} ry={8} fill="#fff" opacity={0.5} />
      <polygon points="0,-104 8,-92 24,-96 12,-86 18,-74 0,-82 -18,-74 -12,-86 -24,-96 -8,-92" fill="#3f8f3a" />
    </g>
  );
}

function Cucumber() {
  return (
    <g transform="rotate(-24)">
      <rect x={-19} y={-150} width={38} height={150} rx={19} fill="#3f8f3a" />
      <rect x={-12} y={-142} width={9} height={132} rx={4.5} fill="#6dbb4f" opacity={0.7} />
      {[-120, -92, -64, -36].map((y) => (
        <g key={y}>
          <circle cx={8} cy={y} r={2.6} fill="#2c6b28" />
          <circle cx={-2} cy={y + 14} r={2.6} fill="#2c6b28" />
        </g>
      ))}
      <ellipse cx={0} cy={-146} rx={10} ry={5} fill="#a9d78a" />
    </g>
  );
}

function Pepper() {
  return (
    <g>
      <path d="M0,-102 Q2,-118 12,-126" stroke="#3f8f3a" strokeWidth={10} fill="none" strokeLinecap="round" />
      <path d="M-46,-22 C-58,-72 -48,-106 -16,-108 C-6,-98 6,-98 16,-108 C48,-106 58,-72 46,-22 C38,2 12,0 0,-8 C-12,0 -38,2 -46,-22Z" fill="#e53b2f" />
      <path d="M0,-96 C-6,-60 -4,-30 0,-8" stroke="#bd2a20" strokeWidth={5} fill="none" opacity={0.6} />
      <path d="M-34,-90 C-42,-64 -38,-40 -30,-22" stroke="#fff" strokeWidth={8} fill="none" opacity={0.4} strokeLinecap="round" />
      <ellipse cx={0} cy={-104} rx={16} ry={7} fill="#3f8f3a" />
    </g>
  );
}

function Apple() {
  return (
    <g>
      <path d="M0,-88 Q-2,-100 6,-112" stroke="#7a4a2a" strokeWidth={6} fill="none" strokeLinecap="round" />
      <ellipse cx={22} cy={-106} rx={16} ry={8} transform="rotate(-24 22 -106)" fill="#4fa13a" />
      <path d="M0,-84 C-20,-98 -58,-92 -58,-52 C-58,-14 -28,4 -14,0 C-6,-2 6,-2 14,0 C28,4 58,-14 58,-52 C58,-92 20,-98 0,-84Z" fill="#e23b3b" />
      <path d="M24,-88 C52,-80 56,-30 30,-6 C48,-24 50,-70 24,-88Z" fill="#b92a2a" opacity={0.5} />
      <ellipse cx={-30} cy={-66} rx={10} ry={16} fill="#fff" opacity={0.4} />
    </g>
  );
}

function Bread() {
  return (
    <g>
      {/* буханка */}
      <path d="M-96,-8 C-104,-70 -70,-118 -6,-120 C58,-118 96,-82 90,-12 C88,0 -92,4 -96,-8Z" fill="#c9792f" />
      <path d="M-96,-8 C-98,-30 -90,-40 -80,-44 C-40,-30 40,-30 88,-40 C92,-30 92,-20 90,-12 C88,0 -92,4 -96,-8Z" fill="#a85f22" />
      {[-52, -14, 24, 60].map((x) => (
        <path key={x} d={`M${x - 18},-${x > 40 ? 84 : 98} Q${x},-${x > 40 ? 100 : 114} ${x + 18},-${x > 40 ? 90 : 104}`} stroke="#f0c27e" strokeWidth={8} fill="none" strokeLinecap="round" />
      ))}
      <ellipse cx={-36} cy={-92} rx={30} ry={9} fill="#fff" opacity={0.22} />
      {/* два ломтя спереди */}
      {[
        [28, 0, -8],
        [64, 4, 6],
      ].map(([x, y, r]) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(${r})`}>
          <path d="M-34,0 L-34,-52 C-46,-56 -46,-80 -26,-82 C-16,-96 16,-96 26,-82 C46,-80 46,-56 34,-52 L34,0Z" fill="#b8692a" />
          <path d="M-28,-4 L-28,-54 C-38,-58 -38,-76 -22,-76 C-12,-88 12,-88 22,-76 C38,-76 38,-58 28,-54 L28,-4Z" fill="#f6dfb0" />
          {[
            [-12, -40],
            [8, -24],
            [12, -58],
            [-8, -64],
            [-16, -16],
          ].map(([cx, cy]) => (
            <circle key={`${cx}${cy}`} cx={cx} cy={cy} r={2.6} fill="#e2c38a" />
          ))}
        </g>
      ))}
    </g>
  );
}

function CookedMeat() {
  return (
    <g>
      {/* запечённый кусок с корочкой */}
      <path d="M-98,-14 C-104,-62 -72,-92 -24,-92 C14,-92 30,-74 30,-44 L30,-8 C30,0 -96,2 -98,-14Z" fill="#7a3f1e" />
      <ellipse cx={30} cy={-44} rx={22} ry={40} fill="#a9785a" />
      <ellipse cx={30} cy={-44} rx={15} ry={32} fill="#b98b6c" />
      <path d="M-80,-60 C-60,-80 -30,-84 0,-80" stroke="#a3582c" strokeWidth={7} fill="none" strokeLinecap="round" opacity={0.8} />
      <path d="M-70,-36 C-50,-44 -24,-44 4,-40" stroke="#5e2f15" strokeWidth={5} fill="none" strokeLinecap="round" opacity={0.6} />
      {/* ломти веером: серо-коричневые, готовые */}
      {[44, 70, 94].map((x, i) => (
        <g key={x} transform={`translate(${x} 0) rotate(${10 + i * 8})`}>
          <ellipse cx={0} cy={-34} rx={16} ry={36} fill="#6e3a1c" />
          <ellipse cx={-3} cy={-34} rx={12} ry={31} fill="#b38566" />
          <path d="M-6,-54 Q0,-34 -6,-14" stroke="#c9a084" strokeWidth={3} fill="none" opacity={0.8} />
        </g>
      ))}
      {/* веточка розмарина */}
      <path d="M-70,-96 Q-40,-112 -10,-104" stroke="#4f7d2e" strokeWidth={4} fill="none" strokeLinecap="round" />
      {[-62, -48, -34, -20].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy={-110 + Math.abs(x + 40) * 0.1} rx={8} ry={3} transform={`rotate(-30 ${x} ${-110})`} fill="#5f9a36" />
          <ellipse cx={x + 4} cy={-98 + Math.abs(x + 40) * 0.1} rx={8} ry={3} transform={`rotate(30 ${x + 4} ${-98})`} fill="#5f9a36" />
        </g>
      ))}
    </g>
  );
}

const DRAWINGS: Record<Product, (props: ArtProps) => ReactElement> = {
  chicken: Chicken,
  steak: Steak,
  fish: Fish,
  meatBox: MeatBox,
  sausage: Sausage,
  milk: Milk,
  eggs: Eggs,
  cheese: Cheese,
  yogurt: Yogurt,
  soup: Soup,
  salad: Salad,
  cake: Cake,
  carrot: Carrot,
  tomato: Tomato,
  cucumber: Cucumber,
  pepper: Pepper,
  apple: Apple,
  bread: Bread,
  cookedMeat: CookedMeat,
};

/** `bare` — сырое без лотка и плёнки (для разделочных досок); у остальных продуктов ни на что не влияет. */
export function ProductArt({ product, bare }: { product: Product; bare?: boolean }) {
  const Drawing = DRAWINGS[product];
  return <Drawing bare={bare} />;
}
