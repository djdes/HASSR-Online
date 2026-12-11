# Evidence — ppk-norms-catalog-2026-12-11

- AC1 PASS: `src/lib/ppk/norm-catalog.ts` generated from `Нормативка.docx` (raw/catalog-generated.txt): 71 documents, 9 groups, document order; old СанПиН 2.1.3678-20 / СП 2.4.3648-20 removed (norm-catalog.test.ts).
- AC2 PASS: NormsClient renders 9 section headings and 71 checkboxes (raw/render-check.txt); `productionControl.norms.groups.*` in ru/en/uz, message-contract regenerated.
- AC3 PASS: kept ids unchanged; `migrateNormIds` + schema transform: `sanpin-3678`→`sp-4284`, `sp-3648` dropped, unknown ids rejected, max 150 (records.test.ts).
- AC4 PASS: sphere packs use catalog ids only (starter-packs.test.ts); recommended = 14.
- AC5 PASS: `npm run typecheck` ok; `test:changed` escalated to full: pass=9053 fail=0 (raw/typecheck-tests-eslint.txt, raw/pre-commit.txt); eslint clean; fresh focused rerun (raw/verify-focused.txt).
