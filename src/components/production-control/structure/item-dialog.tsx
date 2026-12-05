"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirmPpkLeave } from "./unsaved-guard";

/** Внутри окна пункта (а не на отдельной странице пункта) — для ссылок между пунктами. */
const ItemDialogContext = createContext(false);

export function useInItemDialog(): boolean {
  return useContext(ItemDialogContext);
}

/** Сколько ждём анимацию закрытия окна, прежде чем вернуть адрес обзора. */
const CLOSE_ANIMATION_MS = 160;

/**
 * Окно пункта структуры ППК поверх обзора — стандартный `Dialog`: на ПК по
 * центру, на телефоне шторка снизу (свайп вниз, крестик, фон, Esc). Окно —
 * это адрес `/production-control/item/<id>`, поэтому закрыть его — вернуться
 * по истории: «Назад» браузера и крестик ведут себя одинаково.
 *
 * Оболочка общая для всех пунктов (`@modal/(.)item/layout.tsx`, spec
 * `ppk-improvements-2026-12-05`): при листании меняется только содержимое —
 * окно не закрывается и не открывается заново, прокрутка — в начало. С
 * несохранённым текстом закрытие спрашивает «Закрыть без сохранения?».
 */
export function PpkItemDialogShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const confirmLeave = useConfirmPpkLeave();
  const [open, setOpen] = useState(true);
  const closing = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const shownPath = useRef(pathname);

  // Другой пункт в том же окне — с начала.
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    content.current?.scrollTo({ top: 0 });
  }, [pathname]);

  const close = useCallback(async () => {
    if (closing.current) return;
    if (!(await confirmLeave()) || closing.current) return;
    closing.current = true;
    setOpen(false);
    window.setTimeout(() => router.back(), CLOSE_ANIMATION_MS);
  }, [confirmLeave, router]);

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : void close())}>
      <DialogContent
        ref={content}
        data-ppk-item-dialog
        className="sm:max-w-[920px] sm:rounded-3xl"
        // Первым фокусом — окно, а не первое поле: на телефоне иначе сразу выезжает клавиатура.
        onOpenAutoFocus={(event) => event.preventDefault()}
        // После закрытия фокус ставит обзор — на пункт, открытый последним.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <ItemDialogContext.Provider value={true}>{children}</ItemDialogContext.Provider>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Шапка окна пункта: раздел, номер и название, откуда данные, строка действий.
 *
 * Закреплены (липкий `DialogHeader`) только раздел и название, на телефоне
 * раздел — в одну строку с многоточием. Откуда данные, статус, ссылки и
 * листание идут следом обычным блоком и уезжают вместе с содержимым (spec
 * `ppk-polish-2026-12-05`): на телефоне общая шапка занимала половину
 * шторки, и с клавиатурой тексту почти не оставалось места.
 */
export function PpkItemDialogHeader({
  title,
  number,
  description,
  sectionTitle,
  aside,
}: {
  title: string;
  /** Номер пункта как в документе («1.1», «Приложение № 2»); у удалённого из программы — пусто. */
  number: string;
  /** Откуда берутся данные пункта. */
  description: string;
  /** Раздел пункта («2. План ХАССП»). */
  sectionTitle?: string | null;
  /** Строка под заголовком: статус, «Открыть раздел», ссылка, листание. */
  aside?: ReactNode;
}) {
  return (
    <>
      {/* pb-1 здесь и -mt-4 у блока ниже (снимает отступ сетки окна): описание
          прямо под названием, как в прежней общей шапке. */}
      <DialogHeader className="gap-1 text-left [.p-6_&]:pb-1">
        {sectionTitle ? (
          // pr-6: первая строка не заходит под крестик окна (на телефоне он 48×48).
          // line-clamp, а не truncate: строка без переносов растягивала колонку
          // окна на всю длину названия, и содержимое уезжало за экран.
          <p className="pr-6 text-[12.5px] font-medium text-[#6f7282] max-sm:line-clamp-1" data-ppk-item-section>
            {sectionTitle}
          </p>
        ) : null}
        <DialogTitle className="flex items-baseline gap-2.5 text-[19px] leading-snug font-semibold tracking-[-0.01em] text-[#0b1024]">
          {number ? <span className="shrink-0 tabular-nums text-[#5566f6]">{number}</span> : null}
          <span className="min-w-0">{title}</span>
        </DialogTitle>
      </DialogHeader>
      <div className="-mt-4 flex min-w-0 flex-col gap-1 pb-3" data-ppk-item-header-more>
        <DialogDescription className="text-[13.5px] leading-[1.5] text-[#6f7282]">{description}</DialogDescription>
        {aside ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">{aside}</div> : null}
      </div>
    </>
  );
}
