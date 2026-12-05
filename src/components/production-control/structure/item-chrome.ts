import { getTranslations } from "next-intl/server";
import { requireAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { ppkBlock, ppkBlockHref } from "@/lib/ppk/registry";
import { ppkScopeAllowed } from "@/lib/ppk/scope";
import { ppkReadScopeForSession } from "@/lib/ppk/scope.server";
import type { PpkStructureItem } from "@/lib/ppk/structure";
import { resolvedPpkItem, type ResolvedCustomPpkItem, type ResolvedPpkStructure } from "@/lib/ppk/structure-layout";
import { loadPpkStructure } from "@/lib/ppk/structure-layout.server";

/** Шапка пункта: номер как в документе, название, откуда данные и ссылка на раздел. */
export type PpkItemChrome = {
  /** Номер по структуре области; у удалённого из программы пункта — пусто. */
  number: string;
  title: string;
  source: string;
  /** Страница блока раздела с тем же содержанием («Открыть раздел»). */
  sectionHref: string | null;
  sectionLabel: string;
  /** Пункт удалён из программы (своя структура области). */
  hidden: boolean;
};

/**
 * Шапка по структуре области (spec `ppk-structure-edit-2026-12-04`): номер и
 * своё название — как на обзоре; без структуры — стандартные.
 */
export async function ppkItemChrome(item: PpkStructureItem, structure: ResolvedPpkStructure | null = null): Promise<PpkItemChrome> {
  const t = await getTranslations("productionControl.structure");
  const resolved = structure ? resolvedPpkItem(structure, item.id) : null;
  const shown = resolved?.item ?? item;
  const hidden = resolved?.hidden ?? false;
  return {
    number: hidden ? "" : shown.section === "appendix" ? t("appendixNumber", { n: shown.number }) : shown.number,
    title: resolved?.item.customTitle || t(`items.${item.id}.title`),
    source: t(`items.${item.id}.source`),
    sectionHref: item.block ? ppkBlockHref(ppkBlock(item.block)) : null,
    sectionLabel: t("openSection"),
    hidden,
  };
}

/**
 * Шапка своего пункта (spec `ppk-custom-items-2026-12-04`): номер по структуре
 * области, своё название, «Свой пункт программы»; ссылки на раздел нет.
 */
export async function ppkCustomItemChrome(found: { item: ResolvedCustomPpkItem; hidden: boolean }): Promise<PpkItemChrome> {
  const t = await getTranslations("productionControl.structure");
  const { item, hidden } = found;
  return {
    number: hidden ? "" : item.section === "appendix" ? t("appendixNumber", { n: item.number }) : item.number,
    title: item.customTitle,
    source: t("customSource"),
    sectionHref: null,
    sectionLabel: t("openSection"),
    hidden,
  };
}

/**
 * Структура области зрителя для шапки окна пункта: окно открывается раньше
 * своего содержимого, поэтому права здесь не роняют запрос — без доступа к
 * разделу структура стандартная, а «Нет доступа» покажет содержимое окна.
 * Область — только для чтения: первое копирование ППК точки делает страница.
 */
export async function ppkViewerStructure(): Promise<ResolvedPpkStructure | null> {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) return null;
  const scope = await ppkReadScopeForSession(session);
  return ppkScopeAllowed(session, scope) ? loadPpkStructure(scope) : null;
}
