// Runs inside the page: takes the fix away in the open tab, so that the same
// page with the same data can be measured as it was before the change.
//   elements — `grid-cols-1` removed from the grids it was added to (class
//              strings that exist only in the changed code, changed-classes.json);
//   windows  — `grid-cols-1` removed from an open window (DialogContent);
//   selects  — `max-w-full` removed from select triggers;
//   other    — the single places: the item row of the plan form (the 150 px priority
//              slot and the one-line row on phones), the long button of the HACCP
//              group page, the list on /reestr-po, the step header of the
//              pipeline editor (one line, the title field with its own minimum width),
//              the action row of the plan cards of pest control and laboratory (one line);
//   phoneGrids — grids the old phone rule (`1fr !important`) applies to again.
// The original class is kept in `data-ab-class` and put back afterwards.
(needles, oldRules) => {
  const reverted = { elements: 0, windows: 0, selects: 0, other: 0 };
  const set = (el, next, kind) => {
    const cls = el.getAttribute('class') || '';
    if (next === cls) return;
    el.setAttribute('data-ab-class', cls);
    el.setAttribute('class', next);
    reverted[kind] += 1;
  };
  const without = (cls, tokens) => cls.split(/\s+/).filter((token) => token && !tokens.includes(token)).join(' ');
  for (const el of document.querySelectorAll('[class]')) {
    const cls = el.getAttribute('class') || '';
    const tokens = cls.split(/\s+/);
    if (el.matches('[data-slot="dialog-content"]')) {
      if (tokens.includes('grid-cols-1')) set(el, without(cls, ['grid-cols-1']), 'windows');
    } else if (el.matches('[data-slot="select-trigger"]')) {
      // one trigger had its own `max-w-full` before the change (`min-w-[180px] max-w-full`): left alone
      // the priority field of the plan form also got `max-sm:w-full` (two-line row on phones)
      const planRow = /\/plans\/new$/.test(location.pathname) ? ['max-sm:w-full'] : [];
      if (tokens.includes('max-w-full') && !tokens.includes('min-w-[180px]')) set(el, without(cls, ['max-w-full', ...planRow]), 'selects');
    } else if (needles.some((needle) => cls.includes(needle))) {
      set(el, cls.replace('grid grid-cols-1', 'grid'), 'elements');
    } else if (tokens.includes('max-sm:flex-1') && tokens.includes('sm:w-[190px]')) {
      set(el, 'w-[150px]', 'other');
    } else if (tokens.includes('max-sm:basis-[calc(100%-6.5rem)]')) {
      set(el, without(cls, ['max-sm:basis-[calc(100%-6.5rem)]']), 'other');
    } else if (el.matches('[data-testid="haccp-group-edit"]')) {
      set(el, without(cls, ['max-sm:h-auto', 'max-sm:min-h-10', 'max-sm:shrink', 'max-sm:py-2']), 'other');
    } else if (el.matches('ol.list-decimal') && tokens.includes('[overflow-wrap:anywhere]') && /\/reestr-po$/.test(location.pathname)) {
      set(el, without(cls, ['[overflow-wrap:anywhere]']), 'other');
    } else if (location.pathname.includes('/production-control/sanitation/') && tokens.includes('flex-wrap') && tokens.includes('justify-end') && tokens.includes('border-t')) {
      // the action row of a plan card (pest control, laboratory): one line again
      set(el, without(cls, ['flex-wrap']), 'other');
    } else if (location.pathname.includes('/settings/journal-pipelines/') && (tokens.includes('max-sm:flex-wrap') || tokens.includes('max-sm:ml-auto') || el.matches('input.h-10.min-w-0.flex-1'))) {
      // the step header of the pipeline editor: one line again, the title field with its own minimum width
      set(el, without(cls, ['max-sm:flex-wrap', 'max-sm:ml-auto', 'min-w-0', 'max-sm:order-last', 'max-sm:basis-full']), 'other');
    }
  }
  const style = document.createElement('style');
  style.setAttribute('data-ab', '');
  style.textContent = oldRules;
  document.head.appendChild(style);
  const phoneGrids = window.innerWidth <= 767 ? document.querySelectorAll('.app-shell main .grid.lg\\:grid-cols-2, .app-shell main .grid.md\\:grid-cols-2').length : 0;
  return { ...reverted, phoneGrids };
}
