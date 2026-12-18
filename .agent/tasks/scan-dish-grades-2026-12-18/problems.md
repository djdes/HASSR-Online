# Verification notes

- The Windows command shell could not parse the POSIX npm prepare hook. Dependencies installed and prepare passed under Git Bash. Added Git Bash to the verification process PATH for the gate.
- Two Gradle invocations shared the same generated resource directory. One failed while hashing a missing incremental file in setup-helper. Run subsequent Android checks serially.
- Release checks caught the missing 1.3.1 listing. Updated the release notes and regenerated the JSON.
- The cached Chromium installation disappeared between test runs. Use an installed browser or the matching Playwright build for verification.
- The first typecheck started at 17:02:41 while npm was extracting Next.js declarations. The missing navigation.d.ts and server.d.ts appeared at 17:03:11 and 17:03:28. Reran the normal typecheck after installation instead of adding local declaration stubs.
