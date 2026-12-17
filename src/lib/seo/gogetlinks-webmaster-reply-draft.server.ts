import { enqueueAndWait } from "@/lib/ai-assistant/pf-client";
import { db } from "@/lib/db";
import { buildWebmasterReplyDraftPrompt, parseWebmasterDraft } from "@/lib/seo/gogetlinks-webmaster-draft";

/** PlatformSetting с черновиком, показанным в Telegram: кнопка отправляет ровно его. */
export const gglReplyDraftKey = (messageId: string): string => `ggl:reply-draft:${messageId}`;

export interface GglReplyDraft {
  threadId: string;
  body: string;
}

export function parseStoredGglReplyDraft(value: string | null | undefined): GglReplyDraft | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<GglReplyDraft>;
    return typeof parsed.threadId === "string" && typeof parsed.body === "string" && parsed.body.trim()
      ? { threadId: parsed.threadId, body: parsed.body }
      : null;
  } catch {
    return null;
  }
}

const DRAFT_DEADLINE_MS = 45_000;

/**
 * ИИ-черновик ответа на входящее сообщение вебмастера. Возвращает null при любой
 * неудаче (нет диспетчера, таймаут, ответ не прошёл проверку) — тогда уведомление
 * уходит без кнопки «Отправить черновик».
 */
export async function generateGglWebmasterReplyDraft(messageId: string): Promise<GglReplyDraft | null> {
  try {
    const message = await db.gglMessage.findUnique({
      where: { id: messageId },
      select: {
        threadId: true,
        thread: {
          select: {
            donorDomain: true,
            campaign: { select: { isWesetup: true } },
            order: { select: { targetUrl: true, anchor: true, status: true } },
          },
        },
      },
    });
    if (!message?.thread.campaign?.isWesetup) return null;
    const history = await db.gglMessage.findMany({
      where: { threadId: message.threadId },
      orderBy: { sentAt: "desc" },
      take: 8,
      select: { direction: true, body: true },
    });
    const order = message.thread.order;
    const targetUrl = order?.targetUrl?.trim() || null;
    const prompt = buildWebmasterReplyDraftPrompt({
      domain: message.thread.donorDomain ?? "",
      targetUrl,
      anchor: order?.anchor ?? null,
      orderStatus: order?.status ?? null,
      history: history.reverse().map(entry => ({
        direction: entry.direction === "outbound" ? "outbound" : "inbound",
        body: entry.body,
      })),
    });
    const result = await enqueueAndWait(prompt, { deadlineMs: DRAFT_DEADLINE_MS });
    if (!result.ok) return null;
    const body = parseWebmasterDraft(result.text, targetUrl ?? "");
    return body ? { threadId: message.threadId, body } : null;
  } catch (error) {
    console.warn("[ggl-reply-draft] generation failed", error instanceof Error ? error.name : "UnknownError");
    return null;
  }
}
