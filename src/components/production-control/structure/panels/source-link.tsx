"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { useInItemDialog } from "../item-dialog";
import { PpkGuardedLink } from "../item-nav";

const LINK_CLASS =
  "inline-flex items-center gap-1 rounded-lg text-[13.5px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/**
 * Тихая ссылка «Изменить в …» / «Открыть …» на источник данных.
 *
 * - С несохранённым текстом спрашивает «Закрыть без сохранения?» (spec
 *   `ppk-polish-2026-12-05`), когда переход уводит от редактора: в окне пункта —
 *   любая ссылка, на странице пункта — ссылка не на пункт.
 * - Внутри окна ссылка на другой пункт заменяет адрес окна, а не добавляет шаг
 *   истории: крестик (`router.back()`) возвращает на обзор, а не в прошлый пункт.
 * - На странице пункта ссылка на другой пункт открывает его окном поверх
 *   страницы (перехват `@modal/(.)item`): текст остаётся под окном, вопроса нет.
 */
export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  const inDialog = useInItemDialog();
  const toItem = href.startsWith("/production-control/item/");
  const content = (
    <>
      {children}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </>
  );
  if (toItem && !inDialog) {
    return (
      <Link href={href} scroll={false} className={LINK_CLASS}>
        {content}
      </Link>
    );
  }
  return (
    <PpkGuardedLink href={href} replace={toItem} scroll={!toItem} prefetch="auto" className={LINK_CLASS}>
      {content}
    </PpkGuardedLink>
  );
}
