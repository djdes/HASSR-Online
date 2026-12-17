"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Database } from "lucide-react";
import { OrgDirectoryDialog, type OrgDirectoryProductKind } from "@/components/journals/org-directory-dialog";
import type { OrgDirectoryKind } from "@/lib/org-directory";

/**
 * «Из справочника» рядом с подписью поля, где вписывают ОДНО наименование
 * (продукт партии, продукт потери, позиция плана, продукт в описании ППК):
 * окно справочника организации, нажатие на позицию подставляет её в поле.
 * Вписать своё значение руками по-прежнему можно.
 */
export function DirectoryPickLink({
  kind,
  productKind,
  onPick,
  label,
  className = "",
}: {
  kind: OrgDirectoryKind;
  /** Для продуктов — какая вкладка открыта сразу. */
  productKind?: OrgDirectoryProductKind;
  onPick: (value: string) => void;
  /** Подпись для экранного диктора, если ссылок на странице несколько. */
  label?: string;
  className?: string;
}) {
  const t = useTranslations("journalControls");
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        className={`inline-flex items-center gap-1.5 text-[13px] font-medium text-[#3848c7] hover:underline ${className}`}
      >
        <Database className="size-4" />
        {t("orgDirectory.pick")}
      </button>
      <OrgDirectoryDialog
        open={open}
        onClose={() => setOpen(false)}
        kind={kind}
        productKind={productKind}
        existing={[]}
        single
        onAdd={(items) => {
          if (items[0]) onPick(items[0]);
        }}
      />
    </>
  );
}
