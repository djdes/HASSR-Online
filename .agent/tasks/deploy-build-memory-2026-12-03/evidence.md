# Production build memory recovery evidence

AC1 PASS: only the production Next.js build heap changes from 12288 to 16384 MB; existing NODE_OPTIONS, isolated builds, gates and rollback remain. AC2 PASS: current typecheck and targeted gate exited 0; explicit deployment regressions passed 22/22, no skips. AC3 pending: a green PR and successful production build/live health are required. See raw/checks.json.
