# Frozen specification: Setup Helper for AltStore Classic

Frozen: 2026-12-03, before implementation. Base: origin/master 8434d98a.

User request: «Altstore подготовь и дай инструкцию».

## Scope

Prepare the existing standalone Setup Helper iPhone app for personal installation
through AltStore Classic on Windows, without a paid Apple Developer membership or
a local Mac. AltServer performs personal-account signing on the user's computer.
The delivered IPA must be a real iPhoneOS arm64 build, explicitly unsigned before
AltStore installation. Preserve existing app behavior and App Store signing.

## Acceptance criteria

- AC1: A macOS CI build produces the native Release iPhoneOS arm64 application
  without Apple signing secrets. Its executable is verified as iOS, not Simulator.
- AC2: Packaging validates the executable, bundle identity, minimum iOS version,
  required templates/localizations/privacy resources, ZIP layout and executable
  permissions. It rejects simulator builds and emits an IPA plus SHA-256 manifest.
- AC3: A Russian Windows/iPhone guide covers official downloads, device trust,
  Developer Mode, importing the IPA, seven-day refresh, free-account app limits,
  troubleshooting, and a BLE/TSPL printer test. A portable handoff archive contains
  the IPA, guide and checksums, with no Apple credentials or certificates.
- AC4: Current packaging tests, existing iOS unit/UI tests, root typecheck and
  targeted repository gate pass. A fresh verification pass checks current code
  and the actual downloaded IPA, rather than relying on filenames or old claims.
- AC5: Verified changes are merged into current master through a green squash PR.

## Constraints and non-goals

No Apple account/password collection, no purchase, no TestFlight/App Store upload,
no jailbreak, no third-party distribution certificates, no automatic app install.
Do not change native UI or the main WeSetup app. Preserve unrelated worktrees and
submodule modifications. Actual AltStore signing/installation and printer output
require the user's Windows PC, Apple Account, iPhone and printer; report them as
unverified, not as implementation failure or fabricated success.

## Verification plan

Run Python packaging unit tests including negative simulator/malformed cases;
build/test on GitHub macOS and package the real iphoneos executable; download the
artifact and independently inspect Mach-O platform/architecture, plist/resources,
ZIP entries/modes and hashes. Rerun typecheck and targeted gate on the final diff.
Keep raw logs, evidence.md, evidence.json and any non-PASS problems in this task.
