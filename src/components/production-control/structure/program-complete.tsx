import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CircleCheck, Download, Stamp } from "lucide-react";

/**
 * «Программа заполнена» (spec `ppk-improvements-2026-12-05`): вместо
 * «Следующего пункта», когда заполнены все пункты, — что делать дальше:
 * утвердить версию программы и скачать её PDF.
 */
export async function PpkProgramComplete() {
  const t = await getTranslations("productionControl.overviewV2");
  return (
    <section data-ppk-program-complete className="flex flex-col gap-3 rounded-3xl bg-[#ecfdf5] p-5 sm:flex-row sm:items-center">
      <CircleCheck className="size-6 shrink-0 text-[#1f9d55] max-sm:hidden" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("completeTitle")}</h2>
        <p className="mt-0.5 text-[13.5px] text-[#3c4053]">{t("completeText")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/production-control/program"
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          data-ppk-complete-approve
        >
          <Stamp className="size-4" aria-hidden />
          {t("completeApprove")}
        </Link>
        <a
          href="/api/production-control/program/pdf"
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white px-5 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          data-ppk-complete-pdf
        >
          <Download className="size-4" aria-hidden />
          {t("downloadPdf")}
        </a>
      </div>
    </section>
  );
}
