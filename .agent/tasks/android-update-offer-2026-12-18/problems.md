# Verification findings

- The initial locale normalization check found stale catalog files after Windows checkout. Rebuilt with npm run i18n:locales. Only intended additional translations differ in Git.
- The next gate detected encoding damage in the five extra locales after sending JSON through a legacy PowerShell pipe. Rewrote these strings with explicit UTF-8. Repeated all four extra-locales tests successfully, including normalization and full catalog validation.
- The first dark-mode screenshot captured the color transition. The final UI harness requests reduced motion and waits for the theme to settle before capture.
- The translation contract requires a string for the build placeholder. Format the number once in the localized heading and reuse it for the accessible name. Version comparison still uses numeric build values.
