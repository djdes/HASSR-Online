import { PromoOfferPage } from "@/components/promo/promo-offer-page";
import { AD_SIGNUP_BONUS_RUB } from "@/lib/ad-campaign";
import { AD_PROMO_CODE } from "@/lib/promo/card-offer";
import { getTranslations } from "next-intl/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata() {
  const t = await getTranslations("adOffer");
  return { title: t("title"), description: t("description"), robots: { index: false, follow: false } };
}

/**
 * Акция из рекламных постов (ссылка с erid): 14 дней бесплатно + 10 000 ₽
 * на баланс аккаунта сразу после регистрации.
 */
export default function AdPromoPage() {
  return (
    <PromoOfferPage
      config={{
        code: AD_PROMO_CODE,
        tag: "akciya",
        badge: "Акция",
        eyebrow: "Специальное предложение для новых клиентов",
        trial: true,
        signupBonusRub: AD_SIGNUP_BONUS_RUB,
        inactiveText:
          "Акция сейчас не действует — показываем обычные цены. Первые 14 дней всё равно бесплатно: зарегистрируйтесь и попробуйте.",
      }}
    />
  );
}
