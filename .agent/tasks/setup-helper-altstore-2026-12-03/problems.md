# Verification findings

## AC1 / AC2 / AC4 — FAIL on 13fb005c, awaiting fixed CI

Run: https://github.com/djdes/HASSR-Online/actions/runs/47033468170

Reproduce: run the current iOS workflow, then package the Release-iphoneos app.
Xcode reports BUILD SUCCEEDED and the 7 native unit + 3 UI tests pass, but
package-altstore.py rejects the generated plist with `Expected iPhone app`.

Expected: UIDeviceFamily [1], matching the frozen iPhone scope and documentation.
Actual: [1, 2]. The downloaded Xcode project defines TARGETED_DEVICE_FAMILY=1 at
project level, but XcodeGen sets its application target default to "1,2", which
overrides that setting. The simulator app plist independently confirms [1, 2].

Affects: mobile/setup-helper-ios/project.yml; strict packaging validation is correct.
Smallest fix: set TARGETED_DEVICE_FAMILY='1' in the SetupHelper target's settings,
not only at project level. Keep the packager's rejection of unexpected iPad support.
Add a regression test for a universal plist and check the target setting locally.

Corrective hint: rerun macOS CI and independently inspect the actual downloaded
device IPA; successful native compilation alone does not establish a valid handoff.
