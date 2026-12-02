import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import ruMessages from "@/i18n/messages/ru.json";

import { GooglePlayAuthorizationCard } from "@/components/public/google-play-authorization-card";
import { LegalArticle, LegalRequisites } from "@/components/public/legal-article";

/**
 * Privacy policy for the standalone Android and iOS Setup Helper apps.
 * Both apps operate locally without accounts. The iOS-specific section below
 * documents CoreBluetooth, on-device storage and user-initiated exports.
 * Приложение
 * работает полностью автономно без регистрации и входа: персональные данные на
 * сервер не собираются и не передаются.
 */

const TITLE = "Политика конфиденциальности приложения «Сетап помощник»";
const DESCRIPTION = ruMessages.setupHelperPrivacy.description;

import { DEFAULT_TWITTER_CARD } from "@/lib/meta-defaults";
import { ogImages, twitterImages } from "@/lib/og-image";

const OG_IMAGE = { title: TITLE, subtitle: DESCRIPTION, kind: "page" as const, locale: "ru" as const };

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "https://wesetup.ru/setup-helper/privacy" },
  openGraph: {
    type: "website",
    siteName: "WeSetup",
    url: "https://wesetup.ru/setup-helper/privacy",
    title: TITLE,
    description: DESCRIPTION,
    images: ogImages(OG_IMAGE),
  },
  twitter: {
    card: DEFAULT_TWITTER_CARD,
    title: TITLE,
    description: DESCRIPTION,
    images: twitterImages(OG_IMAGE),
  },
};

const LINK = "text-[#3848c7] underline underline-offset-2 transition-colors hover:text-[#0b1024]";

export default async function SetupHelperPrivacyPage() {
  const t = await getTranslations("setupHelperPrivacy");
  return (
    <LegalArticle
      title={TITLE}
      revision={t("revision")}
      intro={t("intro")}
    >
      <h2>1. Оператор и область действия</h2>
      <p>
        Разработчик и правообладатель приложения — ООО «БФС» (сервис WeSetup, wesetup.ru), реквизиты указаны внизу
        страницы. Общая политика конфиденциальности веб-сервиса WeSetup опубликована по адресу{" "}
        <Link href="/privacy" className={LINK}>
          wesetup.ru/privacy
        </Link>
        .
      </p>

      <h2>2. Какие данные собираются и передаются</h2>
      <p>
        Приложение работает автономно <strong>без регистрации и входа</strong> в учётную запись. Приложение{" "}
        <strong>не собирает, не запрашивает и не передаёт</strong> на серверы разработчика или третьим лицам:
      </p>
      <ul>
        <li>имя, адрес электронной почты, номер телефона или пароли;</li>
        <li>местоположение устройства (точное или приблизительное);</li>
        <li>тексты напечатанных этикеток, наименования продуктов и историю печати;</li>
        <li>рекламные идентификаторы, контакты, файлы, фото или журналы действий пользователя.</li>
      </ul>
      <p>
        В приложении отсутствуют рекламные модули, сторонние SDK аналитики и трекеры. Версия приложения из Google Play
        не запрашивает доступ к сети Интернет. Версия приложения, установленная напрямую с сайта wesetup.ru, обращается
        по HTTPS только к публичному манифесту обновлений (<code>wesetup.ru/api/setup-helper/version</code>) без
        передачи идентификаторов пользователя или учётных данных.
      </p>

      <h2>3. Что хранится локально на устройстве</h2>
      <p>
        Все рабочие настройки хранятся исключительно в локальной памяти телефона: список подключённых
        Bluetooth-принтеров и размеры этикеток, необязательная подпись для шапки этикеток (название заведения и имя
        ответственного), последние введённые значения полей и локальная история последних 50 этикеток для повторной
        печати. Все эти данные полностью удаляются стандартными средствами Android при очистке хранилища приложения или
        удалении приложения с устройства.
      </p>

      <h2>4. Разрешения устройства</h2>
      <p>
        <strong>Bluetooth</strong> — поиск термопринтера этикеток поблизости, сопряжение и отправка задания печати.
      </p>
      <p>
        <strong>Местоположение (только Android 11 и старше)</strong> — техническое требование операционной системы
        Android старых версий для поиска Bluetooth-устройств. Геокоординаты приложением не считываются и никуда не
        передаются; на Android 12 и новее используется флаг <code>neverForLocation</code>.
      </p>

      <h2>{t("iosHeading")}</h2>
      <p>{t("iosStorage")}</p>
      <p>{t("iosBluetooth")}</p>
      <p>{t("iosSharing")}</p>

      <h2>5. Дети</h2>
      <p>Приложение предназначено для производственной маркировки на кухне и не предназначено для детей.</p>

      <h2>6. Изменения и обратная связь</h2>
      <p>
        Актуальная редакция всегда доступна на этой странице. По любым вопросам обращайтесь на{" "}
        <a href="mailto:admin@wesetup.ru" className={LINK}>
          admin@wesetup.ru
        </a>
        .
      </p>

      <h2>7. Разрешение правообладателя ООО «БФС» на публикацию в Google Play</h2>
      <GooglePlayAuthorizationCard />

      <LegalRequisites showGooglePlayAuth={false} />
    </LegalArticle>
  );
}
