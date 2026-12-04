"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Pencil } from "lucide-react";
import { PpkStructureEditor, type PpkStructureEditorData } from "./structure-editor";

/** Включить режим правки; вне переключателя (нет данных правки) — null, кнопки нет. */
const StartEditing = createContext<(() => void) | null>(null);

/**
 * Режим «Изменить структуру» на обзоре (spec `ppk-structure-edit-2026-12-04`):
 * блок структуры (новый или прежний вид) меняется на редактор на месте.
 * «Готово» — обзор обновляется, и редактор уходит только вместе с обновлением,
 * чтобы не мелькнула прежняя структура.
 */
export function PpkStructureEditSwitch({ data, children }: { data: PpkStructureEditorData; children: ReactNode }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [finishing, startFinishing] = useTransition();

  if (editing) {
    return (
      <PpkStructureEditor
        data={data}
        finishing={finishing}
        onDone={() =>
          startFinishing(() => {
            router.refresh();
            setEditing(false);
          })
        }
      />
    );
  }
  return <StartEditing.Provider value={() => setEditing(true)}>{children}</StartEditing.Provider>;
}

/** Кнопка «Изменить структуру» в шапке блока структуры. */
export function PpkStructureEditButton() {
  const start = useContext(StartEditing);
  const t = useTranslations("productionControl.structureEdit");
  if (!start) return null;
  return (
    <button
      type="button"
      onClick={start}
      data-ppk-structure-edit
      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#3c4053] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
    >
      <Pencil className="size-3.5" aria-hidden />
      {t("edit")}
    </button>
  );
}
