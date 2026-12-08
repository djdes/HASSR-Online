# Summary of sweep files for evidence:  python3 summarize.py <file.jsonl>...  [--json out.json]
# One block per file: how many pages/windows were measured, how many truncated lines were
# probed, which pages overflow without the probe (baseline), what the right edge cuts on the
# content as it is (`cut`) and every unique finding of the probe.
import collections
import json
import sys

args = [a for a in sys.argv[1:] if not a.startswith('--')]
out_json = None
if '--json' in sys.argv:
    out_json = sys.argv[sys.argv.index('--json') + 1]
    args = [a for a in args if a != out_json]
result = {}


def where(r):
    return f"{r['route']} @{r['width']}" + (f" «{(r.get('dialog') or {}).get('title') or r.get('trigger')}»" if r['scope'] == 'dialog' else '')


def describe(c):
    return f"{c['sticksOut'][:70]} «{c['text'][:40]}» +{c['beyond']} px"


def keys(findings):
    return {(f['el'][:120], f['victim']['desc'][:120]) for f in findings or []}


for name in args:
    raw = [json.loads(line) for line in open(name) if line.strip()]
    # a page that failed and was measured again on a later run: the last result counts
    last = collections.OrderedDict()
    for r in raw:
        last[(r['route'], r['width'], r['scope'], r.get('trigger'))] = r
    rows = list(last.values())
    pages = [r for r in rows if r['scope'] == 'page']
    measured = [r for r in pages if not r.get('error') and not r.get('skipped')]
    dialogs = [r for r in rows if r['scope'] == 'dialog']
    unique = collections.OrderedDict()
    for r in measured + dialogs:
        for f in r.get('findings') or []:
            key = (f['el'][:120], f['victim']['desc'][:120])
            item = unique.setdefault(key, {'el': f['el'][:160], 'text': f['text'], 'victim': f['victim']['desc'][:160], 'overflowX': f['victim']['overflowX'], 'grew': [f['victim']['clientWidth'], f['victim']['scrollWidth']], 'truncates': f['truncates'], 'inTable': f['inTable'], 'seen': []})
            if where(r) not in item['seen']:
                item['seen'].append(where(r))
    block = {
        'rows': len(rows),
        'pages_measured': len(measured),
        'pages_by_width': dict(collections.Counter(str(r['width']) for r in measured)),
        'redirect_duplicates': sum(1 for r in pages if r.get('skipped')),
        'errors': [f"{r['route']} @{r['width']}: {r['error'][:90]}" for r in pages if r.get('error')],
        'status_not_200': sorted({f"{r['route']} → {r.get('status')}" for r in measured if r.get('status') != 200}),
        'lines_probed': sum(r.get('probed') or 0 for r in measured),
        'windows_measured': len(dialogs),
        'window_lines_probed': sum(r.get('probed') or 0 for r in dialogs),
        'baseline_overflow_pages': [f"{r['route']} @{r['width']}: {r['baseline'][0]}>{r['baseline'][1]}" for r in measured if r.get('baseline')],
        'baseline_overflow_windows': [f"{r['route']} @{r['width']} «{r['dialog']['title'] or r['trigger']}»: {r['dialog']['baseline']}" for r in dialogs if r['dialog'].get('baseline')],
        'pages_with_findings': sorted({f"{r['route']} @{r['width']}" for r in measured if r.get('findings')}),
        'windows_with_findings': sorted({f"{r['route']} @{r['width']} «{r['dialog']['title'] or r['trigger']}»" for r in dialogs if r.get('findings')}),
        'unique_findings': list(unique.values()),
        'cut_measured': sum(1 for r in measured + dialogs if isinstance(r.get('cut'), list)),
        'cut_by_the_edge': [f"{where(r)}: " + '; '.join(describe(c) for c in r['cut'][:4]) for r in measured + dialogs if isinstance(r.get('cut'), list) and r['cut']],
    }
    # A/B: the same pages with the fix taken away (AB=1)
    ab_rows = [r for r in measured + dialogs if isinstance(r.get('withoutFix'), dict)]
    if ab_rows:
        ok = [r for r in ab_rows if not r['withoutFix'].get('error')]
        # a line that stretches something without the fix and does not with it
        back = [r for r in ok if keys(r['withoutFix']['findings']) - keys(r.get('findings'))]
        # both measured in the same A/B step, with animations off
        cut_ok = [r for r in ok if isinstance(r['withoutFix'].get('cut'), list) and isinstance(r['withoutFix'].get('cutWithFix'), list)]
        moved = [r for r in ok if not r['withoutFix']['sameLayout']]
        unique_back = collections.OrderedDict()
        for r in back:
            for f in r['withoutFix']['findings']:
                if (f['el'][:120], f['victim']['desc'][:120]) in keys(r.get('findings')):
                    continue
                unique_back.setdefault((f['el'][:120], f['victim']['desc'][:120]), {'el': f['el'][:160], 'text': f['text'], 'victim': f['victim']['desc'][:160], 'grew': [f['victim']['clientWidth'], f['victim']['scrollWidth']], 'seen': []})['seen'].append(where(r))
        block['ab'] = {
            'measured': len(ok),
            'errors': [f"{where(r)}: {r['withoutFix']['error'][:80]}" for r in ab_rows if r['withoutFix'].get('error')],
            'with_changed_elements': sum(1 for r in ok if any(r['withoutFix']['reverted'].get(k) for k in ('elements', 'windows', 'selects', 'other'))),
            'changed_elements_seen': sum(r['withoutFix']['reverted']['elements'] for r in ok),
            'windows_reverted': sum(r['withoutFix']['reverted']['windows'] for r in ok),
            'selects_reverted': sum(r['withoutFix']['reverted'].get('selects', 0) for r in ok),
            'other_places_reverted': sum(r['withoutFix']['reverted'].get('other', 0) for r in ok),
            'phone_grids_seen': sum(r['withoutFix']['reverted']['phoneGrids'] for r in ok),
            'overflow_comes_back': [f"{where(r)}: {len(keys(r['withoutFix']['findings']) - keys(r.get('findings')))} lines" for r in back],
            'cut_only_without_fix': [f"{where(r)}: " + '; '.join(describe(c) for c in r['withoutFix']['cut'][:3]) for r in cut_ok if r['withoutFix']['cut'] and not r['withoutFix']['cutWithFix']],
            'cut_only_with_fix': [f"{where(r)}: " + '; '.join(describe(c) for c in r['withoutFix']['cutWithFix'][:3]) for r in cut_ok if r['withoutFix']['cutWithFix'] and not r['withoutFix']['cut']],
            'overflow_comes_back_unique': list(unique_back.values()),
            'layout_differs_without_fix': [f"{where(r)}: {r['withoutFix']['firstDifference']}" for r in moved],
            'boxes_compared': sum(r['withoutFix']['boxes'] for r in ok),
        }
    result[name.split('/')[-1]] = block
    print(f"\n## {name.split('/')[-1]}")
    for key in ('rows', 'pages_measured', 'pages_by_width', 'redirect_duplicates', 'lines_probed', 'windows_measured', 'window_lines_probed'):
        print(f"- {key}: {block[key]}")
    for key in ('errors', 'status_not_200', 'baseline_overflow_pages', 'baseline_overflow_windows', 'pages_with_findings', 'windows_with_findings'):
        print(f"- {key} ({len(block[key])}): {'; '.join(block[key][:40])}")
    print(f"- cut_measured: {block['cut_measured']}")
    print(f"- cut_by_the_edge ({len(block['cut_by_the_edge'])}):")
    for line in block['cut_by_the_edge'][:60]:
        print(f"  - {line[:420]}")
    print(f"- unique_findings: {len(unique)}")
    for item in unique.values():
        print(f"  - {item['el'][:110]} «{item['text'][:40]}» → {item['victim'][:90]} (overflow-x {item['overflowX']}, {item['grew'][0]}→{item['grew'][1]} px, truncates={item['truncates']}, table={item['inTable']}); seen: {'; '.join(item['seen'][:5])}{' …' if len(item['seen']) > 5 else ''}")
for name, block in result.items():
    if 'ab' not in block:
        continue
    a = block['ab']
    print(f"\n## A/B on {name}: the same pages and windows with the fix taken away")
    for key in ('measured', 'with_changed_elements', 'changed_elements_seen', 'windows_reverted', 'selects_reverted', 'other_places_reverted', 'phone_grids_seen', 'boxes_compared'):
        print(f"- {key}: {a[key]}")
    for key in ('errors', 'overflow_comes_back', 'layout_differs_without_fix'):
        print(f"- {key} ({len(a[key])}): {'; '.join(a[key][:60])}")
    for key in ('cut_only_without_fix', 'cut_only_with_fix'):
        print(f"- {key} ({len(a[key])}):")
        for line in a[key][:60]:
            print(f"  - {line[:420]}")
    print(f"- overflow_comes_back_unique: {len(a['overflow_comes_back_unique'])}")
    for item in a['overflow_comes_back_unique']:
        print(f"  - {item['el'][:100]} «{item['text'][:30]}» → {item['victim'][:80]} ({item['grew'][0]}→{item['grew'][1]} px); seen: {'; '.join(sorted(set(item['seen']))[:4])}")
if out_json:
    json.dump(result, open(out_json, 'w'), ensure_ascii=False, indent=1)
