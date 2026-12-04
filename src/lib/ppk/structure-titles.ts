/**
 * Русские названия пунктов структуры ППК для печати и реестра редакций:
 * печатная программа и номера редакций — документ на русском, как остальные
 * PDF раздела. Тексты берутся из словаря `ru.json` (один источник с окнами).
 */
import ru from "@/i18n/messages/ru.json";
import type { PpkSectionKey, PpkStructureSection } from "./structure";

/** Пункт для заголовка печати: стандартный или свой (у своего — всегда своё название). */
type HeadingItem = { id: string; number: string; section: PpkSectionKey; customTitle?: string | null };

const STRUCTURE = ru.productionControl.structure;

/** Название пункта: «Общая информация об организации». */
export function ppkItemTitleRu(id: string): string {
  return (STRUCTURE.items as Record<string, { title: string }>)[id]?.title ?? id;
}

/** Название пункта в печати: своё (своя структура области) или стандартное. */
export function ppkItemDisplayTitleRu(item: Pick<HeadingItem, "id" | "customTitle">): string {
  return item.customTitle || ppkItemTitleRu(item.id);
}

/**
 * Заголовок пункта в печати: «1.1. Общая информация…»; приложение — «Приложение №1 «…»».
 * Номер и раздел — по структуре области, `customTitle` — своё название (spec `ppk-structure-edit-2026-12-04`).
 */
export function ppkItemHeadingRu(item: HeadingItem): string {
  const title = ppkItemDisplayTitleRu(item);
  if (item.section === "appendix") return `${STRUCTURE.appendixNumber.replace("{n}", item.number)} «${title}»`;
  return `${item.number}. ${title}`;
}

/** Заголовок раздела: «1. Первичная информация…»; у приложений номера нет; `customTitle` — своё название. */
export function ppkSectionHeadingRu(section: Pick<PpkStructureSection, "key" | "number"> & { customTitle?: string | null }): string {
  const title = section.customTitle || ((STRUCTURE.sections as Record<string, string>)[section.key] ?? section.key);
  return section.number ? `${section.number}. ${title}` : title;
}
