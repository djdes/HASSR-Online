# Verification problems

- Production master build at e728f57 exhausted the configured 12288 MB heap at roughly 12006 MB. The application stayed on its previous successful build. Increase the isolated build heap to 16384 MB; verify the actual rollout before claiming AC3 PASS.
- Initial #417 has no matching automatic CI because path filters omit deployment workflow changes. Added a PR-only workflow executing the existing 22 deployment regressions, and strengthened the memory floor to reject the empirically failing 12 GB cap. No tests were removed or skipped.
