"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, Loader2, RotateCcw } from "lucide-react";
import type { RoiEngine, RoiEnginePositions, RoiPage } from "@/lib/seo/gogetlinks-roi";
import type { RoiResponse } from "@/lib/seo/gogetlinks-roi.server";
import { badgeToneClass, formatOrderStatusBadge, formatRub } from "@/lib/seo/gogetlinks-ui-format";
import { formatRuShortDate, SEO_BTN_SM_CLASS } from "./types";

const ENGINE_LABEL: Record<RoiEngine, string> = { yandex: "Яндекс", google: "Google" };

const TOPVISOR_NOTE: Record<RoiResponse["topvisor"]["status"], string | null> = {
  ok: null,
  partial: "Topvisor ответил не по всем поисковикам — часть позиций без данных.",
  not_configured: "Topvisor не подключён — позиции «до → сейчас» недоступны.",
  error: "Topvisor не ответил — позиции «до → сейчас» сейчас недоступны.",
};

function deltaClass(delta: number): string {
  if (delta > 0) return "text-[#116b2a]";
  if (delta < 0) return "text-[#a13a32]";
  return "text-[#6f7282]";
}

function EnginePositions({ engine, pos }: { engine: RoiEngine; pos: RoiEnginePositions }) {
  if (pos.before === null && pos.now === null) {
    return (
      <div className="text-[11.5px] text-[#9b9fb3]">
        {ENGINE_LABEL[engine]}: нет данных
      </div>
    );
  }
  const beforeTitle =
    pos.beforeSource === "snapshot"
      ? "Снимок позиции при подготовке слота планировщиком"
      : pos.beforeSource === "history"
        ? `История Topvisor на ${formatRuShortDate(pos.beforeDate)}`
        : "Позиция до первой ссылки неизвестна";
  return (
    <div className="whitespace-nowrap text-[12px] text-[#3c4053]">
      <span className="text-[#6f7282]">{ENGINE_LABEL[engine]}: </span>
      <span title={beforeTitle}>{pos.before ?? "—"}</span>
      {" → "}
      <span title={pos.nowDate ? `Съём Topvisor ${formatRuShortDate(pos.nowDate)}` : "Нет съёма после первой ссылки"}>
        <strong className="text-[#0b1024]">{pos.now ?? "—"}</strong>
      </span>
      {pos.delta !== null ? (
        <span className={`ml-1.5 font-semibold ${deltaClass(pos.delta)}`}>
          {pos.delta > 0 ? `▲ ${pos.delta}` : pos.delta < 0 ? `▼ ${Math.abs(pos.delta)}` : "0"}
        </span>
      ) : (
        <span className="ml-1.5 text-[11px] text-[#9b9fb3]">нет данных</span>
      )}
    </div>
  );
}

function shortPath(page: RoiPage): string {
  return page.isWesetupPage ? page.pageKey : page.targetUrl;
}

function pageHref(page: RoiPage): string {
  return page.isWesetupPage ? `https://wesetup.ru${page.pageKey === "/" ? "/" : page.pageKey}` : page.targetUrl;
}

export function RoiTab() {
  const [data, setData] = useState<RoiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/root/gogetlinks/roi", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || !Array.isArray(body.pages)) {
        throw new Error(body?.error || "Не удалось загрузить отдачу ссылок");
      }
      setData(body as RoiResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить отдачу ссылок");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-3xl border border-[#ececf4] bg-white px-6 py-12 text-[14px] text-[#6f7282]">
        <Loader2 className="size-4 animate-spin" />
        Считаем отдачу ссылок и сверяем позиции Topvisor…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-3xl border border-[#fecdd3] bg-[#fff4f2] px-6 py-8 text-center text-[14px] text-[#a13a32]">
        {error}
        <div className="mt-3">
          <button type="button" onClick={() => void load()} className={SEO_BTN_SM_CLASS}>
            <RotateCcw className="size-3.5" />
            Повторить
          </button>
        </div>
      </div>
    );
  }

  const pages = data?.pages ?? [];
  const topvisorNote = data ? TOPVISOR_NOTE[data.topvisor.status] : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] text-[#6f7282]">
          {data ? (
            <>
              Страниц: <strong className="text-[#0b1024]">{data.totals.pages}</strong> · ссылок:{" "}
              <strong className="text-[#0b1024]">{data.totals.linksCount}</strong> · потрачено:{" "}
              <strong className="text-[#0b1024]">{formatRub(data.totals.spendRub)}</strong>
              {data.totals.notHelpingPages > 0 ? (
                <>
                  {" "}· без роста при 3+ ссылках:{" "}
                  <strong className="text-[#a13a32]">{data.totals.notHelpingPages}</strong>
                </>
              ) : null}
            </>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className={SEO_BTN_SM_CLASS}
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
          Обновить
        </button>
      </div>

      {topvisorNote ? (
        <div className="rounded-2xl border border-[#fde68a] bg-[#fffbeb] px-4 py-2.5 text-[12.5px] text-[#92400e]">
          {topvisorNote}
        </div>
      ) : null}

      {pages.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-12 text-center text-[14px] text-[#6f7282]">
          Оплаченных или размещённых ссылок на страницы wesetup.ru пока нет.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
          <table className="w-full min-w-[980px] table-fixed text-[13px]">
            <colgroup>
              {[28, 8, 11, 11, 28, 14].map((width, index) => (
                <col key={index} style={{ width: `${width}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="bg-[#fafbff] text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6f7282]">
                <th className="px-4 py-3">Целевая страница</th>
                <th className="px-4 py-3">Ссылок</th>
                <th className="px-4 py-3">Потрачено ↓</th>
                <th className="px-4 py-3">За ссылку</th>
                <th className="px-4 py-3">Позиция до → сейчас</th>
                <th className="px-4 py-3">Последняя ссылка</th>
              </tr>
            </thead>
            <tbody>
              {pages.map((page) => {
                const isOpen = expanded.has(page.pageKey);
                return (
                  <Fragment key={page.pageKey}>
                    <tr
                      className="cursor-pointer border-t border-[#ececf4] align-top hover:bg-[#fafbff]/50"
                      onClick={() => toggle(page.pageKey)}
                    >
                      <td className="px-4 py-3">
                        <div className="flex min-w-0 items-start gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="mt-0.5 size-4 shrink-0 text-[#6f7282]" />
                          ) : (
                            <ChevronRight className="mt-0.5 size-4 shrink-0 text-[#6f7282]" />
                          )}
                          <div className="min-w-0">
                            <a
                              href={pageHref(page)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={page.targetUrl}
                              className="inline-flex w-full min-w-0 items-center gap-1 font-semibold text-[#0b1024] underline-offset-2 hover:underline"
                            >
                              <span className="min-w-0 truncate">{shortPath(page)}</span>
                              <ExternalLink className="size-3 shrink-0 text-[#6f7282]" />
                            </a>
                            {page.matchedPhrases.length > 0 ? (
                              <div className="mt-0.5 truncate text-[11px] text-[#6f7282]" title={page.matchedPhrases.join(", ")}>
                                Ключи: {page.matchedPhrases.join(", ")}
                              </div>
                            ) : null}
                            {page.linksNotHelping ? (
                              <div className="mt-1.5 inline-flex items-start gap-1 rounded-lg border border-[#fecdd3] bg-[#fff4f2] px-2 py-1 text-[11.5px] font-medium text-[#a13a32]">
                                <AlertTriangle className="mt-px size-3.5 shrink-0" />
                                ссылки не помогают — проверьте контент страницы
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-[#0b1024]">{page.linksCount}</td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#0b1024]">{formatRub(page.spendRub)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#3c4053]">
                        {page.costPerLinkRub !== null ? formatRub(page.costPerLinkRub) : "—"}
                      </td>
                      <td className="space-y-0.5 px-4 py-3">
                        <EnginePositions engine="yandex" pos={page.positions.yandex} />
                        <EnginePositions engine="google" pos={page.positions.google} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[12px] text-[#3c4053]">
                        {formatRuShortDate(page.lastPlacedAt)}
                        {page.firstPlacedAt && page.firstPlacedAt !== page.lastPlacedAt ? (
                          <div className="mt-0.5 text-[11px] text-[#6f7282]">
                            первая {formatRuShortDate(page.firstPlacedAt)}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr className="border-t border-[#ececf4] bg-[#fafbff]">
                        <td colSpan={6} className="px-4 py-3">
                          <table className="w-full table-fixed text-[12px]">
                            <colgroup>
                              {[22, 12, 11, 14, 41].map((width, index) => (
                                <col key={index} style={{ width: `${width}%` }} />
                              ))}
                            </colgroup>
                            <thead>
                              <tr className="text-left text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#6f7282]">
                                <th className="py-1.5 pr-3">Донор</th>
                                <th className="py-1.5 pr-3">Дата</th>
                                <th className="py-1.5 pr-3">Цена</th>
                                <th className="py-1.5 pr-3">Статус</th>
                                <th className="py-1.5">URL публикации</th>
                              </tr>
                            </thead>
                            <tbody>
                              {page.orders.map((o) => {
                                const badge = formatOrderStatusBadge(o.status);
                                return (
                                  <tr key={o.id} className={`border-t border-[#ececf4] ${o.counted ? "" : "opacity-60"}`}>
                                    <td className="truncate py-1.5 pr-3 font-medium text-[#0b1024]" title={o.anchor ? `Анкор: ${o.anchor}` : undefined}>
                                      {o.donorDomain}
                                    </td>
                                    <td className="whitespace-nowrap py-1.5 pr-3 text-[#3c4053]">{formatRuShortDate(o.placedAt)}</td>
                                    <td className="whitespace-nowrap py-1.5 pr-3 text-[#3c4053]">{formatRub(o.priceRub)}</td>
                                    <td className="py-1.5 pr-3">
                                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeToneClass(badge.badgeTone)}`}>
                                        {badge.label}
                                      </span>
                                    </td>
                                    <td className="truncate py-1.5">
                                      {o.publishedUrl ? (
                                        <a
                                          href={o.publishedUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title={o.publishedUrl}
                                          className="text-[#3848c7] underline-offset-2 hover:underline"
                                        >
                                          {o.publishedUrl}
                                        </a>
                                      ) : (
                                        <span className="text-[#9b9fb3]">не передан</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11.5px] leading-relaxed text-[#9b9fb3]">
        «До» — снимок позиции при подготовке слота планировщиком, а без него — история Topvisor до первой ссылки.
        «Сейчас» — лучший свежий съём после первой ссылки по фразам, где Topvisor вернул эту страницу или совпал ключ слота/статьи.
        Если сопоставить нельзя, показываем «нет данных».
      </p>
    </div>
  );
}
