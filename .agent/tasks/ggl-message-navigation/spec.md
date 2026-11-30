# GGL message navigation (frozen)

- AC1: A known closed or unknown PM composer is never offered as an external dialog link. Recheck availability with refresh=1 each time the message dialog opens; errors must not retain an old open status.
- AC2: Catalog navigation uses the supported /searchSites entry point, without the unsupported in_site_name GET query. Label it as catalog navigation and instruct the user to find the domain; do not claim it is a direct site card or that a 404 proves donor removal.
- AC3: Copy and open starts navigation within the click gesture, before waiting for clipboard completion. Copy errors remain visible. No message is sent automatically.
- AC4: Changed UI copy is translated in ru/en/uz and the message contract is regenerated. Focused regression tests, typecheck and targeted gate pass.

Scope: WebmasterMessage component, shared navigation helper, catalog URLs returned by its API. Preserve draft storage and purchasing behavior. No external messages or purchases during verification.
