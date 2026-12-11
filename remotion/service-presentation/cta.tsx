import QRCode from "qrcode";
import { useMemo } from "react";

import { TRIAL_DAYS } from "@/lib/tariff-plans";

import { revealStyle, useReveal } from "./motion";
import { LAYOUT, MINT, MUTED } from "./theme";

const SITE = "wesetup.ru";
const QR_URL = "https://wesetup.ru/?utm_source=video&utm_medium=qr&utm_campaign=weekly";

/** Фирменная плитка QR: чёрный блок, белое окно с кодом, полоса «Отсканировать». */
function QrTile({ size }: { size: number }) {
  const { count, path } = useMemo(() => {
    const qr = QRCode.create(QR_URL, { errorCorrectionLevel: "M" });
    const n = qr.modules.size;
    let d = "";
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!qr.modules.data[y * n + x]) {
          x++;
          continue;
        }
        const start = x;
        while (x < n && qr.modules.data[y * n + x]) x++;
        d += `M${start} ${y}h${x - start}v1h-${x - start}z`;
      }
    }
    return { count: n, path: d };
  }, []);
  const pad = size * 0.012;
  const window = size - pad * 2;
  const strip = size * 0.16;
  return (
    <div style={{ width: size, height: size + strip - pad, borderRadius: size * 0.07, background: "#000", padding: `${pad}px ${pad}px 0`, boxSizing: "border-box", boxShadow: "0 30px 70px rgba(0,0,0,0.5)" }}>
      <div style={{ width: window, height: window, borderRadius: size * 0.055, background: "#fff", display: "grid", placeItems: "center" }}>
        <svg width={window * 0.9} height={window * 0.9} viewBox={`0 0 ${count} ${count}`} shapeRendering="crispEdges">
          <path d={path} fill="#000" />
        </svg>
      </div>
      <div style={{ height: strip, display: "grid", placeItems: "center", color: "#fff", fontSize: size * 0.075, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>Отсканировать</div>
    </div>
  );
}

/** Финал: адрес крупно, QR и срок бесплатного периода. */
export function Cta({ offset }: { offset: number }) {
  const qr = useReveal(0.3, offset, 13);
  const pill = useReveal(0.55, offset, 11);
  const note = useReveal(1.0, offset);
  return (
    <div style={{ height: LAYOUT.stageHeight, display: "flex", alignItems: "center", justifyContent: "center", gap: 120 }}>
      <div style={revealStyle(qr, 40)}>
        <QrTile size={400} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 36 }}>
        <div style={{ ...revealStyle(pill, 30), padding: "30px 64px", borderRadius: 999, background: MINT, color: "#0b1024", fontSize: 112, fontWeight: 800, letterSpacing: "-0.03em", boxShadow: `0 0 90px ${MINT}55` }}>{SITE}</div>
        <div style={{ ...revealStyle(note, 20), fontSize: 52, fontWeight: 700, color: "#fff" }}>
          {TRIAL_DAYS} дней бесплатно<span style={{ color: MUTED, fontWeight: 600 }}> · без карты</span>
        </div>
      </div>
    </div>
  );
}
