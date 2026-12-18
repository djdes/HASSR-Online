"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Карта пунктов выдачи СДЭК (2026-12-18). Leaflet подгружается с CDN только
 * когда карту открыли — в бандл кабинета он не попадает; подложка —
 * OpenStreetMap (без ключа). Не загрузилась — остаётся список с поиском.
 */

export type MapPoint = { code: string; name: string; address: string; lat: number | null; lon: number | null };

type LeafletLike = {
  map: (el: HTMLElement, options?: Record<string, unknown>) => LeafletMap;
  tileLayer: (url: string, options: Record<string, unknown>) => { addTo: (map: LeafletMap) => void };
  circleMarker: (latlng: [number, number], options: Record<string, unknown>) => LeafletMarker;
  latLngBounds: (points: [number, number][]) => unknown;
};
type LeafletMap = { fitBounds: (bounds: unknown, options?: Record<string, unknown>) => void; remove: () => void; setView: (latlng: [number, number], zoom: number) => void };
type LeafletMarker = {
  addTo: (map: LeafletMap) => LeafletMarker;
  bindTooltip: (text: string) => LeafletMarker;
  on: (event: string, fn: () => void) => LeafletMarker;
  setStyle: (style: Record<string, unknown>) => void;
};

const LEAFLET_VERSION = "1.9.4";
let leafletPromise: Promise<LeafletLike> | null = null;

function loadLeaflet(): Promise<LeafletLike> {
  const existing = (window as unknown as { L?: LeafletLike }).L;
  if (existing) return Promise.resolve(existing);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css`;
    document.head.appendChild(css);
    const script = document.createElement("script");
    script.src = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.js`;
    script.async = true;
    script.onload = () => {
      const L = (window as unknown as { L?: LeafletLike }).L;
      if (L) resolve(L);
      else reject(new Error("leaflet missing"));
    };
    script.onerror = () => {
      leafletPromise = null;
      reject(new Error("leaflet failed"));
    };
    document.head.appendChild(script);
  });
  return leafletPromise;
}

export function PvzMap({
  points,
  selected,
  onSelect,
  failedText,
}: {
  points: MapPoint[];
  selected: string;
  onSelect: (code: string) => void;
  failedText: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const markers = useRef(new Map<string, LeafletMarker>());
  const onSelectRef = useRef(onSelect);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    let map: LeafletMap | null = null;
    let cancelled = false;
    const withCoords = points.filter((point): point is MapPoint & { lat: number; lon: number } => point.lat !== null && point.lon !== null);
    if (withCoords.length === 0) {
      setFailed(true);
      return;
    }
    loadLeaflet()
      .then((L) => {
        if (cancelled || !box.current) return;
        map = L.map(box.current, { scrollWheelZoom: false });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "© OpenStreetMap",
        }).addTo(map);
        markers.current.clear();
        for (const point of withCoords) {
          const marker = L.circleMarker([point.lat, point.lon], { radius: 7, weight: 2, color: "#3848c7", fillColor: "#ffffff", fillOpacity: 1 })
            .addTo(map)
            .bindTooltip(`${point.address} · ${point.name}`)
            .on("click", () => onSelectRef.current(point.code));
          markers.current.set(point.code, marker);
        }
        map.fitBounds(L.latLngBounds(withCoords.map((point) => [point.lat, point.lon])), { padding: [24, 24] });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [points]);

  useEffect(() => {
    for (const [code, marker] of markers.current) {
      marker.setStyle(code === selected ? { fillColor: "#5566f6", color: "#0b1024", radius: 10 } : { fillColor: "#ffffff", color: "#3848c7", radius: 7 });
    }
  }, [selected, points]);

  if (failed) return <p className="text-[12.5px] text-[#6f7282]">{failedText}</p>;
  return <div ref={box} className="h-[320px] w-full overflow-hidden rounded-2xl border border-[#ececf4]" data-testid="vip-equipment-map" />;
}
