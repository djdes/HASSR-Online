# Android update offer verification

Verified against master efea45c2. The public release resolved to version 1.3.1, build 8. The update destination is the existing fixed APK URL. No native build or database change is involved.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | PASS | Release parser, channel filters, single in-flight lookup and expiry tests in raw/mobile.txt, actual public metadata in raw/offer.txt |
| AC2 | PASS | Numeric comparisons, build fallback, offline start, reconnect, focus throttling, withdrawn release, browser and iOS controls. Verified hourly visible timer and cleanup in source. |
| AC3 | PASS | Chrome mobile emulation on 320, 390 and 768px. Eight locales, light and dark, target geometry, draft preservation, snooze across restart, expiry and next build. |
| AC4 | PASS | Fresh typecheck and targeted gate passed with 328 tests. Additional mobile checks have overlapping coverage. Git diff whitespace check passed. |

Run `node --import tsx .agent/tasks/android-update-offer-2026-12-18/raw/offer.cjs` with Playwright Chromium or CHROMIUM_PATH. The route reads public GitHub metadata first. The client cases then use a simulated native bridge and controlled metadata in Chrome. The system installer was not exercised on a physical Android device.
