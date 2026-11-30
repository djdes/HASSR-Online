# Evidence

- AC1: `WebmasterMessage` checks `refresh=1` on each open, resets old availability, checks response.ok, and offers the composer only when `gglPersonalMessageUrl` returns a confirmed open URL. Regression tests cover closed, unknown and invalid IDs.
- AC2: Component and message API use the catalog entry point `/searchSites`. The previous query-based address is removed; translated label and hint describe catalog search, not a direct card. The repository's GGL client and learned configuration also use `/searchSites` as the catalog entry point. No authenticated external browser verification was performed.
- AC3: `raw/navigation-tests.log` verifies navigation starts before clipboard completion, still occurs on clipboard errors and skips clipboard for empty drafts. No send or purchasing operation was performed.
- AC4: ru/en/uz updated together, i18n:types regenerated the contract. Shared final checks are in `../similarweb-tab-cache/raw/typecheck-final.log` and `../similarweb-tab-cache/raw/test-gate-fresh.log`.

Current code reviewed against the frozen spec. A private composer may still be unavailable in a user's separate GGL browser session; the hint states browser sign-in is required.
