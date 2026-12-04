const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const directory = path.join(__dirname, 'raw');
const commands = [
  ['typecheck', process.execPath, ['--max-old-space-size=8192', './node_modules/typescript/bin/tsc', '--noEmit', '--skipLibCheck', '--incremental', '--tsBuildInfoFile', 'tsconfig.typecheck.tsbuildinfo', '-p', 'tsconfig.typecheck.json']],
  ['targeted-gate', process.execPath, ['scripts/test-changed.mjs']],
  ['coordinator', process.execPath, ['--test', 'scripts/smartlife-bridge.test.mjs']],
  ['private-http', 'python', ['-B', 'scripts/smartlife-runtime.test.py']],
  ['i18n-contract', process.execPath, ['scripts/i18n-types.mjs', '--check']],
];
const results = [];
for (const [name, executable, args] of commands) {
  const started = Date.now();
  const result = spawnSync(executable, args, { encoding: 'utf8', windowsHide: true });
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').replace(/\r\n/g, '\n').trimEnd() + '\n';
  fs.writeFileSync(path.join(directory, name + '.log'), output);
  const evidence = { check: name, command: path.basename(executable) + ' ' + args.join(' '), exitCode: result.status, durationMs: Date.now() - started };
  results.push(evidence);
  console.log(JSON.stringify(evidence));
  if (result.status !== 0) { console.error(output); process.exitCode = 1; break; }
}
fs.writeFileSync(path.join(directory, 'local-verification.json'), JSON.stringify({ node: process.version, results }, null, 2) + '\n');
