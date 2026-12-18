# Android APK update offer

Frozen on efea45c2 before implementation. The active channel is the Android APK published on the site. No new native binary is needed. No automatic install, forced navigation, user tracking or changes to the existing mandatory minimum version gate.

- AC1. Resolve the real public signed-channel release and ignore drafts, prereleases, test releases, broken metadata and missing assets. Bound requests, deduplicate concurrent callers and cache results on the server. Use the existing fixed APK destination.
- AC2. Check on Android app launch, resume and reconnection, with throttling and periodic visible checks on a long-running tablet. Compare versions numerically and use the native build number when possible. Keep offline work possible. Browser, Telegram and iOS must not receive the APK offer.
- AC3. Show a responsive inline offer in the shared shell without blocking entry or replacing unsaved data. An explicit action opens the APK link. Defer for 24 hours per release. Translate in ru, en, uz. Preserve the existing website update flow.
- AC4. Verify with release and comparison tests, live public metadata, UI lifecycle checks, typecheck and targeted gate. Publish via master.
