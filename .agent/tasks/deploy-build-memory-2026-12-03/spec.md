# Production build memory recovery — frozen specification

Evidence: master e728f57 production build failed at 12006 MB heap with `Reached heap limit` under a 12288 MB Node limit. Server has 61 GB RAM and 32 GB available after the failed build. The previous application remains live.

- AC1: Increase only the production Next.js build heap allowance to 16384 MB in the master deploy workflow; preserve its isolated build directory, existing gate, verification and rollback behavior.
- AC2: Existing deployment regression tests, current typecheck and targeted gate pass. No tests or baselines are skipped.
- AC3: Deliver through a green conflict-free PR merged into current master; verify that the new build and live health complete successfully. Store current evidence and raw results here.

No application behavior, schema, CI TypeScript heap or unrelated manual deployment changes.
