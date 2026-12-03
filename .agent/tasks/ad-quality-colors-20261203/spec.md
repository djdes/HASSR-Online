# Frozen scope: meaningful ad-analysis colours

- AC1: Technical Direct checks, overall scores/verdicts, full-post metrics and findings show semantic green/good, red/bad and amber/recommendation colours. Failed binary checks stay visibly coloured rather than displaying an empty neutral bar. Keep text/icons so meaning does not rely on colour alone.
- AC2: Spam is an inverse metric: <40 good, 40–69 warning, >=70 bad, matching the engine. Positive metrics: >=80 good, 60–79 warning, <60 bad. Missing blocking Direct inputs are red regardless of the total score; failed recommendations are amber.
- AC3: Use existing success/error theme tokens and a scoped amber token for light/dark themes. Translate the short status legend in ru/en/uz, regenerate catalogs, verify decision boundaries and run current typecheck/targeted checks. Continue delivery through the existing PR into master; do not activate paid ads.
