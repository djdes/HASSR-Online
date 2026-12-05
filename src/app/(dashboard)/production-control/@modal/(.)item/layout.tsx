import type { ReactNode } from "react";
import { PpkItemDialogShell } from "@/components/production-control/structure/item-dialog";

/**
 * Оболочка окна пункта — одна на все пункты (spec `ppk-improvements-2026-12-05`):
 * при листании пунктов (`[id]`) окно остаётся открытым и не проигрывает
 * анимацию открытия заново, меняется только шапка и содержимое.
 */
export default function ItemModalShellLayout({ children }: { children: ReactNode }) {
  return <PpkItemDialogShell>{children}</PpkItemDialogShell>;
}
