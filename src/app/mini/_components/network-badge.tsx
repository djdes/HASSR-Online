"use client";

import { useReachable } from "../_hooks/use-reachable";

/**
 * Значок связи общего планшета (2026-12-14): как значок сети на телефоне.
 * Зелёный «На связи» — записи уходят сразу; красный «Нет связи» — планшет
 * работает и копит записи, отправит, когда связь вернётся. Слово «офлайн»
 * не используем: на кухне его понимают не все. Подписи — из словаря того
 * экрана, где стоит значок.
 */
export function NetworkBadge({ labels, className = "" }: { labels: { online: string; offline: string }; className?: string }) {
  const online = useReachable();
  return (
    <span
      role="status"
      aria-live="polite"
      data-testid="network-badge"
      data-online={online}
      className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-[14px] font-semibold ${
        online ? "bg-[#e8f7ee] text-[#136b3a]" : "bg-[#fff4f2] text-[#c0392b]"
      } ${className}`}
    >
      <span className={`size-2.5 rounded-full ${online ? "bg-[#1f9d55]" : "animate-pulse bg-[#e5484d]"}`} aria-hidden />
      {online ? labels.online : labels.offline}
    </span>
  );
}
