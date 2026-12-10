import { z } from "zod";
import { deliverableEmail, messageHtml } from "@/lib/client-documents";
import { COMPANY_PHONES, COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import { escapeHtml } from "@/lib/html-escape";
import type { MailAttachmentInfo } from "@/lib/mail-attachments";

export const clientEmailContentSchema = z.object({
  mailboxUserId: z.string().trim().min(1).max(100).optional(),
  to: z.string().trim().max(254).refine((value) => Boolean(deliverableEmail(value)), "Укажите настоящий адрес почты").transform((value) => value.toLowerCase()),
  subject: z.string().trim().min(1, "Укажите тему письма").max(200).refine((value) => !/[\r\n\u0000-\u001f\u007f]/.test(value), "Тема должна быть одной строкой"),
  message: z.string().trim().min(1, "Напишите текст письма").max(20000),
});

export const clientEmailSchema = clientEmailContentSchema.extend({ requestId: z.uuid() });

/** Message-ID письма из карточки клиента: `<client-email-<id>@wesetup.ru>` — по нему «Переписки» склеивают копии. */
export function clientEmailMessageId(id: string): string {
  return `<client-email-${id}@wesetup.ru>`;
}
export type ClientEmailInput = z.infer<typeof clientEmailSchema>;

export type ClientEmailSender = {
  fromName: string;
  fromEmail: string;
  position: string;
  phone: string;
  signature: string;
};

/** «Алексей Иванов» → «АИ»: буквы для кружка подписи. */
function senderInitials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter((part) => /^\p{L}/u.test(part))
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase("ru"));
  return letters.join("") || "С";
}

/**
 * Подпись письма — карточкой, как на бланке КП (2026-12-10): кружок с буквами,
 * имя, должность, телефоны компании — 495 и мобильный, как на сайте (личный
 * номер ящика их не заменяет), почта ящика и своя подпись человека.
 */
export function clientEmailSignatureHtml(sender: ClientEmailSender): string {
  const e = escapeHtml;
  const link = "color:#0b1024;text-decoration:none;white-space:nowrap";
  const phones = COMPANY_PHONES.map((phone) => `<a href="tel:${phone.tel}" style="${link}">${e(phone.display).replace(/ /g, "&nbsp;")}</a>`).join(" &nbsp;·&nbsp; ");
  const own = sender.signature?.trim();
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-email-signature style="margin:26px 0 0;background:#f5f6ff;border-radius:16px"><tr>` +
    `<td width="46" valign="top" style="width:46px;padding:16px 0 16px 16px"><div style="width:46px;height:46px;border-radius:23px;background:#5566f6;color:#ffffff;font-size:16px;font-weight:700;line-height:46px;text-align:center">${e(senderInitials(sender.fromName))}</div></td>` +
    `<td valign="top" style="padding:14px 16px 16px 14px;font-size:14px;line-height:1.55;color:#3c4053">` +
    `<div style="font-size:16px;font-weight:700;color:#0b1024">${e(sender.fromName)}</div>` +
    (sender.position?.trim() ? `<div style="color:#6f7282">${e(sender.position.trim())}</div>` : "") +
    `<div style="margin-top:6px">${phones}</div>` +
    `<div><a href="mailto:${e(sender.fromEmail)}" style="color:#3848c7;text-decoration:none">${e(sender.fromEmail)}</a></div>` +
    (own ? `<div style="margin-top:8px;color:#6f7282">${e(own).replace(/\n/g, "<br>")}</div>` : "") +
    `</td></tr></table>`
  );
}

/** Подпись в текстовой части письма: те же строки. */
export function clientEmailSignatureText(sender: ClientEmailSender): string {
  return [sender.fromName, sender.position, COMPANY_PHONES_LINE, sender.fromEmail, sender.signature].map((line) => line?.trim()).filter(Boolean).join("\n");
}

/** Only escaped plain text enters the shared brand layout. */
export function clientEmailContent(input: Pick<ClientEmailInput, "subject" | "message">, sender: ClientEmailSender) {
  return {
    title: escapeHtml(input.subject),
    body: `${messageHtml(input.message)}${clientEmailSignatureHtml(sender)}`,
    text: `${input.message}\n\n${clientEmailSignatureText(sender)}`,
  };
}

export type ClientEmailView = {
  attachments?: MailAttachmentInfo[];
  id: string;
  to: string;
  subject: string;
  message: string;
  html: string;
  senderName: string;
  fromEmail: string;
  status: string;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
};

export type ClientEmailHistory = { items: ClientEmailView[]; nextCursor: string | null };
