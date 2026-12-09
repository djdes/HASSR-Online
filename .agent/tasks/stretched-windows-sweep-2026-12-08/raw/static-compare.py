#!/usr/bin/env python3
"""Compare the static pass before and after the change.
Usage: static-compare.py static-before.json static-after.json"""
import json, sys, collections
before = json.load(open(sys.argv[1])); after = json.load(open(sys.argv[2]))
def src(x): return 'select' if x['tag'] == 'SelectTrigger' else 'truncate'
def kinds(rows): return dict(collections.Counter(src(x) for x in rows))
print(f"before: {len(before)} places in {len({x['file'] for x in before})} files {kinds(before)}")
print(f"after:  {len(after)} places in {len({x['file'] for x in after})} files {kinds(after)}")
# a place is the same place when file, tag and class string match (line numbers move)
key = lambda x: (x['file'], x['tag'], x['cls'])
bk = collections.Counter(key(x) for x in before); ak = collections.Counter(key(x) for x in after)
new = [k for k in ak if ak[k] > bk.get(k, 0)]
print(f"places of the after-list that the before-list does not have: {len(new)}")
for k in new: print('  NEW', k)
gone_files = sorted({x['file'] for x in before} - {x['file'] for x in after})
print(f"files with no place left: {len(gone_files)}")
print("places left (each is listed in evidence as an exception):")
for x in after:
    print(f"  {x['file']}:{x['line']} <{x['tag']}> {src(x)}; grows through: {', '.join(r['kind'] for r in x['risks'])}; ends at: {x['end']}")
