# Verification of scanning and journal corrections

The scanner requests 1920 × 1080 with fallback. The Android scanner starts center metering when the preview streams and releases it after two seconds. The web scanner requests continuous focus and uses the full preview. Optical focus and recognition speed on the reported tablet have not been measured.

Dish corrections require management or the existing dish-edit permission. The signing transaction checks the original name before updating the row and recording its new signature snapshot. Clearing a pending assessment leaves previously signed data intact.

| Criterion | Check | Result |
|---|---|---|
| AC1 | Synthetic off-center QR through html5-qrcode in Chromium, CameraX selector, native session and overlay tests. Debug APK verified with aapt as 1.3.1 build 8 | PASS |
| AC2 | Rendered form, submitted fields, signature transaction with mocked storage, denied and stale writes | PASS |
| AC3 | Touch tests in both commission journals, common QR choices, offline journal and fryer. Required fields, switching and counters | PASS |
| AC4 | Typecheck passed after dependency installation. Fresh targeted gate 170/170, release checks 14/14, additional regression run 131/131 with overlapping coverage | PASS |

Verified against master 67614bd4. The raw folder contains the command results and interaction scripts. Android verification ran after Capacitor sync with Gradle tasks `:app:testDebugUnitTest --tests 'ru.wesetup.app.Qr*' :app:assembleDebug -PversionCode=8`. The two Android suite counts and APK metadata are in `raw/android.txt`. No production writes or physical devices were used for testing.

Run the browser check with `node --import tsx .agent/tasks/scan-dish-grades-2026-12-18/raw/interactions.cjs` and an installed Playwright Chromium or CHROMIUM_PATH. Run the signing check with the same command using `signing.cjs`. Neither requires a live account or database.
