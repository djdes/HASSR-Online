# Нормативка: поиск, пояснения, связь с журналами, устаревшие ссылки на сайте

Frozen 2026-12-11, before implementation. Owner: «сделай 3,4, 6,7 и в прод» (items of the proposal after PR #518).

## Acceptance criteria

- AC1 (п.3, удобство списка): the catalog in «Нормативные документы» has a search field (matches title, note and number, case-insensitive, «ё»=«е»), collapsible sections with a «отмечено N из M» counter, and a «Только отмеченные» filter; an empty search result shows a message. All new UI strings in ru/en/uz, `i18n:types` regenerated.
- AC2 (п.4, название и пояснение): each catalog document has a short `title` and optional `note` (applicability remarks such as «в применимой части», articles of 52-ФЗ, «принятый решением…»). The tab shows the note in smaller muted text under the title. PDF of the ППК, «Пришла проверка»/inspector portal and starter flows keep the full wording: `fullNormTitle(doc)` reproduces the owner's text exactly (test against the frozen list in raw/).
- AC3 (п.7, связь с журналами): a curated map norm id → journal template codes; every code exists in the seeded templates and every sphere rule `law` that names a catalog document is reflected in the map (test). The tab shows, under each document, links to the organisation's enabled journals that rely on it (point scope respected); documents without enabled linked journals show nothing.
- AC4 (п.6, устаревшие ссылки): user-facing site/app text that presents a replaced document as current is updated: СанПиН/СП 2.1.3678-20 → СП 2.1.4284-26; СП 2.4.3648-20 → СП 2.4.4283-26; СП 2.3.6.3668-20 → СП 2.3.6.4281-26; ГОСТ Р 51705.1-2001 → ГОСТ Р 51705.1-2024 (clause numbers of the 2001 edition removed, not guessed); СанПиН 2.3/2.4.3590-20 named as current → 2.3/2.4.4282-26, including journal covers (appendices 1–5 confirmed identical, see .agent/tasks/sanpin-4282-refs-2026-09). Historical mentions («заменил 3590-20», «до 1 сентября 2026…») stay. ru/en/uz (+translated locales where the same string exists) together. Before/after grep recorded in raw/.
- AC5: typecheck, test:gate, eslint on changed files pass; render check of the tab; evidence.md/evidence.json; PR squash-merged to master; deploy run green.

Out of scope: docs/ (historical plans/specs), clause-number research for new documents, inspector-portal snapshot shape.
