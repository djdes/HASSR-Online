"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { ANDROID_APK_URL, APP_BUNDLE_ID } from "@/lib/app-links";
import {
  isAndroidRelease, newerAndroidRelease, reminderKey, reminderPending,
  UPDATE_REMINDER_MS, type AndroidRelease,
} from "@/lib/android-update";
import { parseMobileAppUserAgent } from "@/lib/mobile-app";
import { getNativeBridge } from "@/lib/native-bridge";

const CHECK_INTERVAL = 60 * 60_000;
const RESUME_INTERVAL = 5 * 60_000;

async function installedVersion(fallback: string) {
  const info = await getNativeBridge()?.call<{ id: string; version: string; build: string }>("App", "getInfo").catch(() => undefined);
  const native = { version: info?.version, build: Number(info?.build) };
  return info?.id === APP_BUNDLE_ID && isAndroidRelease(native) ? native : { version: fallback };
}

function deferred(release: AndroidRelease) {
  try {
    return reminderPending(Number(localStorage.getItem(reminderKey(release))), Date.now());
  } catch {
    return false;
  }
}

export function AndroidUpdateOffer() {
  const t = useTranslations("miniAppUpdates.android");
  const [offer, setOffer] = useState<AndroidRelease | null>(null);

  useEffect(() => {
    const app = parseMobileAppUserAgent(navigator.userAgent);
    if (app?.platform !== "android") return;

    const installed = installedVersion(app.version);
    let stopped = false;
    let pending = false;
    let nextCheck = 0;
    async function check() {
      if (pending || document.hidden || !navigator.onLine || Date.now() < nextCheck) return;
      pending = true;
      nextCheck = Date.now() + RESUME_INTERVAL;
      try {
        const response = await fetch("/api/mobile/android-release", {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        const release: unknown = response.ok ? (await response.json()).release : null;
        const current = await installed;
        if (stopped) return;
        setOffer(navigator.onLine && isAndroidRelease(release) && newerAndroidRelease(current, release)
          && !deferred(release) ? release : null);
      } catch {
        // Checking for an APK must never prevent offline work.
        if (!stopped) setOffer(null);
      } finally {
        pending = false;
      }
    }
    function reconnect() {
      nextCheck = 0;
      void check();
    }
    function offline() {
      setOffer(null);
    }
    void check();
    const timer = window.setInterval(check, CHECK_INTERVAL);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", offline);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", offline);
    };
  }, []);

  if (!offer) return null;
  const title = t("title", { version: offer.version, build: String(offer.build) });
  return (
    <section
      className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--mini-surface-1)] p-4 text-[var(--mini-text)]"
      aria-label={title}
      data-testid="android-update-offer"
    >
      <div className="min-w-0 flex-[1_1_17rem]">
        <h2 className="text-[17px] font-semibold leading-snug">{title}</h2>
        <p className="mt-1 text-[15px] leading-snug text-[var(--mini-text-secondary)]">{t("hint")}</p>
      </div>
      <div className="flex min-w-0 flex-[1_1_15rem] gap-2">
        <a
          className="mini-press inline-flex min-h-12 flex-[1.4] items-center justify-center gap-2 rounded-xl bg-[#5566f6] px-2 py-2 text-center text-[16px] font-semibold leading-tight text-white"
          href={ANDROID_APK_URL}
          rel="noopener noreferrer"
        >
          <Download className="size-5 shrink-0" aria-hidden />
          {t("update")}
        </a>
        <button
          type="button"
          className="mini-press min-h-12 flex-1 rounded-xl bg-[var(--mini-surface-2)] px-2 py-2 text-[16px] font-semibold leading-tight"
          onClick={() => {
            try {
              localStorage.setItem(reminderKey(offer), String(Date.now() + UPDATE_REMINDER_MS));
            } catch {
              // The current offer can still be closed when storage is disabled.
            }
            setOffer(null);
          }}
        >
          {t("later")}
        </button>
      </div>
    </section>
  );
}
