"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { confirmAsync } from "@/components/ui/confirm-async";
import { hasPpkUnsaved, setPpkUnsaved } from "@/lib/ppk/unsaved";

/**
 * Редактор текста пункта с несохранёнными изменениями (spec
 * `ppk-improvements-2026-12-05`): отмечается для окна и страницы пункта, а
 * перезагрузка и закрытие вкладки спрашивают браузерным предупреждением.
 */
export function usePpkUnsavedGuard(dirty: boolean): void {
  const [token] = useState(() => Symbol("ppk-editor"));
  useEffect(() => {
    setPpkUnsaved(token, dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Старые браузеры показывают предупреждение только с непустым returnValue.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      setPpkUnsaved(token, false);
    };
  }, [dirty, token]);
}

/** Можно уйти: несохранённого нет или человек согласился уйти без сохранения. */
export function useConfirmPpkLeave(): () => Promise<boolean> {
  const t = useTranslations("productionControl.structure.unsaved");
  return useCallback(async () => {
    if (!hasPpkUnsaved()) return true;
    return confirmAsync({
      title: t("title"),
      description: t("text"),
      confirmLabel: t("leave"),
      cancelLabel: t("stay"),
      variant: "danger",
    });
  }, [t]);
}
