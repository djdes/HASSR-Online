"use client";

import { useState } from "react";
import { LogOut, Loader2 } from "lucide-react";

import { signOutAndOpen } from "@/lib/sign-out";

/** «Выйти» на экране режима работ — тот же полный выход, что в шапке кабинета. */
export function MaintenanceSignOut({ target = "/login" }: { target?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        signOutAndOpen(target).catch(() => setBusy(false));
      }}
      className="inline-flex items-center gap-1.5 text-[13.5px] text-[#6f7282] underline-offset-2 transition-colors duration-150 hover:text-[#0b1024] hover:underline disabled:opacity-60"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
      Выйти из аккаунта
    </button>
  );
}
