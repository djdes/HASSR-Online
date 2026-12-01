"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink, FileText, Loader2, Lock, MessageSquare, Rocket, Sparkles, Unlock, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatPlacementFormatLabel, formatRub, generateClientIdempotencyKey } from "@/lib/seo/gogetlinks-ui-format";
import { SEO_BTN_OUTLINE_CLASS, SEO_BTN_PRIMARY_CLASS, SEO_BTN_SM_CLASS } from "./types";
import { clearSentWebmasterMessageDraft, saveWebmasterMessageDraft, webmasterMessageDraftKey } from "./webmaster-message-storage";
import { copyAndOpenGgl, GGL_CATALOG_URL, gglPersonalMessageUrl } from "./webmaster-message-navigation";

type MessageStatus = "sent" | "unavailable" | "duplicate" | "unconfirmed" | "invalid" | "changed" | "error" | "draftError";

type OrderResultState = {
  orderId: string | number | null;
  threadId: string | null;
  messageStatus: string | null;
};

export function WebmasterMessage({
  slotId,
  siteId,
  domain,
  gglCampaignId = null,
  initialPmOpen = null,
  userId,
  articleTitle = null,
  gglArticleId = null,
  placementFormat = null,
  estimatedPriceRub = null,
  canApproveOrder = false,
  onOpenChat,
  onSent,
}: {
  slotId: string;
  siteId: number;
  domain: string;
  gglCampaignId?: number | null;
  initialPmOpen?: boolean | null;
  userId: string;
  articleTitle?: string | null;
  gglArticleId?: number | null;
  placementFormat?: string | null;
  estimatedPriceRub?: number | null;
  canApproveOrder?: boolean;
  onOpenChat?: (threadId: string) => void;
  onSent?: () => void;
}) {
  const t = useTranslations("rootGglFirstMessage");
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<MessageStatus | null>(null);
  const [pmOpen, setPmOpen] = useState<boolean | null>(initialPmOpen);
  const [checkingPm, setCheckingPm] = useState(false);
  const [resolvedCampaignId, setResolvedCampaignId] = useState<number | null>(gglCampaignId);
  const [copiedAndOpened, setCopiedAndOpened] = useState(false);
  const [syncedGglArticleId, setSyncedGglArticleId] = useState<number | null>(gglArticleId);
  const [uploadingArticle, setUploadingArticle] = useState(false);
  const [orderingAndSending, setOrderingAndSending] = useState(false);
  const [orderResult, setOrderResult] = useState<OrderResultState | null>(null);
  const draftRequest = useRef<AbortController | null>(null);
  const storageUnavailable = useRef(false);
  const approveIdempotencyRef = useRef<{ scope: string; key: string } | null>(null);
  const messageUrl = `/api/root/gogetlinks/slots/${encodeURIComponent(slotId)}/message`;
  const storageKey = webmasterMessageDraftKey(userId, slotId, siteId);

  useEffect(() => {
    setPmOpen(initialPmOpen);
  }, [initialPmOpen]);

  useEffect(() => {
    setSyncedGglArticleId(gglArticleId ?? null);
  }, [gglArticleId]);

  useEffect(() => {
    if (gglCampaignId) setResolvedCampaignId(gglCampaignId);
  }, [gglCampaignId]);

  useEffect(() => () => draftRequest.current?.abort(), []);

  // Recheck on every open: the saved donor status can be outdated.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCheckingPm(true);
    setPmOpen(null);
    fetch(`${messageUrl}?siteId=${encodeURIComponent(String(siteId))}&refresh=1`, { cache: "no-store" })
      .then(res => res.ok ? res.json().catch(() => null) : null)
      .then((data: { pmOpen?: boolean | null; gglCampaignId?: number } | null) => {
        if (cancelled || !data) return;
        if (typeof data.pmOpen === "boolean") {
          setPmOpen(data.pmOpen);
        }
        if (typeof data.gglCampaignId === "number") {
          setResolvedCampaignId(data.gglCampaignId);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCheckingPm(false);
      });
    return () => {
      cancelled = true;
    };
  }, [messageUrl, siteId, open]);

  const directPersonalUrl = gglPersonalMessageUrl(checkingPm ? null : pmOpen, resolvedCampaignId, siteId);
  const directCatalogUrl = GGL_CATALOG_URL;

  function changeOpen(value: boolean) {
    if (sending || orderingAndSending || uploadingArticle) return;
    if (value && !storageUnavailable.current) {
      try {
        const saved = window.localStorage.getItem(storageKey) ?? "";
        if (saved !== body) setStatus(null);
        setBody(saved);
      } catch {
        storageUnavailable.current = true;
      }
    }
    setOpen(value);
  }

  function getApproveIdempotencyKey(): string {
    const scope = `${slotId}:${siteId}`;
    if (!approveIdempotencyRef.current || approveIdempotencyRef.current.scope !== scope) {
      approveIdempotencyRef.current = {
        scope,
        key: generateClientIdempotencyKey(`slot-approve-${slotId}`),
      };
    }
    return approveIdempotencyRef.current.key;
  }

  function updateDraft(text: string) {
    setBody(text);
    setCopiedAndOpened(false);
    try {
      saveWebmasterMessageDraft(window.localStorage, storageKey, text);
      storageUnavailable.current = false;
    } catch {
      storageUnavailable.current = true;
    }
  }

  async function handleCopyAndOpenGgl(targetHref: string) {
    const textToCopy = body.trim();
    try {
      await copyAndOpenGgl(textToCopy, targetHref,
        text => navigator.clipboard.writeText(text),
        href => { window.open(href, "_blank", "noopener,noreferrer"); });
      if (textToCopy) {
        setCopiedAndOpened(true);
        toast.success(t("copiedForGgl"));
      }
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  async function handleCopyOnly() {
    const textToCopy = body.trim();
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedAndOpened(true);
      toast.success("Текст сообщения скопирован в буфер обмена");
    } catch {
      toast.error("Не удалось скопировать текст");
    }
  }

  async function handleCopyDomain() {
    try {
      await navigator.clipboard.writeText(domain);
      toast.success(t("domainCopiedToast", { domain }));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  async function handleUploadArticle() {
    if (uploadingArticle || orderingAndSending || sending) return;
    setUploadingArticle(true);
    try {
      const response = await fetch(`/api/root/gogetlinks/slots/${encodeURIComponent(slotId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upload_article" }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        slot?: { article?: { gglArticleId?: number | null } | null };
      } | null;
      if (!response.ok) {
        throw new Error(data?.error ?? t("uploadArticleFailed"));
      }
      const uploadedId = data?.slot?.article?.gglArticleId ?? null;
      if (typeof uploadedId === "number") {
        setSyncedGglArticleId(uploadedId);
        toast.success(t("articleUploadedToast", { id: String(uploadedId) }));
      } else {
        toast.success(t("articleUploadedToastNoId"));
      }
      onSent?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("uploadArticleFailed"));
    } finally {
      setUploadingArticle(false);
    }
  }

  async function handleApproveOrderAndSend() {
    if (orderingAndSending || sending || generating || uploadingArticle || draftRequest.current) return;
    setOrderingAndSending(true);
    setStatus(null);
    const trimmedBody = body.trim();
    try {
      const response = await fetch(`/api/root/gogetlinks/slots/${encodeURIComponent(slotId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: getApproveIdempotencyKey(),
          messageBody: trimmedBody || undefined,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        slotStatus?: string;
        orderId?: string | number | null;
        uploadedGglArticleId?: number | null;
        messageResult?: {
          status?: string;
          threadId?: string | null;
        } | null;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error ?? t("orderFailed"));
      }
      approveIdempotencyRef.current = null;
      if (typeof data?.uploadedGglArticleId === "number") {
        setSyncedGglArticleId(data.uploadedGglArticleId);
      }
      const msgStatus = data?.messageResult?.status ?? null;
      const threadId = data?.messageResult?.threadId ?? null;
      const orderId = data?.orderId ?? null;
      setOrderResult({ orderId, threadId, messageStatus: msgStatus });

      if (msgStatus === "sent") {
        try {
          clearSentWebmasterMessageDraft(window.localStorage, storageKey, body);
        } catch {
          storageUnavailable.current = true;
        }
        setBody("");
        setStatus("sent");
        toast.success(t("orderAndMessageSentToast"));
        onSent?.();
      } else if (orderId) {
        if (trimmedBody) {
          toast.success(t("orderCreatedMessagePendingToast", { orderId: String(orderId) }));
        } else {
          toast.success(t("orderCreatedToast", { orderId: String(orderId) }));
        }
        onSent?.();
      } else {
        onSent?.();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("orderFailed"));
    } finally {
      setOrderingAndSending(false);
    }
  }

  async function generateDraft() {
    if (sending || draftRequest.current) return;
    const operation = new AbortController();
    draftRequest.current = operation;
    const { signal } = operation;
    setGenerating(true);
    setStatus(null);
    try {
      const draftUrl = `${messageUrl}/draft`;
      const queued = await fetch(draftUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId }),
        signal,
      });
      const job = await queued.json();
      if (job.status === "changed") { setStatus("changed"); return; }
      if (!queued.ok || typeof job.ticket !== "string") throw new Error("Draft submission failed");
      const query = new URLSearchParams({ siteId: String(siteId), ticket: job.ticket });
      const deadline = Date.now() + 4 * 60_000;
      while (!signal.aborted && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        const response = await fetch(`${draftUrl}?${query}`, { signal, cache: "no-store" });
        const result = await response.json();
        if (result.status === "waiting") continue;
        if (result.status === "changed") { setStatus("changed"); return; }
        if (result.status === "ready" && typeof result.body === "string") {
          if (!signal.aborted) updateDraft(result.body);
          return;
        }
        break;
      }
      if (!signal.aborted) setStatus("draftError");
    } catch {
      if (!signal.aborted) setStatus("draftError");
    } finally {
      draftRequest.current = null;
      if (!signal.aborted) setGenerating(false);
    }
  }

  async function sendMessage() {
    if (sending || draftRequest.current || !body.trim()) return;
    setSending(true);
    setStatus(null);
    try {
      const response = await fetch(messageUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId, body }),
      });
      const payload: {
        status?: string;
        pmOpen?: boolean;
        gglCampaignId?: number;
      } | null = await response.json().catch(() => null);
      if (typeof payload?.pmOpen === "boolean") {
        setPmOpen(payload.pmOpen);
      }
      if (typeof payload?.gglCampaignId === "number") {
        setResolvedCampaignId(payload.gglCampaignId);
      }
      switch (payload?.status) {
        case "sent":
          try {
            clearSentWebmasterMessageDraft(window.localStorage, storageKey, body);
          } catch {
            storageUnavailable.current = true;
          }
          setBody("");
          setStatus("sent");
          setPmOpen(true);
          onSent?.();
          break;
        case "duplicate":
          setStatus(payload.status);
          setPmOpen(true);
          onSent?.();
          break;
        case "unavailable":
          setStatus("unavailable");
          setPmOpen(false);
          break;
        case "unconfirmed":
        case "invalid":
        case "changed":
          setStatus(payload.status);
          break;
        default:
          setStatus("error");
      }
    } catch {
      setStatus("unconfirmed");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <div className="flex flex-wrap items-center gap-1.5">
        <DialogTrigger asChild>
          <button type="button" className={SEO_BTN_SM_CLASS}>
            <MessageSquare className="size-3.5" aria-hidden />
            {t("open")}
          </button>
        </DialogTrigger>

        {/* Live PM availability badge right in the slot row */}
        {checkingPm ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-[#dcdfed] bg-[#fafbff] px-2 py-0.5 text-[10.5px] font-medium text-[#6f7282]"
            title="Проверяем, открыта ли форма личных сообщений у этой площадки в GoGetLinks"
          >
            <Loader2 className="size-2.5 animate-spin text-[#5566f6]" />
            Личка…
          </span>
        ) : pmOpen === true ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[10.5px] font-semibold text-[#116b2a]"
            title="Личные сообщения до сделки у этой площадки в GoGetLinks открыты"
          >
            <Unlock className="size-2.5" />
            Личка открыта
          </span>
        ) : pmOpen === false ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 text-[10.5px] font-semibold text-[#b45309]"
            title="У этой площадки в GoGetLinks закрыта личка до отправки заявки — используйте кнопку прямого перехода со скопированным текстом"
          >
            <Lock className="size-2.5" />
            Личка в GGL закрыта
          </span>
        ) : null}
      </div>

      <DialogContent
        showCloseButton={!sending && !orderingAndSending && !uploadingArticle}
        className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto overflow-x-hidden sm:max-w-2xl"
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pr-8">
          <DialogTitle className="min-w-0 break-words">{t("title", { domain })}</DialogTitle>
          {pmOpen === true ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-0.5 text-[11px] font-semibold text-[#116b2a]">
              <Unlock className="size-3" />
              Личка в GGL открыта
            </span>
          ) : pmOpen === false ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#fde68a] bg-[#fffbeb] px-2.5 py-0.5 text-[11px] font-semibold text-[#b45309]">
              <Lock className="size-3" />
              Форма лички до сделки закрыта в GGL
            </span>
          ) : null}
        </div>
        <DialogDescription>{t("description")}</DialogDescription>

        <form className="min-w-0 space-y-3.5" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
          {pmOpen === false ? (
            <div className="min-w-0 space-y-2.5 rounded-2xl border border-[#fde68a] bg-[#fffbeb]/80 p-3.5 text-[12px] text-[#0b1024]">
              <div className="font-semibold text-[#92400e]">{t("pmClosedCardTitle")}</div>
              <p className="leading-relaxed text-[#78350f]">{t("pmClosedCardBody")}</p>

              {articleTitle ? (
                <div className="min-w-0 rounded-xl border border-[#e5e7eb] bg-white p-2.5">
                  <div className="flex min-w-0 items-start gap-1.5 text-[12px] font-medium text-[#0b1024]">
                    <FileText className="mt-0.5 size-3.5 shrink-0 text-[#5566f6]" />
                    <div className="min-w-0 flex-1 break-words leading-snug">
                      <span>{articleTitle}</span>
                      {placementFormat ? (
                        <span className="ml-1.5 text-[11px] font-normal text-[#6f7282]">
                          · {formatPlacementFormatLabel(placementFormat)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    {syncedGglArticleId ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-0.5 text-[11px] font-semibold text-[#116b2a]">
                        <Check className="size-3" />
                        {t("articleSyncedBadge", { id: String(syncedGglArticleId) })}
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#fde68a] bg-[#fffbeb] px-2.5 py-0.5 text-[11px] font-medium text-[#b45309]">
                          {t("articleNotSyncedBadge")}
                        </span>
                        <button
                          type="button"
                          disabled={uploadingArticle || orderingAndSending}
                          onClick={() => void handleUploadArticle()}
                          className={`${SEO_BTN_SM_CLASS} !border-[#d8deff] !bg-[#eef1ff] !text-[#3848c7] hover:!bg-[#dfe5ff]`}
                        >
                          {uploadingArticle ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Upload className="size-3.5" />
                          )}
                          {t(uploadingArticle ? "uploadingArticleBtn" : "uploadArticleBtn")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <Textarea
            aria-label={t("body")}
            placeholder={t("body")}
            value={body}
            onChange={event => { updateDraft(event.target.value); setStatus(null); }}
            maxLength={8000}
            rows={6}
            disabled={sending || generating || orderingAndSending}
            className="rounded-2xl border-[#dcdfed]"
          />

          {pmOpen === false ? (
            <details className="rounded-2xl border border-[#dcdfed] bg-[#fafbff] p-3 text-[12px] text-[#0b1024]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-[#3c4053] select-none">
                <span>{t("manualFallbackSummary")}</span>
                <ChevronDown className="size-4 text-[#6f7282]" />
              </summary>
              <div className="mt-2.5 space-y-2 border-t border-[#ececf4] pt-2.5">
                <ol className="space-y-1 text-[11.5px] text-[#6f7282]">
                  <li>{t("manualStep1")}</li>
                  <li>{t("manualStep2")}</li>
                  <li>{t("manualStep3")}</li>
                </ol>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {body.trim() ? (
                    <button
                      type="button"
                      onClick={() => void handleCopyOnly()}
                      className={`${SEO_BTN_OUTLINE_CLASS} !h-8 !rounded-xl !px-3 !text-[12px]`}
                    >
                      {copiedAndOpened ? (
                        <Check className="size-3.5 text-[#116b2a]" />
                      ) : (
                        <Copy className="size-3.5 text-[#5566f6]" />
                      )}
                      <span>Скопировать текст</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleCopyDomain()}
                    className={`${SEO_BTN_OUTLINE_CLASS} !h-8 !rounded-xl !px-3 !text-[12px]`}
                  >
                    <Copy className="size-3.5 text-[#5566f6]" />
                    <span>{t("copyDomainBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyAndOpenGgl(directCatalogUrl)}
                    className={`${SEO_BTN_OUTLINE_CLASS} !h-8 !rounded-xl !px-3 !text-[12px]`}
                  >
                    <span>{t("openCatalog")}</span>
                    <ExternalLink className="size-3 text-[#6f7282]" />
                  </button>
                </div>
              </div>
            </details>
          ) : (
            /* Direct GGL link with auto-copied message to clipboard */
            <div className="rounded-2xl border border-[#d8deff] bg-[#eef1ff]/65 p-3 text-[12px] text-[#0b1024]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-[#3848c7]">
                  Быстрый ручной переход в GoGetLinks со скопированным сообщением:
                </div>
                {body.trim() ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyOnly()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#dcdfed] bg-white px-2 py-1 text-[11px] font-medium text-[#0b1024] hover:border-[#5566f6]/40"
                  >
                    {copiedAndOpened ? (
                      <Check className="size-3 text-[#116b2a]" />
                    ) : (
                      <Copy className="size-3 text-[#5566f6]" />
                    )}
                    Скопировать текст
                  </button>
                ) : null}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                {directPersonalUrl ? <button
                  type="button"
                  onClick={() => void handleCopyAndOpenGgl(directPersonalUrl)}
                  className={`${SEO_BTN_OUTLINE_CLASS} !h-8 !rounded-xl !px-3 !text-[12px]`}
                >
                  <Copy className="size-3.5 text-[#5566f6]" />
                  <span>{t("copyAndOpenChat")}</span>
                  <ExternalLink className="size-3 text-[#6f7282]" />
                </button> : null}

                <button
                  type="button"
                  onClick={() => void handleCopyAndOpenGgl(directCatalogUrl)}
                  className={`${SEO_BTN_OUTLINE_CLASS} !h-8 !rounded-xl !px-3 !text-[12px]`}
                >
                  <span>{t("openCatalog")}</span>
                  <ExternalLink className="size-3 text-[#6f7282]" />
                </button>
              </div>
              <p className="mt-2 text-[11px] text-[#6f7282]">{t("catalogHint", { domain })}</p>
            </div>
          )}

          {orderResult?.orderId ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#bbf7d0] bg-[#ecfdf5] px-3 py-2 text-[12px] text-[#116b2a]">
              <span>
                {orderResult.messageStatus === "sent"
                  ? t("orderAndMessageSentToast")
                  : t("orderCreatedToast", { orderId: String(orderResult.orderId) })}
              </span>
              {orderResult.threadId && onOpenChat ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChat(orderResult.threadId!);
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#bbf7d0] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#116b2a] hover:bg-[#f0fdf4]"
                >
                  <MessageSquare className="size-3.5" />
                  {t("openChatBtn")}
                </button>
              ) : null}
            </div>
          ) : null}

          {status ? <p role="status" className="text-sm text-[#6f7282] dark:text-slate-300">{t(status)}</p> : null}

          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            <Button type="button" variant="outline" disabled={sending || generating || orderingAndSending} onClick={() => void generateDraft()}>
              <Sparkles className="size-4" aria-hidden />
              {t(generating ? "generating" : body.trim() ? "replaceDraft" : "generate")}
            </Button>
            {pmOpen === false ? (
              canApproveOrder ? (
                <Button
                  type="button"
                  className={SEO_BTN_PRIMARY_CLASS}
                  disabled={orderingAndSending || generating || uploadingArticle}
                  onClick={() => void handleApproveOrderAndSend()}
                >
                  {orderingAndSending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Rocket className="size-4" aria-hidden />
                  )}
                  {orderingAndSending
                    ? t("approvingAndSendingBtn")
                    : estimatedPriceRub != null
                      ? `${t("approveAndSendBtn")} · ${formatRub(estimatedPriceRub)}`
                      : t("approveAndSendBtn")}
                </Button>
              ) : (
                <span className="self-center text-xs text-[#6f7282]">
                  {t("approvePermissionRequired")}
                </span>
              )
            ) : (
              <Button type="submit" className={SEO_BTN_PRIMARY_CLASS} disabled={sending || generating || checkingPm || !body.trim() || status === "unconfirmed" || status === "duplicate"}>
                {t(sending ? "sending" : "send")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
