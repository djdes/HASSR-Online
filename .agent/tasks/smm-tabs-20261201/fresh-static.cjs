const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const locales = ['ru','en','uz'].map(l=>JSON.parse(read(`src/i18n/messages/${l}.json`)));
const keys = Object.keys(locales[0].smmWorkspace).sort();
for (const locale of locales) {
  assert.deepEqual(Object.keys(locale.smmWorkspace).sort(),keys);
  for(const key of keys) assert.ok(locale.smmWorkspace[key].trim());
  assert.equal(locale.rootNavigation.maxChannel,locale.smmWorkspace.title);
}
assert.equal(locales[0].smmWorkspace.title,'СММ');
const changed = cp.execFileSync('git',['diff','--name-only','--','src'],{cwd:root,encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
assert.equal(changed.some(p=>p.startsWith('src/app/api/') || p.startsWith('src/lib/')),false);
const sourceHashes = Object.fromEntries(changed.map(p=>[p,crypto.createHash('sha256').update(read(p)).digest('hex')]));
const result={pass:true,checks:['RU/EN/UZ workspace namespace key parity and nonempty values','menu matches page title in all three locales','Russian title is СММ','no API or business logic source changes'],head:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),changedSourceFiles:changed,sourceHashes};
fs.writeFileSync(path.join(__dirname,'fresh-static-result.json'),JSON.stringify(result,null,2));
console.log('Static PASS: 4 checks');
