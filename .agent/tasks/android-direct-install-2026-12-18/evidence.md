# Site APK 1.3.2 (9) — pre-merge verification

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | PASS | Both debug variants assembled. The merged release manifest with -PsiteApk=true includes REQUEST_INSTALL_PACKAGES. Default APK inspection with aapt2 found no such permission and the default Java output had no ApkUpdatePlugin.class. See raw/native.txt and raw/store.txt. |
| AC2 | PASS | Five Robolectric tests cover the installer intent and read grant, URL allowlist, corrupt or oversized streams, wrong signers, builds and packages on API 24 and 36. DownloadProbe.java exercised the downloader against the real 1.3.1 file. SHA-256 matched GitHub and apksigner verified the prior signing certificate (raw/verified.txt). |
| AC3 | PASS | Code inspection of settings callback and resume. Simulated native bridge under Chromium checked legacy link, progress, denial and retry, listener cleanup, unchanged URL and draft, eight locales and non-Android clients. See raw/direct.cjs and raw/ui.txt. No physical device installation was performed. |
| AC4 | Local checks PASS, publication pending merge | Release tests 14/14, typecheck, targeted gate 328/328, diff check. See raw/mobile.txt, raw/typecheck.txt and raw/gate.txt. After merge check the public API, APK version/name, digest and certificate continuity against raw/verified.txt. |

Run the UI check with node --import tsx and CHROMIUM_PATH. Run Android checks with JDK 21 from mobile/android using gradlew :app:assembleDebug :app:testDebugUnitTest --tests ru.wesetup.app.SiteApkTest -PsiteApk=true -PversionCode=9.
