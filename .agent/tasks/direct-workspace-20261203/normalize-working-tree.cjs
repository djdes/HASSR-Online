const fs = require('node:fs');
const cp = require('node:child_process');
// Test fixtures transform exact source snippets. Match repository LF on Windows.
for (const path of cp.execFileSync('git', ['ls-files', 'src'], {encoding:'utf8'}).trim().split('\n')) {
  if (!/\.(ts|tsx|json)$/.test(path)) continue;
  const bytes = fs.readFileSync(path);
  if (bytes.includes(0)) continue;
  const raw = bytes.toString('utf8');
  if (raw.includes('\r\n')) fs.writeFileSync(path, raw.replaceAll('\r\n', '\n'));
}
