# Problems — fresh verification of the role fixes (2026-12-17)

A fresh review of the uncommitted diff (3 lenses: regressions, bypasses, spec + tests) with
one adversarial verifier per lens. Verdicts below are the verifiers', against the code at
that time. Every confirmed item is fixed with the smallest change and re-verified (unit
tests + live HTTP checks marked «recheck» in `raw/verify-fixes.cjs`).

## Confirmed and fixed

| # | Sev | Problem | Fix |
|---|-----|---------|-----|
| H1 | high | `DELETE /api/staff/[id]` (the staff page's «Удалить») had no rank check: a head chef hard-deleted a manager, a manager the account owner (cascades to the Account). | `staffTargetRefusal(…, "deactivate")` after the self check. |
| H2 | high | `PATCH /api/staff/[id] {qrPin}` (PIN field of the card) set a manager's / the owner's PIN → kiosk session as that person. | `staffTargetRefusal(…, qrPin ? "access" : "edit")`. |
| H3 / H10 | medium / low | `PUT /api/users/[id]` counted a role, position, «Разрешение менять настройки» or phone change of the account owner as `edit`: another manager demoted the owner to head chef or changed the phone used for Telegram sign-in. | These changes (only when the value really changes) count as `deactivate` (owner-only). Existing test updated: a second manager now gets 403; ROOT still hits the «нельзя убрать из руководства» rule. |
| H5 / F2 | high | AC4 regression: a non-management employee given master-cabinet access (`grantCabinetAccess` allows any employee) got an endless redirect loop. | Session callback: the home-role gate does not apply to `kind = "directory"` organizations. |
| H6 | medium | `DELETE /api/staff/schedules/dismissals/[id]` (undo dismissal) brought a manager back without a rank check. | `staffTargetRefusal(…, "deactivate")`. |
| H7 | low | Head chef changed a manager's points via `POST /api/staff/[id]/point-assignments` and `PUT /api/settings/buildings/[id]/staff`. | `edit` rank check in both (building route checks only people whose point changes). |
| H8 | low | Approving a QR PIN request (`POST /api/staff/pin-requests/[id]`) set a manager's PIN. | `access` rank check before an approval. |
| F1 | high | Control-group manager stuck behind the non-closable «Мы обновили условия» modal: `/api/legal/accept` was refused. | Allowlisted (own consent). |
| F3 | medium | Blocking «choose a plan» gate shown to control-group managers whose every action is refused. | `loadBillingView`: control group gets the staff notice, like observers. |
| F4 | low | Control group could not save its own phone (`/api/users/me/phone`). | Allowlisted. |
| F5 | medium | Control group could not acknowledge HACCP policy / PPK documents and stayed on the pending list. | `/api/acknowledgements` allowlisted (own read receipt). |
| F6 | medium | Shared tablet: a control-group member could not sign out, idle lock never returned the tablet. | `/api/kiosk/heartbeat`, `/api/kiosk/lock` allowlisted. |
| F7 | low | Public forms, KB question, colleague's QR sign-in, print job, AI period report refused while a control-group cookie is present. | `/api/public`, `/api/kb/ask`, `/api/q/login`, `/api/print/jobs`, `/api/ai/period-report` allowlisted (routes keep their own checks). |
| F8 | low | Join QR made by a partner (edit level) or a platform admin in the client cabinet gave head chef instead of manager. | Join route treats them as manager-grantors (live partner link with `edit`, or `canEnterClientCabinetsAsUser`). |
| F9 / S-F4 | low | A restored / reactivated person stayed «blocked» in the session cache for up to 60 s. | Blocked entries are not cached (`shouldCacheSessionEntry`). |
| S-F2 | medium | The `/join/[token]` page still offered every management position (only the API was filtered). | Page passes `joinablePositions(...)` to the form. |
| S-F3 | medium | `joinRoleFor` let a head chef with «Разрешение менять настройки» mint a manager. | The flag lifts only non-management roles, as in the session. |
| S-F5 | low (refuted as out of scope, done anyway) | The staff page showed a generic error for the new refusals. | Refusal texts mapped to `staffManagement.dialogs.api.staffTarget*` in ru/en/uz, `npm run i18n:types`. |

## Refuted / left open

- H4 — personal REST/MCP API keys still act as management in a member organization after the
  key owner is demoted at home (`src/lib/public-api/auth.ts`). Real, pre-existing, outside AC4
  (session callback only). Open question for the owner.
- H9 — MAX bot treats membership as management regardless of the home role
  (`src/lib/max/service.ts`). Pre-existing, outside the spec (bot menus out of scope). Open.
- Control group with a manager role still sees management menu items, the «Завершите
  регистрацию» banner and similar UI whose actions are refused (screenshot
  `raw/shots-user/control_manager--hygieneDoc.png`). Part of the preset-vs-role split-brain
  open question.
