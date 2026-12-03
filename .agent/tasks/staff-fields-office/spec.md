# Staff fields and workplace consistency
Frozen before implementation.
AC1: Shared CSS keeps native selects with legacy floating labels readable, with balanced value spacing and labels above the control; applies across forms/themes without changing plain selects, grid cells or shared framed controls.
AC2: Shared employee workplace selector offers only real objects and All objects; retains a usable selector with exactly one real object. Office is not offered as an object, and collapsed lists/counts count only real objects.
AC3: Existing administrative office assignments remain unchanged until an explicit selection. Picking an object removes office/stale ids; no hidden office id is submitted alongside objects. Primary/temporary object controls remain consistent. No automatic changes to permissions or stored data.
AC4: New text in ru/en/uz with generated contract; regression checks cover single object, legacy office, selection transitions and shared floating select layout.
AC5: Fresh typecheck and targeted gate pass, evidence recorded; deliver through a green mergeable PR into master.
Scope: shared select polish CSS, shared BuildingChips component and narrow helpers/tests. Preserve internal administrative office records and backend permission semantics.
