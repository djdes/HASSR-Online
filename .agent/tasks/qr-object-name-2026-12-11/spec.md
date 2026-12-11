# Spec — object name wherever a QR is printed (2026-12-11, frozen)

Owner (screenshot of «Лист для проверяющих»): «в проверяющих и тд пропало название объекта, просто добавь
везде где QR чтобы было понятно всё. Ничего другого не убирай».

Cause: #479 (2026-12-10) replaced the line «Точка: …» on the inspector sheet with the object address.

Rule for the object of a QR (one pure helper, office is not an object):
- QR bound to a point (or a journal of some points) → the point name(s): «наименование для журналов», else name;
- QR of the whole organization → its only object; several objects → «Все объекты организации»;
- no objects → no line (the organization in the header is the object).

## Acceptance criteria

- AC1 Inspector sheet `/inspector-sheet/[id]`: line «Объект: …» (bold, above «Адрес местонахождения объекта»)
  by the rule. Logo, names, requisites, legal address, object address, QR and texts stay unchanged.
- AC2 «Пришла проверка» full-screen QR: under the organization name the object by the rule (today only for a
  point QR; the scope pill and everything else unchanged). Texts in ru/en/uz.
- AC3 QR of an own journal (window «QR-код» → «Печать»): under the journal title the organization and
  «Объект: …» / «Объекты: …» (the journal's points; none → rule). Texts in ru/en/uz.
- AC4 Certificate PDF (`/api/certificate`): under the organization «Объект: …» by the rule for the QR printed on it.
- AC5 Nothing removed elsewhere; posters, labels, badge sign and the inspector portal already print the object and
  stay as they are. Unit tests for the rule; typecheck, ESLint, targeted tests.
