"use client";

import { useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
  AD_CAMPAIGN_CREATIVE_IMAGE_URL,
  AD_CAMPAIGN_CURRENT_ERID,
  AD_CAMPAIGN_CURRENT_URL,
  AD_CAMPAIGN_ORD_CREATIVE_ID,
  AD_CAMPAIGN_ORD_ERIR_ID,
  AD_CAMPAIGN_POST_HTML,
  AD_CAMPAIGN_POST_MARKDOWN,
} from "@/lib/ad-campaign";

type AdCampaignCreativeLabels = {
  campaignTitle: string;
  statusReady: string;
  offerLabel: string;
  offerValue: string;
  landingUrlLabel: string;
  eridLabel: string;
  ordInfoLabel: string;
  ordInfoValue: string;
  postTextLabel: string;
  copyLink: string;
  copyErid: string;
  copyMarkdown: string;
  copyHtml: string;
  copied: string;
  downloadBanner: string;
  openLanding: string;
  telegramPreview: string;
  ctaButton: string;
};

export function AdCampaignCreativeCard({ labels }: { labels: AdCampaignCreativeLabels }) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(labels.copied);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
    } catch {
      toast.error("Не удалось скопировать");
    }
  }

  return (
    <section className="rounded-2xl border border-[#ececf4] bg-white p-5 space-y-5" data-testid="ad-campaign-creative">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[18px] font-semibold text-[#0b1024]">{labels.campaignTitle}</h2>
            <span className="inline-flex items-center rounded-full bg-[#e9f9f0] px-2.5 py-0.5 text-[12px] font-medium text-[#147a4b]">
              {labels.statusReady}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-[#6f7282]">
            {labels.offerLabel}: <span className="font-medium text-[#0b1024]">{labels.offerValue}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={AD_CAMPAIGN_CREATIVE_IMAGE_URL}
            download="wesetup-ad-10000rub.png"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] hover:bg-[#f4f5fa]"
          >
            <Download className="size-4 text-[#5566f6]" />
            {labels.downloadBanner}
          </a>
          <a
            href={AD_CAMPAIGN_CURRENT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#5566f6] px-3.5 text-[13px] font-medium text-white hover:bg-[#4a5bf0]"
          >
            <ExternalLink className="size-4" />
            {labels.openLanding}
          </a>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[420px_1fr] lg:items-start">
        {/* Telegram post visual card (matches the ready Telegram message) */}
        <div className="space-y-2">
          <div className="text-[12px] font-medium uppercase tracking-wider text-[#6f7282]">{labels.telegramPreview}</div>
          <div className="overflow-hidden rounded-2xl border border-[#dcdfed] bg-[#f4f8f1] text-[#111114] shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={AD_CAMPAIGN_CREATIVE_IMAGE_URL}
              alt={labels.campaignTitle}
              className="block w-full h-auto object-cover"
            />
            <div className="space-y-2.5 p-4 text-[14px] leading-[1.45]">
              <p className="font-semibold">📋 Электронные журналы для всех</p>
              <div>
                <p className="font-semibold">СЕТАП — это:</p>
                <ul className="mt-0.5 space-y-0.5">
                  <li>✓ Работа по QR и без интернета</li>
                  <li>✓ Автоматизация контрольных точек</li>
                  <li>✓ Электронная программа производственного контроля</li>
                  <li>✓ Консалтинг</li>
                  <li>✓ Успешное прохождение аудитов сетей и проверок РОСПОТРЕБНАДЗОРА</li>
                </ul>
              </div>
              <blockquote className="rounded-xl border-l-4 border-[#3a9e5f] bg-[#e2f2e4] px-3 py-2 text-[13px] leading-[1.4] text-[#153621]">
                <p>📱 <b>Для сотрудника</b> — сканирует QR, проходит короткий опрос, и система сама заполняет журнал.</p>
                <p className="mt-1">🔍 <b>Для проверяющего</b> — по QR мгновенный просмотр всех журналов и необходимых документов.</p>
              </blockquote>
              <p>
                🎁 <b>14 дней бесплатно</b>, далее — <i>1 журнал и 1 сотрудник навсегда</i>.
              </p>
              <p>
                🔥 <b>Предложение для этого чата:</b> при регистрации по ссылке ниже — <b>10 000 ₽</b> на счёт вашего аккаунта сразу после регистрации.
              </p>
              <p>
                👉{" "}
                <a
                  href={AD_CAMPAIGN_CURRENT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#1d6ec2] underline underline-offset-2"
                >
                  {labels.ctaButton}
                </a>
              </p>
            </div>
          </div>
        </div>

        {/* Ready-to-copy fields: URL, ERID, ORD metadata, Markdown/HTML post */}
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[#ececf4] bg-[#fafbff] p-3.5">
              <div className="text-[12px] font-medium text-[#6f7282]">{labels.landingUrlLabel}</div>
              <div className="mt-1 break-all font-mono text-[13px] font-medium text-[#0b1024]">{AD_CAMPAIGN_CURRENT_URL}</div>
              <button
                type="button"
                onClick={() => copyText("url", AD_CAMPAIGN_CURRENT_URL)}
                className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcdfed] bg-white px-2.5 text-[12px] font-medium text-[#0b1024] hover:bg-[#f4f5fa]"
              >
                {copiedKey === "url" ? <Check className="size-3.5 text-[#147a4b]" /> : <Copy className="size-3.5 text-[#5566f6]" />}
                {copiedKey === "url" ? labels.copied : labels.copyLink}
              </button>
            </div>

            <div className="rounded-xl border border-[#ececf4] bg-[#fafbff] p-3.5">
              <div className="text-[12px] font-medium text-[#6f7282]">{labels.eridLabel}</div>
              <div className="mt-1 font-mono text-[14px] font-semibold text-[#0b1024]">{AD_CAMPAIGN_CURRENT_ERID}</div>
              <div className="mt-1 text-[12px] text-[#6f7282]">
                {labels.ordInfoLabel}: {labels.ordInfoValue}
              </div>
              <button
                type="button"
                onClick={() => copyText("erid", AD_CAMPAIGN_CURRENT_ERID)}
                className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcdfed] bg-white px-2.5 text-[12px] font-medium text-[#0b1024] hover:bg-[#f4f5fa]"
              >
                {copiedKey === "erid" ? <Check className="size-3.5 text-[#147a4b]" /> : <Copy className="size-3.5 text-[#5566f6]" />}
                {copiedKey === "erid" ? labels.copied : labels.copyErid}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#ececf4] bg-[#fafbff] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-medium text-[#0b1024]">{labels.postTextLabel}</div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText("md", AD_CAMPAIGN_POST_MARKDOWN)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcdfed] bg-white px-2.5 text-[12px] font-medium text-[#0b1024] hover:bg-[#f4f5fa]"
                >
                  {copiedKey === "md" ? <Check className="size-3.5 text-[#147a4b]" /> : <Copy className="size-3.5 text-[#5566f6]" />}
                  {copiedKey === "md" ? labels.copied : labels.copyMarkdown}
                </button>
                <button
                  type="button"
                  onClick={() => copyText("html", AD_CAMPAIGN_POST_HTML)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcdfed] bg-white px-2.5 text-[12px] font-medium text-[#0b1024] hover:bg-[#f4f5fa]"
                >
                  {copiedKey === "html" ? <Check className="size-3.5 text-[#147a4b]" /> : <Copy className="size-3.5 text-[#5566f6]" />}
                  {copiedKey === "html" ? labels.copied : labels.copyHtml}
                </button>
              </div>
            </div>
            <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-xl border border-[#ececf4] bg-white p-3.5 font-mono text-[12.5px] leading-relaxed text-[#0b1024]">
              {AD_CAMPAIGN_POST_MARKDOWN}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}

export function defaultOrdInfoValue(format: (values: { creativeId: string; erirId: string }) => string): string {
  return format({ creativeId: AD_CAMPAIGN_ORD_CREATIVE_ID, erirId: AD_CAMPAIGN_ORD_ERIR_ID });
}
