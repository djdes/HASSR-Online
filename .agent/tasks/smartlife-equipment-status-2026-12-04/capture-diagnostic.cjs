const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const probe=process.argv[2]||'diagnose.sh';
if(!['diagnose.sh','final-live.sh'].includes(probe))throw Error('Unsupported read-only probe');
const result=spawnSync(process.execPath,[path.join(process.env.TEMP,'wesetup-smartlife-ssh-live.cjs'),path.join(__dirname,'raw',probe)],{encoding:'utf8',windowsHide:true});
const output=[result.stdout,result.stderr].filter(Boolean).join('\n').replace(/\r\n/g,'\n').trimEnd()+'\n';
fs.writeFileSync(path.join(__dirname,'raw',probe==='final-live.sh'?'live-verification.log':'production-diagnostic.log'),output);
process.stdout.write(output);process.exitCode=result.status??1;
