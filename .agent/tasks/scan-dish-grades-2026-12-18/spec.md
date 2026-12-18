# Tablet scanning and journal corrections

Frozen before implementation on 2026-12-18.

- AC1. Improve camera detail and focus for the app's Android scanner and web fallback, including offline use. Retain camera fallback, QR vs barcode support, cancellation and permission handling. Exercise scanner configurations and build/test Android. Optical results require a physical camera.
- AC2. In finished product review an authorized dish editor or manager on the commission can replace a dish while retaining the time and assessment controls. Server enforces permissions, validates names and records the corrected dish. Do not grant deletion, other editors' fields or signing rights to additional users.
- AC3. In both commission journals a second press clears the pending rating. Cleared rows are excluded from signing, counts and comment validation. Support selecting another rating. Apply to shared segmented journal choices and offline equivalents, preserving required-field validation and existing signatures.
- AC4. Add regression coverage and rerun typecheck, targeted gate, Android tests and applicable UI interaction checks. No database changes.
