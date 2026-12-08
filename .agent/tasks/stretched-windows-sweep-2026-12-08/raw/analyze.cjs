// Static pass over src/**/*.tsx for the bug of the "template is downloading"
// window: a line that is meant to be cut with an ellipsis (`truncate`) sits in
// a box that is allowed to grow to the width of that line, so instead of being
// cut it stretches the card, the window or the page.
//
// For every element with `truncate` the script walks up the JSX tree and
// reports each level where the box can grow:
//   grid-auto — item of a `grid` whose column is implicit/`auto`/`fr`
//               (no `grid-cols-N`, no `minmax(0, …)`) and the item has no `min-w-0`
//   flex-row  — item of a flex row without `min-w-0` / clipped overflow / width cap
//   fit       — shrink-to-fit box (flex column with items-start/center/end, w-fit)
//   inline    — `truncate` on an inline element outside flex/grid (it cannot clip)
// The walk goes through component boundaries both ways: a component whose root
// can be stretched by its own truncated text is followed at every place it is
// used, and a wrapper component (`<Card>`, `<HomeContacts>`) that renders
// `{children}` is entered: the walk continues from the element that holds the
// children up to the wrapper's root and then from the place the wrapper is used.
//
// Usage: node analyze.cjs <repo> [--dialog-unfixed] [--json out.json]
//   --dialog-unfixed  treat <DialogContent> as it was before the fix (auto column)
const path = require('path');
const fs = require('fs');

const repo = path.resolve(process.argv[2]);
const ts = require(path.join(repo, 'node_modules/typescript'));
const dialogFixed = !process.argv.includes('--dialog-unfixed');
// --selects: also start from every <SelectTrigger>. Its chosen value is one unbreakable line that is
// clipped (`whitespace-nowrap` + `line-clamp-1`), so it stretches an `auto` column like `truncate` does.
const withSelects = process.argv.includes('--selects');
const srcRoot = path.join(repo, 'src');

function walk(dir, acc, re) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, acc, re);
    else if (re.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) acc.push(p);
  }
  return acc;
}

// ---- class strings -------------------------------------------------------

const globalConstants = new Map();
let constants = globalConstants;
function literalText(node) {
  const parts = [];
  const visit = (n) => {
    if (ts.isStringLiteralLike(n)) parts.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      parts.push(n.head.text);
      n.templateSpans.forEach((s) => { visit(s.expression); parts.push(s.literal.text); });
    } else if (ts.isIdentifier(n) && constants.has(n.text)) parts.push(constants.get(n.text));
    else n.forEachChild(visit);
  };
  visit(node);
  return parts.join(' ');
}
function collectConstants(sf, into) {
  const prev = constants;
  constants = into;
  sf.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const d of node.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.initializer && (ts.isStringLiteralLike(d.initializer) || ts.isTemplateExpression(d.initializer))) {
        into.set(d.name.text, literalText(d.initializer));
      }
    }
  });
  constants = prev;
}
const opening = (el) => (ts.isJsxElement(el) ? el.openingElement : el);
const tagName = (el) => opening(el).tagName.getText();
// Classes an element gets from elsewhere during one walk: the root of a wrapper
// component merged with the classes passed where the wrapper is used.
let override = new Map();
function classTokens(el) {
  if (override.has(el)) return override.get(el);
  const own = sources.get(el.getSourceFile().fileName);
  if (own) constants = own.consts;
  for (const attr of opening(el).attributes.properties) {
    if (ts.isJsxAttribute(attr) && attr.name.getText() === 'className' && attr.initializer) {
      const text = ts.isStringLiteral(attr.initializer) ? attr.initializer.text : literalText(attr.initializer);
      return text.split(/\s+/).filter(Boolean).concat(IMPLIED[tagName(el)] || []);
    }
  }
  return IMPLIED[tagName(el)] || [];
}
// What a library element brings without a class: Radix ScrollArea's viewport is a scroll container.
const IMPLIED = { 'ScrollArea.Viewport': ['overflow-auto'] };
// Wrappers that render no box of their own: context providers, Radix roots, a trigger with `asChild`.
const NOBOX = /(Provider|Context)$|^Suspense$|^(React\.)?Fragment$|^SortableContext$|Primitive\.(Root|Sub|Group|RadioGroup)$|^Select$|^FormControl$/;
const noBox = (el) => NOBOX.test(tagName(el)) || (/Trigger$/.test(tagName(el)) && opening(el).attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === 'asChild'));
const has = (tokens, re) => tokens.some((t) => re.test(t));
// Un-prefixed tokens describe the phone layout; `newd:`/`touch:` are not breakpoints.
const plain = (tokens) => tokens.filter((t) => !/^[a-z0-9-]+(\[[^\]]*\])?:/.test(t) || /^(newd|touch):/.test(t));

const DEFINITE = /^(w-\d+(\.\d+)?|w-\[[\d.]+(px|rem|em|ch)\]|max-w-(\[[\d.]+(px|rem|em|ch)\]|\d+|xs|sm|md|lg|xl|\dxl|prose)|size-\d+|size-\[[\d.]+(px|rem)\])$/;
const BOUNDED = /^(min-w-0|min-w-\d+(\.\d+)?|min-w-\[[^\]]+\]|truncate|overflow-(x-)?(hidden|auto|clip|scroll)|max-w-full|max-w-\[[^\]]*(%|calc)[^\]]*\]|basis-0|line-clamp-\d+)$/;
const bounded = (tokens) => has(plain(tokens), BOUNDED) || has(plain(tokens), DEFINITE);

const INLINE = new Set(['span', 'a', 'b', 'i', 'em', 'strong', 'small', 'label', 'code', 'time', 'abbr']);
const BLOCK = new Set(['div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'nav', 'ul', 'ol', 'li', 'form', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'fieldset', 'dl', 'dt', 'dd', 'figure', 'details', 'summary', 'blockquote']);

function display(el) {
  const tag = tagName(el);
  const t = plain(classTokens(el));
  // shadcn Tabs: `flex data-[orientation=horizontal]:flex-col` — a column in the default orientation
  if (t.includes('flex') || t.includes('inline-flex')) return has(t, /^flex-col(-reverse)?$/) || classTokens(el).includes('data-[orientation=horizontal]:flex-col') ? 'flex-col' : 'flex-row';
  if (t.includes('grid') || t.includes('inline-grid')) return 'grid';
  if (t.includes('block') || t.includes('inline-block') || t.includes('absolute') || t.includes('fixed')) return 'block';
  if (tag === 'DialogContent') return 'grid';
  if (/^ScrollArea\.(Root|Viewport)$|^TabsPrimitive\.Content$/.test(tag)) return 'block';
  if (INLINE.has(tag) || tag === 'Link') return 'inline';
  if (tag === 'button') return 'button';
  if (tag === 'td' || tag === 'th') return 'cell';
  if (BLOCK.has(tag)) return 'block';
  return 'unknown';
}
const safeTracks = (value) => !/(^|[_\[,(])(auto|\d*\.?\d*fr|min-content|max-content|fit-content)([_\],)]|$)/.test(value.replace(/minmax\(0[^)]*\)/g, 'SAFE'));
function gridSafe(el) {
  const t = plain(classTokens(el));
  const cols = t.filter((x) => /^grid-cols-/.test(x));
  if (t.includes('grid-flow-col')) {
    const auto = t.filter((x) => /^auto-cols-/.test(x));
    return auto.length > 0 && auto.every((c) => c === 'auto-cols-fr' || (/^auto-cols-\[/.test(c) && safeTracks(c.replace(/minmax\((\d[^,]*),/g, 'minmax(0,'))));
  }
  if (!cols.length) return dialogFixed && tagName(el) === 'DialogContent';
  return cols.every((c) => /^grid-cols-\d+$/.test(c) || (/^grid-cols-\[/.test(c) && safeTracks(c)));
}
// Columns that appear only from some breakpoint (`lg:grid-cols-[1.2fr_1fr]`).
function unsafeResponsiveCols(el) {
  return classTokens(el).filter((x) => /^[a-z0-9]+:grid-cols-\[/.test(x) && !/^(newd|touch):/.test(x) && !safeTracks(x.replace(/^[a-z0-9]+:/, '')));
}

// ---- components ----------------------------------------------------------

const files = walk(srcRoot, [], /\.tsx$/);
const sources = new Map(); // file -> { sf, components: Map(name -> fn), imports: Map(local -> {file, name}), consts }
function resolveImport(from, spec) {
  let basePath = null;
  if (spec.startsWith('@/')) basePath = path.join(srcRoot, spec.slice(2));
  else if (spec.startsWith('.')) basePath = path.resolve(path.dirname(from), spec);
  if (!basePath) return null;
  for (const candidate of [`${basePath}.tsx`, path.join(basePath, 'index.tsx')]) if (fs.existsSync(candidate)) return candidate;
  return null;
}
function functionOf(init) {
  if (!init) return null;
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
  if (ts.isCallExpression(init)) for (const arg of init.arguments) { const fn = functionOf(arg); if (fn) return fn; } // forwardRef, memo
  return null;
}
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const entry = { sf, text, components: new Map(), imports: new Map(), consts: new Map() };
  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && node.importClause && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveImport(file, node.moduleSpecifier.text);
      if (!target) return;
      if (node.importClause.name) entry.imports.set(node.importClause.name.text, { file: target, name: 'default' });
      const named = node.importClause.namedBindings;
      if (named && ts.isNamedImports(named)) for (const el of named.elements) entry.imports.set(el.name.text, { file: target, name: (el.propertyName || el.name).text });
    } else if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text)) {
      entry.components.set(node.name.text, node);
      if (node.modifiers && node.modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) entry.components.set('default', node);
    } else if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        const fn = ts.isIdentifier(d.name) && /^[A-Z]/.test(d.name.text) ? functionOf(d.initializer) : null;
        if (fn) entry.components.set(d.name.text, fn);
      }
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression) && entry.components.has(node.expression.text)) {
      entry.components.set('default', entry.components.get(node.expression.text));
    }
  });
  sources.set(file, entry);
}
// Shared class strings (`JOURNAL_DIALOG_CONTENT_CLASS` and the like) live in .ts files too.
for (let pass = 0; pass < 2; pass += 1) {
  for (const f of walk(srcRoot, [], /\.tsx?$/)) {
    const text = sources.has(f) ? sources.get(f).text : fs.readFileSync(f, 'utf8');
    if (!/_CLASS\b|ClassName\b|Class\b/.test(text)) continue;
    collectConstants(sources.has(f) ? sources.get(f).sf : ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS), globalConstants);
  }
}
for (const entry of sources.values()) {
  entry.consts = new Map(globalConstants);
  collectConstants(entry.sf, entry.consts);
  collectConstants(entry.sf, entry.consts);
}

function isInlineCallback(fn) {
  for (let p = fn.parent; p; p = p.parent) {
    if (ts.isJsxExpression(p)) return true; // items.map(...), t.rich chunks stay where they are written
    if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}
// Nearest JSX element above, or the component function when the root is reached.
function jsxParent(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p)) return /(^|\.)Portal$/.test(tagName(p)) ? { portal: true } : { el: p };
    if (ts.isCallExpression(p) && /createPortal$/.test(p.expression.getText())) return { portal: true }; // rendered at the end of <body>
    if (ts.isJsxAttribute(p)) return { prop: true }; // passed as a prop: rendered somewhere else
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return { variable: p }; // `const body = <…/>`: rendered where `{body}` stands
    if (ts.isFunctionLike(p) && !isInlineCallback(p)) return { fn: p };
  }
  return {};
}
// Places where JSX kept in a variable is rendered: `{body}` inside JSX, or `return body`.
function variableUses(decl) {
  const name = decl.name.text;
  let scope = decl.parent;
  while (scope && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  const uses = [];
  const visit = (n) => {
    if (ts.isIdentifier(n) && n.text === name && n !== decl.name) {
      for (let p = n.parent; p && p !== scope; p = p.parent) {
        if (ts.isJsxAttribute(p) || ts.isVariableDeclaration(p) || ts.isCallExpression(p)) break; // a prop, another variable, an argument
        if (ts.isJsxExpression(p)) { if (!ts.isJsxAttribute(p.parent)) uses.push(p); break; }
        if (ts.isReturnStatement(p)) { uses.push(n); break; }
      }
    }
    n.forEachChild(visit);
  };
  if (scope) visit(scope);
  return uses;
}
function componentKey(file, fn) {
  const entry = sources.get(file);
  for (const [name, node] of entry.components) if (node === fn && name !== 'default') return `${file}#${name}`;
  return null;
}
function resolveTag(file, el) {
  const name = tagName(el);
  if (!/^[A-Z]/.test(name) || name.includes('.')) return null;
  const entry = sources.get(file);
  if (entry.components.has(name)) return `${file}#${name}`;
  const imported = entry.imports.get(name);
  if (!imported || !sources.has(imported.file)) return null;
  const target = sources.get(imported.file);
  const fn = target.components.get(imported.name);
  return fn ? componentKey(imported.file, fn) : null;
}

// ---- wrapper components ----------------------------------------------------

function componentByKey(key) {
  const [file, name] = key.split('#');
  const fn = sources.get(file).components.get(name);
  return fn ? { file, fn } : null;
}
// JSX the component itself returns (not what nested callbacks return).
function rootElements(fn) {
  const roots = [];
  const take = (e) => {
    while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e))) e = e.expression;
    if (!e) return;
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) roots.push(e);
    else if (ts.isConditionalExpression(e)) { take(e.whenTrue); take(e.whenFalse); }
    else if (ts.isBinaryExpression(e)) take(e.right);
  };
  if (!fn.body) return roots;
  if (!ts.isBlock(fn.body)) { take(fn.body); return roots; }
  const visit = (n) => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression) take(n.expression);
    n.forEachChild(visit);
  };
  fn.body.forEachChild(visit);
  return roots;
}
const forwardsClass = (el) => opening(el).attributes.properties.some((a) => ts.isJsxSpreadAttribute(a) || (ts.isJsxAttribute(a) && a.name.getText() === 'className' && a.initializer && /\bclassName\b/.test(a.initializer.getText())));
// Where the children of a wrapper land: { container } — the element inside the
// wrapper that holds them, { container: null } — the wrapper adds no box of its
// own, null — the component does not render children as they are.
const slotCache = new Map();
function childrenSlot(fn) {
  if (slotCache.has(fn)) return slotCache.get(fn);
  let slot = null;
  let found = null;
  const visit = (n) => {
    if (found) return;
    if (ts.isJsxExpression(n) && n.expression) {
      const e = n.expression;
      if ((ts.isIdentifier(e) && e.text === 'children') || (ts.isPropertyAccessExpression(e) && e.name.text === 'children')) { found = n; return; }
    }
    n.forEachChild(visit);
  };
  if (fn.body) visit(fn.body);
  if (found) {
    const up = jsxParent(found);
    if (up.el) slot = { container: up.el };
    else if (up.fn === fn) slot = { container: null };
  } else {
    // `<div className={cn("…", className)} {...props} />`: children arrive with the props
    const root = rootElements(fn).find((el) => ts.isJsxSelfClosingElement(el) && el.attributes.properties.some((a) => ts.isJsxSpreadAttribute(a)));
    if (root) slot = { container: root };
  }
  slotCache.set(fn, slot);
  return slot;
}

// ---- the walk ------------------------------------------------------------

function climb(start, file, isTruncate, startTokens) {
  const where = (n) => { const sf = n.getSourceFile(); return { line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, file: path.relative(repo, sf.fileName) }; };
  const startFile = path.relative(repo, file);
  const at = (n) => { const w = where(n); return w.file === startFile ? { line: w.line } : { line: w.line, file: w.file }; };
  const parentAt = (n) => { const w = where(n); return w.file === startFile ? { parentLine: w.line } : { parentLine: w.line, parentFile: w.file }; };
  override = new Map();
  if (startTokens) override.set(start, startTokens);
  const found = [];
  const risks = { push: (r) => { if (!found.some((x) => x.kind === r.kind && x.line === r.line && x.file === r.file)) found.push(r); } };
  const ends = [];
  // cur — the box being looked at; anchor — the node whose JSX parent is the next box;
  // stack — places where the wrappers we are inside of are used
  if (isTruncate) {
    const own = plain(classTokens(start));
    if (has(own, DEFINITE)) return { risks: found, end: 'definite width' }; // the line itself has a width cap
    const first = jsxParent(start).el;
    if (display(start) === 'inline' && first && ['block', 'inline', 'button', 'cell'].includes(display(first))) {
      risks.push({ kind: 'inline', ...at(start), at: tagName(start) });
    }
  }
  const walk = (cur, anchor, stack, depth) => {
  let end = 'unknown';
  for (let level = 0; level < 48; level += 1) {
    // a box taken out of the flow (a popover, an overlay) does not stretch what is around it
    if (has(plain(classTokens(cur)), /^(absolute|fixed)$/)) { end = 'out of flow'; break; }
    // windows, sheets and menus are rendered in a portal at the end of <body>
    if (/^(Dialog|AlertDialog|Sheet|Popover|DropdownMenu|Drawer|Tooltip|HoverCard|ContextMenu|Select)\w*Content$/.test(tagName(cur))) { end = 'portal'; break; }
    const up = jsxParent(anchor);
    if (up.portal) { end = 'portal'; break; }
    if (up.variable) {
      // the walk goes on from every place the variable is rendered
      const uses = depth < 3 ? variableUses(up.variable).slice(0, 4) : [];
      if (!uses.length) { end = 'variable'; break; }
      for (const use of uses) walk(cur, use, stack.slice(), depth + 1);
      return;
    }
    if (up.fn) {
      if (stack.length) {
        // the root of a wrapper we entered: the walk goes on from the place the wrapper is used
        const frame = stack.pop();
        if (cur === anchor) {
          const merged = [...classTokens(cur), ...(forwardsClass(cur) ? classTokens(frame.el) : [])];
          override.set(frame.el, merged);
          cur = frame.el;
        }
        anchor = frame.el;
        continue;
      }
      const fnFile = up.fn.getSourceFile().fileName;
      // A root with `min-w-0` may shrink inside its own parent, but the boxes above
      // still count its full text width, so the walk goes on where the component is used.
      // Only a width cap stops it.
      if (has(plain(classTokens(cur)), DEFINITE)) end = 'definite width';
      else end = componentKey(fnFile, up.fn) ? `root:${componentKey(fnFile, up.fn)}` : 'function';
      break;
    }
    if (!up.el) { end = up.prop ? 'prop' : 'unknown'; break; }
    let parent = up.el;
    let transparent = false;
    let stopped = null;
    // a wrapper component is entered (a wrapper inside a wrapper too) until a real box is reached
    for (let hop = 0; hop < 6 && display(parent) === 'unknown'; hop += 1) {
      if (noBox(parent)) { transparent = true; break; }
      const key = resolveTag(parent.getSourceFile().fileName, parent);
      const target = key && componentByKey(key);
      const slot = target && childrenSlot(target.fn);
      if (!slot || stack.some((f) => f.el === parent)) { stopped = `inside <${tagName(parent)}>`; break; }
      if (!slot.container) { transparent = true; break; } // the wrapper adds no box
      stack.push({ el: parent });
      // the container is the wrapper's root: it also gets the classes passed where the wrapper is used
      if (jsxParent(slot.container).fn && forwardsClass(slot.container)) {
        const base = classTokens(slot.container);
        override.set(slot.container, [...base, ...classTokens(parent)]);
      }
      parent = slot.container;
    }
    if (stopped) { end = stopped; break; }
    if (transparent) { anchor = parent; continue; }
    if (display(parent) === 'unknown') { end = `inside <${tagName(parent)}>`; break; }
    const pd = display(parent);
    const ct = classTokens(cur);
    const pt = plain(classTokens(parent));
    if (pd === 'flex-row') {
      // `w-full` on a flex item caps its automatic minimum at the row's width.
      if (!bounded(ct) && !has(plain(ct), /^(w-full|w-1\/2)$/)) risks.push({ kind: 'flex-row', ...at(cur), at: tagName(cur), ...parentAt(parent), parentTag: tagName(parent), fixed: has(plain(ct), /^(shrink-0|flex-none)$/) });
    } else if (pd === 'grid') {
      if (!bounded(ct)) {
        if (!gridSafe(parent)) risks.push({ kind: 'grid-auto', ...at(cur), at: tagName(cur), ...parentAt(parent), parentTag: tagName(parent) });
        else if (unsafeResponsiveCols(parent).length) risks.push({ kind: 'grid-auto', ...at(cur), at: tagName(cur), ...parentAt(parent), parentTag: tagName(parent), note: unsafeResponsiveCols(parent).join(' ') });
      }
    } else if (pd === 'flex-col') {
      const fit = has(pt, /^items-(start|center|end|baseline)$/) || has(plain(ct), /^(self-(start|center|end)|w-fit|w-max|inline-flex)$/);
      if (fit && !bounded(ct)) risks.push({ kind: 'fit', ...at(cur), at: tagName(cur), ...parentAt(parent), parentTag: tagName(parent) });
    }
    if (cur !== start || !isTruncate) {
      if (has(plain(ct), DEFINITE)) { end = 'definite width'; break; }
    }
    cur = parent;
    anchor = parent;
  }
  ends.push({ end, cur });
  };
  walk(start, start, [], 0);
  const rootEnd = ends.find((e) => e.end.startsWith('root:'));
  const end = rootEnd ? rootEnd.end : [...new Set(ends.map((e) => e.end))].join(' | ') || 'unknown';
  return { risks: found, end, rootTokens: rootEnd ? classTokens(rootEnd.cur) : null, rootForwards: rootEnd ? forwardsClass(rootEnd.cur) : false };
}

const results = [];
const allEnds = []; // where every walk stopped: shows how much of the tree the pass can see
const propagating = new Map(); // component key -> example chain
const seenStart = new Set();
function record(start, file, via) {
  const { sf } = sources.get(file);
  const id = `${file}:${start.getStart(sf)}`;
  if (seenStart.has(id)) return false;
  seenStart.add(id);
  let startTokens = null;
  if (via) {
    // the usage stands for the component's root: its classes plus the ones passed here
    const root = propagating.get(via);
    override = new Map();
    startTokens = [...root.tokens, ...(root.forwards ? classTokens(start) : [])];
  }
  const { risks, end, rootTokens, rootForwards } = climb(start, file, !via, startTokens);
  const line = sf.getLineAndCharacterOfPosition(start.getStart(sf)).line + 1;
  override = new Map();
  allEnds.push(end.replace(/^root:.*#/, 'root:').replace(/^root:.*/, 'component root (followed to its uses)'));
  if (risks.length) results.push({ file: path.relative(repo, file), line, tag: tagName(start), via: via ? via.split('#')[1] : null, cls: classTokens(start).join(' ').slice(0, 90), risks, end });
  if (end.startsWith('root:')) {
    const key = end.slice(5);
    if (!propagating.has(key)) { propagating.set(key, { example: `${path.relative(repo, file)}:${line}`, tokens: rootTokens || [], forwards: rootForwards }); return true; }
  }
  return false;
}

for (const [file, entry] of sources) {
  if (!entry.text.includes('truncate') && !entry.text.includes('text-ellipsis') && !(withSelects && entry.text.includes('<SelectTrigger'))) continue;
  constants = entry.consts;
  const visit = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tokens = classTokens(node);
      if (tokens.includes('truncate') || tokens.includes('text-ellipsis') || (withSelects && tagName(node) === 'SelectTrigger')) record(node, file, null);
    }
    node.forEachChild(visit);
  };
  visit(entry.sf);
}
// Follow components whose root can be stretched to every place they are used.
for (let round = 0, changed = true; changed && round < 12; round += 1) {
  changed = false;
  for (const [file, entry] of sources) {
    constants = entry.consts;
    const visit = (node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const key = resolveTag(file, node);
        if (key && propagating.has(key) && record(node, file, key)) changed = true;
      }
      node.forEachChild(visit);
    };
    visit(entry.sf);
  }
}

const out = process.argv.indexOf('--json');
if (out > 0) fs.writeFileSync(process.argv[out + 1], JSON.stringify(results, null, 1));
const kinds = {};
for (const r of results) for (const k of new Set(r.risks.map((x) => (x.fixed ? `${x.kind} (shrink-0)` : x.note ? `${x.kind} (from a breakpoint)` : x.kind)))) kinds[k] = (kinds[k] || 0) + 1;
console.log(`tsx files: ${files.length}; components followed across files: ${propagating.size}`);
console.log(`places where truncated text can stretch its container: ${results.length} in ${new Set(results.map((r) => r.file)).size} files`);
console.log(kinds);
if (process.argv.includes('--ends')) {
  const count = {};
  for (const e of allEnds) for (const part of e.split(' | ')) count[part] = (count[part] || 0) + 1;
  console.log(`walks: ${allEnds.length}`);
  for (const [k, v] of Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(String(v).padStart(5), k);
}
