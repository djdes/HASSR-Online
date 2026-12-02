# Setup Helper iOS implementation — frozen 2026-12-02

## Request
«Разработай ios версию подпиши ipa и скинь все». Previous scope: only Setup Helper, Apple App Store; not the main WeSetup app or Android binaries.

## Implementation scope
A standalone native SwiftUI iPhone app in `mobile/setup-helper-ios`, minimum iOS 17,
bundle ID `ru.wesetup.helper`, initial iOS version 1.0.0. Offline, no accounts,
backend, ads, analytics, Firebase, payments or automatic updates. Reuse all 12
existing JSON label templates and brand vector. Do not modify the Android product.
Use the project single accent and native adaptive surfaces. Native UI localizations
are ru/en/uz resources; root web dictionaries are not used by this standalone app.

## Acceptance criteria
- AC1: Reproducible Xcode project generation, iPhone simulator build, meaningful core tests and UI smoke tests succeed in macOS CI for the actual current commit.
- AC2: All existing templates load offline; typed fields, required/max-length validation, profile defaults, duration/date arithmetic, Cyrillic layout and preview produce the same monochrome pixels used for TSPL printing.
- AC3: Local history, profile/settings and custom/edited templates persist atomically; editor supports element text/geometry/style, adding/removing elements, fields, copying, reset and undo. Errors are visible; destructive actions require confirmation.
- AC4: CoreBluetooth BLE scanning/connection, known printer-service selection, permission/offline/disconnect handling, bounded write chunks, backpressure, write acknowledgement and timeouts are implemented. Print UI never reports physical print success merely from data queueing. Actual hardware compatibility remains unverified until real iPhone/printer evidence exists.
- AC5: Accessible native adaptive UI works in light/dark themes and large text. Visible app strings are localized in ru/en/uz, with explicit localized template labels. No auth, unrelated app UI or Android runtime assumptions.
- AC6: Real Apple Distribution signing path produces a verifiably signed App Store IPA with matching bundle/version/build, provisioning identity and SHA-256 manifest. Only genuine supplied Apple signing materials may be used. Missing signing material leaves this criterion UNKNOWN and release BLOCKED; never substitute an unsigned/simulator artifact.
- AC7: Deliver separate source and Apple publication-material ZIPs, current iOS screenshots where obtainable, documentation, accurate privacy policy scope and a ranked release audit. No private keys, passwords, dependencies or Android binaries in handoff archives.
- AC8: Fresh current-code verification, evidence.md/evidence.json/raw artifacts, problems.md for non-PASS criteria, required repo checks, and conflict-free delivery through a green PR to master. No store upload/submission/publication.

## Verification plan
Unit tests: template decoding/validation, expressions/time zones/durations, bitmap bit polarity and TSPL bytes, settings bounds, BLE queue/backpressure model, persistence and history. UI tests: templates to composer to editor, persistence, history/settings and permission-free startup; capture real simulator screens in light/dark. CI macOS runner supplies Xcode; no linked Mac is available locally. Windows runs static/source checks and repository gates. Run signed workflow only with genuine Apple signing inputs. Record physical printer and Apple account limitations explicitly.

## Non-goals
Classic Bluetooth SPP/MFi transport without manufacturer protocol authorization,
cloud synchronization, arbitrary printer guarantees, web-app changes beyond helper
privacy scope, Android redesign and store submission. Real printer access cannot be
invented. No subagents requested; implementation and fresh verification are local plus CI.
