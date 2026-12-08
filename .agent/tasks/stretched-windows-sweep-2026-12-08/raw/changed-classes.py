#!/usr/bin/env python3
"""List the class strings this change added `grid-cols-1` to, for the A/B step of sweep.cjs.

For every added line of `git diff HEAD -- src` that contains `grid grid-cols-1`, take the string
literal around it and count how often the same string already exists in the base tree: a string
that also exists in unchanged code (`inBase` > 0) is not reverted by the A/B step, so that places
the change did not touch are not counted.

Usage: changed-classes.py <repo> <out.json>
"""
import json, re, subprocess, sys

repo, out = sys.argv[1], sys.argv[2]
diff = subprocess.run(['git', '-C', repo, 'diff', '-U0', 'HEAD', '--', 'src'], capture_output=True, text=True, check=True).stdout
entries = []
path = ''
for line in diff.splitlines():
    if line.startswith('+++ '):
        path = line[6:]
        continue
    if not line.startswith('+') or '.test.' in path or 'grid grid-cols-1' not in line:
        continue
    for literal in re.findall(r'["\'`]([^"\'`]*grid grid-cols-1[^"\'`$]*)', line):
        cls = literal.strip()
        found = subprocess.run(['git', '-C', repo, 'grep', '-F', '-o', '-e', cls, 'HEAD', '--', 'src'], capture_output=True, text=True).stdout
        entries.append({'cls': cls, 'inBase': len(found.splitlines())})
json.dump(entries, open(out, 'w'), ensure_ascii=False, indent=1)
print(len(entries), 'changed class strings;', sum(1 for e in entries if e['inBase'] == 0), 'exist only in the changed code')
