/**
 * Pre-purchase check for a planner slot: everything that made «Подтвердить закупку» fail
 * before, evaluated up front so the slot shows 🟢 «можно покупать» or 🔴 with the reason
 * and the button that fixes it. Pure: the caller loads the facts.
 */
import { alignArticleLinkWithSlot } from "@/lib/seo/gogetlinks-article-link";
import { isGglSlotReadyForApproval } from "@/lib/seo/gogetlinks-site-fit";
import {
  isPublicSeoTargetAllowed,
  resolvePublicSeoTargetPath,
  toCanonicalWesetupUrl,
} from "@/lib/seo/gogetlinks-planner";

export type PreflightFix =
  | "pick_donor"
  | "open_article"
  | "regenerate_article"
  | "swap_donor"
  | "top_up"
  | "open_campaign";

export interface PreflightCheck {
  key: string;
  ok: boolean;
  /** Short Russian sentence; for a failed check it says what is wrong and what to do. */
  label: string;
  fix?: PreflightFix;
}

export interface SlotPreflight {
  ready: boolean;
  /** Price the purchase will freeze at most. */
  priceRub: number;
  checks: PreflightCheck[];
}

export interface PreflightInput {
  slot: {
    status: string;
    donorSiteId: number | null;
    donorDomain: string | null;
    targetUrl: string | null;
    anchor: string | null;
    placementFormat: string | null;
    maxPriceRub: number;
    estimatedPriceRub: number | null;
    donorMetricsJson: unknown;
  };
  article: { bodyHtml: string } | null;
  availableRub: number | null;
  campaignState: string | null;
  /** The article text is already used by another order (duplicate content). */
  publishedElsewhere: { donorDomain: string } | null;
  /** The donor already has an unfinished order in the campaign. */
  donorBusy: boolean;
  /** Donor is on the blacklist (removed links, repeated rejections). */
  donorBlacklisted: boolean;
}

export function computeSlotPreflight(input: PreflightInput): SlotPreflight {
  const { slot } = input;
  const checks: PreflightCheck[] = [];
  const priceRub = slot.estimatedPriceRub ?? slot.maxPriceRub;

  const hasDonor = Boolean(slot.donorSiteId && slot.donorDomain);
  checks.push(
    hasDonor
      ? { key: "donor", ok: true, label: `Донор выбран: ${slot.donorDomain}` }
      : { key: "donor", ok: false, label: "Донор не выбран — нажмите «Подобрать сейчас»", fix: "pick_donor" },
  );
  if (hasDonor && input.donorBlacklisted) {
    checks.push({ key: "blacklist", ok: false, label: `${slot.donorDomain} в чёрном списке — замените донора`, fix: "swap_donor" });
  }
  if (hasDonor && input.donorBusy) {
    checks.push({ key: "donor_busy", ok: false, label: `На ${slot.donorDomain} уже есть незавершённая заявка — замените донора или дождитесь её`, fix: "swap_donor" });
  }

  const targetOk = Boolean(slot.targetUrl && resolvePublicSeoTargetPath(slot.targetUrl) && isPublicSeoTargetAllowed(slot.targetUrl));
  checks.push(
    targetOk
      ? { key: "target", ok: true, label: "Страница открыта для поисковиков" }
      : { key: "target", ok: false, label: slot.targetUrl ? "Страница за регистрацией или закрыта в robots.txt" : "Не выбрана страница wesetup.ru", fix: "open_article" },
  );
  checks.push(
    slot.anchor?.trim()
      ? { key: "anchor", ok: true, label: `Анкор: «${slot.anchor.trim()}»` }
      : { key: "anchor", ok: false, label: "Нет анкора", fix: "open_article" },
  );
  if (hasDonor && slot.anchor && !isGglSlotReadyForApproval(slot)) {
    checks.push({ key: "fit", ok: false, label: "ИИ ещё не проверил, подходит ли донор этой странице", fix: "pick_donor" });
  }

  if (slot.placementFormat === "article") {
    if (!input.article) {
      checks.push({ key: "article", ok: false, label: "Статьи нет — откройте «Статья / ТЗ» и напишите её", fix: "regenerate_article" });
    } else {
      const align = slot.targetUrl && slot.anchor
        ? alignArticleLinkWithSlot(input.article.bodyHtml, toCanonicalWesetupUrl(slot.targetUrl), slot.anchor).status
        : "ok";
      if (align === "no_link") {
        checks.push({ key: "article_link", ok: false, label: "В статье нет ссылки на wesetup.ru", fix: "open_article" });
      } else if (align === "several_links") {
        checks.push({ key: "article_link", ok: false, label: "В статье несколько ссылок на wesetup.ru — оставьте одну", fix: "open_article" });
      } else {
        checks.push({
          key: "article_link",
          ok: true,
          label: align === "rewritten" ? "Ссылку в статье поправим при отправке" : "Ссылка в статье верная",
        });
      }
      checks.push(
        input.publishedElsewhere
          ? { key: "duplicate", ok: false, label: `Этот текст уже размещён на ${input.publishedElsewhere.donorDomain} — нужна новая статья`, fix: "regenerate_article" }
          : { key: "duplicate", ok: true, label: "Текст нигде не опубликован" },
      );
    }
  }

  if (slot.estimatedPriceRub !== null && slot.estimatedPriceRub > slot.maxPriceRub) {
    checks.push({ key: "price", ok: false, label: `Цена ${slot.estimatedPriceRub} ₽ выше лимита ${slot.maxPriceRub} ₽`, fix: "swap_donor" });
  }
  if (input.availableRub !== null) {
    checks.push(
      input.availableRub >= priceRub
        ? { key: "balance", ok: true, label: "На балансе GGL хватает денег" }
        : { key: "balance", ok: false, label: `На балансе GGL ${Math.floor(input.availableRub)} ₽, нужно ${priceRub} ₽`, fix: "top_up" },
    );
  }
  if (input.campaignState === "closed") {
    checks.push({ key: "campaign", ok: false, label: "Кампания WeSetup закрыта в GGL — откроется автоматически при следующей синхронизации", fix: "open_campaign" });
  }

  const ready = slot.status === "pending_approval" && checks.every((check) => check.ok);
  return { ready, priceRub, checks };
}

/** Bodies are compared without whitespace noise: GGL may reformat on save. */
export function articleBodyFingerprint(bodyHtml: string): string {
  return bodyHtml.replace(/\s+/g, " ").trim();
}
