import { notFound, redirect } from "next/navigation";

import { SERIF } from "@/components/inspector/paper";
import { brandQrOptionsFor } from "@/lib/brand-qr-center.server";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isInspectorQrRecord } from "@/lib/inspector-qr";
import { inspectorQrSvg, inspectorQrUrl } from "@/lib/inspector-qr-service";
import { brandPalette } from "@/lib/document-brand";
import { DOCUMENT_ORG_SELECT, buildDocumentOrgBlock, documentOrgRequisitesLine } from "@/lib/document-org-block";
import { hasCapability } from "@/lib/permission-presets";
import { loadPrintBrand } from "@/lib/print-brand.server";
import { withPointBrand } from "@/lib/point-brand";
import { POINT_BRAND_SELECT } from "@/lib/point-brand.server";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { inspectorTokenVisible } from "@/lib/inspector-point";
import { parsePointScope } from "@/lib/point-scope";
import { qrObjectLine } from "@/lib/qr-object-name";
import { loadQrObject } from "@/lib/qr-object-name.server";
import { PrintFit } from "@/components/print/print-fit";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Лист для проверяющих",
  robots: { index: false, follow: false },
};

/**
 * Лист A4 «Для проверяющих органов» с постоянным QR. Только руководство
 * своей организации; печатается сколько угодно раз — токен выводится из
 * id строки, QR не меняется до отзыва. Отдельный маршрут вне кабинета:
 * на листе не должно быть меню и шапки приложения.
 */
export default async function InspectorSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireAuth();
  // Заведующая тоже: проверяющий часто приходит, когда она одна на месте
  // («Пришла проверка», 2026-10-16). Выпускать и отзывать QR — руководству.
  if (!hasFullWorkspaceAccess(session.user) && !hasCapability(session.user, "tasks.verify")) {
    redirect("/journals");
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);

  const token = await db.inspectorToken.findUnique({
    where: { id },
    select: {
      id: true,
      organizationId: true,
      periodTo: true,
      expiresAt: true,
      createdAt: true,
      revokedAt: true,
      buildingId: true,
      // Свой фирменный стиль объекта (2026-12-13): лист QR на объект — в нём.
      building: { select: { address: true, kind: true, ...POINT_BRAND_SELECT } },
      organization: { select: { ...DOCUMENT_ORG_SELECT, timezone: true } },
    },
  });
  if (!token || token.organizationId !== orgId || !isInspectorQrRecord(token)) notFound();
  // Человек точки печатает только QR своей точки (2026-11-01: ссылка на одну точку).
  if (!inspectorTokenVisible(parsePointScope(session.user.pointScope), token.buildingId)) notFound();
  const inactive = Boolean(token.revokedAt) || token.expiresAt < new Date();

  const url = inspectorQrUrl(token.id);
  // QR в рамке корпоративного цвета и со значком организации в центре (2026-10-27).
  const pointBrandId = token.building && token.building.kind !== "office" ? token.buildingId : null;
  const svg = inactive
    ? ""
    : await inspectorQrSvg(url, await brandQrOptionsFor(orgId, await loadPrintBrand(orgId, { buildingId: pointBrandId })));
  // Реквизиты, логотип и цвет — общий блок сведений для документов.
  const block = buildDocumentOrgBlock({ org: withPointBrand(token.organization, token.building) });
  const orgTitle = block.org.journalName;
  // Под полным наименованием — ИНН, КПП, ОГРН и юридический адрес; ниже —
  // объект и где он находится: адрес точки QR, у QR на всю организацию —
  // фактический адрес. Название объекта вернулось (владелец, 2026-12-11:
  // «где QR — название объекта»): точка QR, единственный объект организации
  // или «Все объекты организации» (`qrObject`).
  const requisites = documentOrgRequisitesLine(block, { address: false }).replaceAll(" · ", ", ");
  const objectLine = qrObjectLine(await loadQrObject(orgId, token.buildingId ? [token.buildingId] : []));
  const siteAddress = token.building?.address?.trim() || block.org.address;
  const brand = block.brand.color ? brandPalette(block.brand.color) : null;
  const forever = token.expiresAt.getTime() - token.createdAt.getTime() > 300 * 86_400_000;
  const until = forever
    ? "до отзыва организацией"
    : `до ${token.expiresAt.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: token.organization.timezone || "Europe/Moscow" })}`;

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#e7e9ee] px-3 py-6 text-[#181818] print:min-h-0 print:bg-white print:p-0">
      {/* Лист всегда на одной странице A4: фиксированный размер и подгонка
          масштаба перед печатью (`lib/print-fit.ts`, 2026-12-14). */}
      <PrintFit />
      <div className="no-print mx-auto mb-5 flex max-w-[210mm] flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-[#616161]">
          Лист A4. Можно печатать повторно — QR не изменится, пока доступ не отозван.
        </p>
        {inactive ? null : <PrintButton />}
      </div>

      {inactive ? (
        <div className="mx-auto max-w-[520px] rounded-3xl border border-[#ececf4] bg-white p-8 text-center">
          <h1 className="text-[20px] font-semibold">Доступ отозван или истёк</h1>
          <p className="mt-2 text-[14px] text-[#6f7282]">Этот QR больше не работает. Выпустите новый в «Портале инспектора».</p>
        </div>
      ) : (
        <article
          className="mx-auto flex min-h-[297mm] w-full max-w-[210mm] flex-col border border-[#d8d8d8] bg-white px-[8%] py-[7%] shadow-[0_18px_40px_-26px_rgba(20,24,33,0.45)] print:border-0 print:shadow-none"
          data-inspector-sheet
          data-print-fit
        >
          <div className="flex flex-1 flex-col" data-print-fit-body>
          {brand ? (
            <div
              aria-hidden
              className="mb-3 h-1 rounded-full [print-color-adjust:exact] [-webkit-print-color-adjust:exact]"
              style={{ background: brand.ink }}
            />
          ) : null}
          <div className="flex items-baseline justify-between gap-4 border-b-2 border-[#181818] pb-2 text-[13px] text-[#616161]">
            <span>Для проверяющих органов</span>
            <span>Роспотребнадзор, СЭС</span>
          </div>

          <h1 className={`${SERIF} mt-8 text-center text-[26px] sm:text-[32px] print:text-[30px] leading-[1.15]`}>
            Журналы производственного контроля
          </h1>
          <p className="mt-2 text-center text-[15px] text-[#616161]">ведутся в электронном виде</p>

          <div className="mt-8 border-y border-[#d8d8d8] py-4 text-center">
            {block.brand.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={block.brand.logoUrl} alt="" className="mx-auto mb-3 h-24 w-auto max-w-[400px] object-contain" data-org-logo />
            ) : null}
            <div className={`${SERIF} text-[20px] sm:text-[24px] print:text-[22px] leading-tight`}>{orgTitle}</div>
            {block.org.fullName !== orgTitle ? <div className="mt-1 text-[14px] text-[#616161]">{block.org.fullName}</div> : null}
            {requisites ? <div className="mt-1 text-[13.5px] text-[#616161]">{requisites}</div> : null}
            {block.org.legalAddress ? (
              <div className="mt-0.5 text-[13.5px] text-[#616161]" data-sheet-legal-address>
                Юридический адрес: {block.org.legalAddress}
              </div>
            ) : null}
            {objectLine ? (
              <div className="mt-3 text-[15px] font-semibold text-[#141821]" data-sheet-object>
                {objectLine}
              </div>
            ) : null}
            {siteAddress ? (
              <div className={`${objectLine ? "mt-1" : "mt-3"} text-[15px] font-medium text-[#141821]`} data-sheet-site-address>
                Адрес местонахождения объекта: {siteAddress}
              </div>
            ) : null}
          </div>

          <div className="mt-8 flex justify-center">
            <div
              className="w-[80mm] max-w-full border border-[#141821] p-3 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
              role="img"
              aria-label="QR-код для проверяющих"
              data-sheet-qr
              // SVG строит сервер (qrcode) из нашего адреса.
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>

          <ol className="mx-auto mt-8 max-w-[140mm] list-decimal space-y-1.5 pl-5 text-[15px] leading-snug">
            <li>Наведите камеру телефона на QR-код и откройте ссылку.</li>
            <li>Выберите период проверки: сегодня, неделя, месяц, квартал или свои даты.</li>
            <li>Откройте нужный журнал: он показан листами той же формы, что при печати. PDF можно скачать.</li>
          </ol>
          <p className="mx-auto mt-5 max-w-[140mm] text-center text-[13.5px] leading-relaxed text-[#3f3f3f]">
            Вход и PIN не нужны. Только просмотр: изменить записи нельзя. Каждый просмотр фиксируется
            в журнале действий организации.
          </p>

          <div className="mt-auto pt-8">
            <p className="break-all text-center font-mono text-[10.5px] text-[#8f8f8f]" data-sheet-url>
              {url}
            </p>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-[#181818] pt-2 text-[12px] text-[#616161]">
              <span>Доступ действует {until}</span>
              <span>WeSetup, электронные журналы СанПиН и ХАССП</span>
            </div>
          </div>
          </div>
        </article>
      )}
    </main>
  );
}
