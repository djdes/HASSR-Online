# ППК → «Нормативные документы»: новый перечень нормативки

Frozen 2026-12-11, before implementation.

Request: «В программе производственного контроля, есть вкладка нормативные документы … нужно заменить старую на новую что прислал нормативку» (attached `Нормативка.docx`, 9 sections, ~75 documents).

Interpretation: the selectable catalog `src/lib/ppk/norm-catalog.ts` (shared by ППК, «Пришла проверка», inspector portal, PPK PDF and starter packs) is replaced by the list from the document, verbatim titles, grouped by the document's section headings. Saved selections of organisations must survive.

## Acceptance criteria

- AC1: The catalog contains exactly the documents of the attached file in its order, with its titles (trailing full stop dropped), each tagged with one of the 9 section groups; the old list (СанПиН 2.1.3678-20, СП 2.4.3648-20, old ГОСТ Р 51705.1 title) is gone.
- AC2: The tab shows the catalog under the section headings; headings come from `productionControl.norms.groups.*` in ru/en/uz, `i18n:types` regenerated.
- AC3: Ids of documents that remain keep their old id. Saved records with retired ids still parse: `sanpin-3678` → `sp-4284` (its successor СП 2.1.4284-26), `sp-3648` dropped; unknown ids are still rejected. Max selected raised so that every catalog document can be marked.
- AC4: Sphere starter packs reference only catalog ids (3678 → 4284, 3648 removed). «Рекомендуемые» keeps the previous 10 core documents plus 52-ФЗ-adjacent catering basics from the new list (ЗоЗПП, ПП 1515, приказы 229 и 90н).
- AC5: Tests updated/added for catalog composition, groups, legacy-id migration; `npm run typecheck`, `npm run test:changed`, eslint on changed files pass. evidence.md/evidence.json written; PR merged to master per AGENTS.md.
