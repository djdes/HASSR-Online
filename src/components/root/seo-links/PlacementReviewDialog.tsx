"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MessageContract } from "@/i18n/message-contract";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PlacementInspection } from "@/lib/seo/gogetlinks-placement.server";
import type { GglOrderDto } from "./types";
import { SEO_BTN_PRIMARY_CLASS, SEO_BTN_SM_CLASS, SEO_TEXTAREA_CLASS } from "./types";

export function PlacementReviewDialog({ order, open, onOpenChange, canReview, onReview }: {
  order: GglOrderDto; open: boolean; onOpenChange: (open: boolean) => void; canReview: boolean;
  onReview: (action: "accept" | "request_revision", comment?: string) => Promise<boolean>;
}) {
  const t = useTranslations("rootGglPlacement");
  const [report,setReport] = useState<PlacementInspection | null>(null);
  const [error,setError] = useState<string | null>(null);
  const [loading,setLoading] = useState(false);
  const [analyzing,setAnalyzing] = useState(false);
  const [busy,setBusy] = useState(false);
  const [comment,setComment] = useState("");
  const active = useRef(0);
  const endpoint = `/api/root/gogetlinks/orders/${encodeURIComponent(order.id)}/inspect`;
  // Use only the server-validated publication URL, never an unchecked imported href.
  const originalUrl = report?.finalUrl;
  const errorText = (code: string) => {
    const path = `errors.${code}` as `errors.${keyof MessageContract["rootGglPlacement"]["errors"]}`;
    return t.has(path) ? t(path) : t("errors.inspection_failed");
  };
  const checkValue = (code: string, value: string) => code === "format" && ["article","note","context"].includes(value) ? t(`formats.${value as "article" | "note" | "context"}`) : value;

  async function load(refresh = false, analyze = false) {
    const generation = active.current;
    if (analyze) setAnalyzing(true); else setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${endpoint}${refresh ? "?refresh=1" : ""}`, { method: analyze ? "POST" : "GET", cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.report) throw new Error(data.error || "inspection_failed");
      if (active.current !== generation) return;
      setReport(data.report);
      if (data.report.ai?.revisionComment) setComment(data.report.ai.revisionComment);
    } catch (e) { if (active.current === generation) setError(errorText(e instanceof Error ? e.message : "inspection_failed")); }
    finally { if (active.current === generation) { setLoading(false); setAnalyzing(false); } }
  }
  useEffect(() => {
    active.current++;
    setReport(null); setError(null); setComment("");
    if (open) void load(true);
    return () => { active.current++; };
    // Each dialog instance is bound to this exact order; closing invalidates every pending response.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,order.id]);
  useEffect(() => {
    if (!open || report?.ai.status !== "waiting" || loading || analyzing) return;
    const timer = setTimeout(()=>void load(),3000);
    return ()=>clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,report,loading,analyzing]);

  async function decide(action: "accept" | "request_revision") {
    if (busy) return;
    setBusy(true);
    try { if (await onReview(action,comment.trim())) onOpenChange(false); }
    catch(e) { toast.error(e instanceof Error ? e.message : t("errors.inspection_failed")); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex max-h-[92vh] flex-col overflow-hidden rounded-3xl bg-white sm:max-w-[1040px]">
      <div className="pr-8"><DialogTitle>{t("title",{domain:order.donorDomain})}</DialogTitle><DialogDescription className="max-sm:sr-only">{t("description")}</DialogDescription></div>
      <div className="flex flex-wrap items-center gap-2">
        {originalUrl && <a className={SEO_BTN_SM_CLASS} href={originalUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />{t("openOriginal")}</a>}
        <button className={SEO_BTN_SM_CLASS} disabled={loading || analyzing || busy} onClick={()=>void load(true)}><RotateCcw className="size-3.5" />{t("refresh")}</button>
        <button className={SEO_BTN_SM_CLASS} disabled={!report || loading || analyzing || busy || report.ai.status === "waiting"} onClick={()=>void load(false,true)}><Sparkles className="size-3.5" />{t("analyze")}</button>
        {(loading || analyzing || report?.ai.status === "waiting") && <span role="status" className="flex items-center gap-2 text-sm text-[#6f7282]"><Loader2 className="size-4 animate-spin" />{report?.ai.status === "waiting" ? t("aiWaiting") : t("loading")}</span>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {report && <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(280px,1fr)]">
          <section className="min-w-0 rounded-2xl bg-[var(--app-veil)] p-4">
            <h2 className="mb-3 text-base font-semibold">{report.title || t("preview")}</h2>
            <p className="mb-3 text-xs text-[#6f7282]">{t("safePreview")}</p>
            <div className="space-y-3 text-[14px] leading-relaxed text-[#3c4053]">{report.blocks.map((block,index) => <p key={index} className={block.tag.startsWith("h") ? "pt-2 font-semibold text-[#0b1024]" : block.tag === "li" ? "pl-3" : ""}>{block.tag === "li" ? "• " : ""}{block.text}</p>)}</div>
          </section>
          <div className="min-w-0 space-y-4">
            <section className="rounded-2xl bg-[var(--app-veil)] p-4">
              <h2 className="mb-3 font-semibold">{t("checksTitle")}</h2>
              <p className="mb-3 text-sm font-medium">{report.canAccept ? t("technicalReady") : t("notReady")}</p>
              <ul className="space-y-2">{report.checks.map(check=><li key={check.code} className="text-sm"><div className="flex items-center justify-between gap-2"><span>{t(`checks.${check.code}`)}</span><span className={check.status === "pass" ? "text-green-700" : check.status === "fail" ? "text-red-700" : "text-amber-700"}>{t(`statuses.${check.status}`)}</span></div>{check.expected && <div className="break-words text-xs text-[#6f7282]">{t("expected")}: {checkValue(check.code,check.expected)}</div>}{check.actual && ["link","format"].includes(check.code) && <div className="mt-1 whitespace-pre-wrap break-words text-xs">{t("actual")}: {checkValue(check.code,check.actual)}</div>}</li>)}</ul>
              {report.source !== "order" && <p className="mt-3 text-xs text-amber-700">{t(report.source === "candidate" ? "candidateWarning" : "missingWarning")}</p>}
              {report.expectedArticleUrl && <a className="mt-3 inline-flex items-center gap-1 text-xs text-[#5566f6] underline" href={report.expectedArticleUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3" />{t("sourceArticle")}</a>}
              {report.expectedTitle && <p className="mt-3 text-xs text-[#6f7282]">{t("expectedArticle")}: {report.expectedTitle}</p>}
            </section>
            <section className="rounded-2xl bg-[var(--app-veil)] p-4">
              <h2 className="mb-2 font-semibold">{t("linksTitle")}</h2>
              {report.links.length ? report.links.map((link,index)=><div key={index} className="mb-3 text-sm"><a href={link.url} target="_blank" rel="noopener noreferrer" className="break-all text-[#5566f6] underline">{link.anchor || link.url}</a><p className="break-all text-xs text-[#6f7282]">{link.url}{link.rel.length ? ` · rel=${link.rel.join(" ")}` : ""}</p><p className="mt-1 text-xs">{link.context}</p></div>) : <p className="text-sm">{t("noLinks")}</p>}
            </section>
            <section className="rounded-2xl bg-[var(--app-veil)] p-4">
              <h2 className="mb-2 font-semibold">{t("aiTitle")}</h2>
              {report.ai.status === "complete" ? <><p className="font-medium">{t(`verdicts.${report.ai.verdict || "manual"}`)}</p><p className="mt-2 text-sm">{report.ai.summary}</p><ul className="mt-2 space-y-1 text-xs">{report.ai.reasons?.map((reason,index)=><li key={index}>• {reason}</li>)}</ul></> : <p className="text-sm text-[#6f7282]">{t(report.ai.status === "waiting" ? "aiWaiting" : report.ai.status === "failed" ? "aiFailed" : "aiHint")}</p>}
              <p className="mt-3 text-xs text-[#6f7282]">{t("aiDisclaimer")}</p>
            </section>
          </div>
        </div>
      </div>}
      {canReview && order.status === "on_check" && <div className="space-y-2 pt-2">
        <textarea rows={2} className={SEO_TEXTAREA_CLASS} value={comment} onChange={event=>setComment(event.target.value)} placeholder={t("revisionPlaceholder")} aria-label={t("revisionPlaceholder")} />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end"><button className={`${SEO_BTN_SM_CLASS} max-sm:whitespace-normal`} disabled={busy || comment.trim().length < 5} onClick={()=>void decide("request_revision")}><RotateCcw className="size-4" />{t("requestRevision")}</button><button className={`${SEO_BTN_PRIMARY_CLASS} max-sm:whitespace-normal`} disabled={busy || loading || analyzing || Boolean(error) || !report?.canAccept || report.ai.status === "waiting"} onClick={()=>void decide("accept")}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}{t("accept")}</button></div>
      </div>}
    </DialogContent>
  </Dialog>;
}
