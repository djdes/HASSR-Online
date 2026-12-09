// Runs inside the page. For every element that is meant to be cut (an ellipsis:
// text-overflow: ellipsis + nowrap + clipped overflow; or the value of a select) it appends a
// very long text and checks whether the element really stays within its box
// or pushes a scroll container / the page wider. The DOM is restored after
// each probe.
(scopeSelector) => {
  const LONG = ('Сверхдлинноеназваниебезпробеловдляпроверкиобрезки журнал учёта температурного режима ').repeat(8);
  const root = document.documentElement;
  const scope = scopeSelector ? document.querySelector(scopeSelector) : document.body;
  if (!scope) return { error: 'no scope', findings: [], probed: 0 };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const desc = (el) => {
    if (!el) return null;
    const cls = (el.getAttribute('class') || '').trim().replace(/\s+/g, ' ');
    const tid = el.getAttribute('data-testid') || el.getAttribute('data-slot');
    return `${el.tagName.toLowerCase()}${tid ? `[${tid}]` : ''}.${cls.slice(0, 160)}`;
  };
  const candidates = [...scope.querySelectorAll('*')].filter((el) => {
    const cs = getComputedStyle(el);
    // also the chosen value of a select: one unbreakable line that is clipped (`whitespace-nowrap` + `line-clamp-1`)
    return (cs.textOverflow === 'ellipsis' || el.matches('[data-slot="select-value"]')) && cs.whiteSpace === 'nowrap' && cs.overflowX !== 'visible' && visible(el);
  });
  const findings = [];
  for (const el of candidates) {
    const chain = [];
    for (let a = el.parentElement; a; a = a.parentElement) chain.push(a);
    const before = chain.map((a) => ({ sw: a.scrollWidth, w: a.getBoundingClientRect().width }));
    const elBefore = el.getBoundingClientRect().width;
    const text = (el.textContent || '').trim().slice(0, 48);
    const filler = document.createElement('span');
    filler.setAttribute('data-stress', '1');
    filler.textContent = ` ${LONG}`;
    el.appendChild(filler);
    const elAfter = el.getBoundingClientRect().width;
    const truncates = el.scrollWidth > el.clientWidth + 1;
    let victim = null;
    let grewTop = -1;
    chain.forEach((a, i) => {
      const cs = getComputedStyle(a);
      const w = a.getBoundingClientRect().width;
      if (w > before[i].w + 2) grewTop = i;
      const scroller = a === root || a === document.body || cs.overflowX !== 'visible';
      if (!victim && scroller && a.scrollWidth > before[i].sw + 2 && a.scrollWidth > a.clientWidth + 2) {
        victim = { desc: desc(a), overflowX: a === root ? 'root' : cs.overflowX, scrollWidth: a.scrollWidth, clientWidth: a.clientWidth, depth: i };
      }
    });
    if (victim) {
      const grow = [];
      const top = Math.min(Math.max(grewTop, 0), victim.depth);
      for (let i = 0; i <= top && grow.length < 8; i += 1) {
        const a = chain[i];
        const w = a.getBoundingClientRect().width;
        grow.push({
          desc: desc(a),
          display: getComputedStyle(a).display,
          parentDisplay: a.parentElement ? getComputedStyle(a.parentElement).display : null,
          parentDir: a.parentElement ? getComputedStyle(a.parentElement).flexDirection : null,
          width: [Math.round(before[i].w), Math.round(w)],
        });
      }
      findings.push({
        el: desc(el),
        text,
        elWidth: [Math.round(elBefore), Math.round(elAfter)],
        truncates,
        inTable: Boolean(el.closest('table')),
        victim,
        grow,
      });
    }
    el.removeChild(filler);
  }
  return { probed: candidates.length, findings };
}
