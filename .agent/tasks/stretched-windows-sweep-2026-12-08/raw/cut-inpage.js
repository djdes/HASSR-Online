// Runs inside the page, on the content as it is (nothing is injected). Lists
// what the right edge cuts: content of the page that crosses the right edge of
// the screen (the body clips it, so it is neither visible nor reachable by
// scrolling) or content of a window that crosses the window's own right edge.
// Not counted: content inside a box that scrolls or clips horizontally on
// purpose and itself ends before the edge (tables, chip rows, carousels, lines
// cut with an ellipsis), fixed panels, hidden and decorative elements.
(scopeSelector) => {
  const scope = scopeSelector ? document.querySelector(scopeSelector) : (document.querySelector('main') || document.body);
  if (!scope) return [];
  const screen = document.documentElement.clientWidth;
  const limit = scopeSelector ? Math.min(screen, Math.round(scope.getBoundingClientRect().right)) : screen;
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    return typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  };
  const crosses = (el) => { const r = el.getBoundingClientRect(); return r.right > limit + 2 && r.left < limit - 2; };
  // Cut on purpose: an ancestor inside the scope scrolls or clips horizontally and ends before the edge.
  const cutOnPurpose = (el) => {
    for (let p = el.parentElement; p && p !== scope && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX !== 'visible' && p.getBoundingClientRect().right <= limit + 2) return true;
    }
    return false;
  };
  const outOfFlow = (el) => {
    for (let p = el; p && p !== scope && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).position === 'fixed' || p.getAttribute('aria-hidden') === 'true') return true;
    }
    return false;
  };
  const meaningful = (el) => (el.innerText || '').trim().length > 0 || el.matches('img, input, button, video, canvas, select, textarea') || Boolean(el.querySelector('img, input, button, video, canvas, select, textarea'));
  const all = [...scope.querySelectorAll('*')].filter((el) => !el.closest('svg') && shown(el) && crosses(el) && !outOfFlow(el) && !cutOnPurpose(el) && meaningful(el));
  const set = new Set(all);
  // The outermost crossing boxes tell where it happens; the innermost tell what sticks out.
  const outer = all.filter((el) => !set.has(el.parentElement));
  const desc = (el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').trim().replace(/\s+/g, ' ').slice(0, 120)}`;
  return outer.slice(0, 12).map((el) => {
    let inner = el;
    for (;;) { const next = [...inner.children].find((child) => set.has(child)); if (!next) break; inner = next; }
    const r = inner.getBoundingClientRect();
    return { box: desc(el), sticksOut: desc(inner), text: (inner.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 70), beyond: Math.round(Math.max(el.getBoundingClientRect().right, r.right) - limit), inside: all.filter((x) => el.contains(x)).length };
  });
}
