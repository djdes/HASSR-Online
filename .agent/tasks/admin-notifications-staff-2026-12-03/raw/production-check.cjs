// Read-only production verification. Credentials stay in the local, untracked env.
const fs = require('fs');
const { spawnSync } = require('child_process');
const { parse } = require('dotenv');
const env = parse(fs.readFileSync('D:/www/Wesetup.ru/.env'));
const script = `cd /var/www/wesetupru/data/www/wesetup.ru/app && node <<'JS'
require('dotenv').config({quiet:true});
const {Client}=require('pg');
const c=new Client({connectionString:process.env.DATABASE_URL_DIRECT||process.env.DATABASE_URL});
(async()=>{
 await c.connect();
 const u=(await c.query('SELECT "isRoot","platformSections","platformSalesHead","platformRoleId","sessionVersion","telegramChatId" FROM "User" WHERE id=$1 AND "organizationId"=$2',['cmwf277dq006131ts3bbfhnt5','cmwf277dm006031tsss56jbor'])).rows[0];
 const legacy=[process.env.PLATFORM_ADMIN_TELEGRAM_CHAT_ID,process.env.FEEDBACK_ADMIN_TG_CHAT_ID].filter(Boolean).flatMap(x=>x.split(',').map(s=>s.trim()));
 const audits=(await c.query('SELECT action,details FROM "AuditLog" WHERE "entityId"=$1 AND action=$2 ORDER BY "createdAt" DESC LIMIT 1',['cmwf277dq006131ts3bbfhnt5','platform.access.revoke'])).rows;
 const allowed=(await c.query('SELECT email,"isActive","isRoot","telegramChatId" FROM "User" WHERE lower(email) IN ($1,$2)',['admin@wesetup.ru','alexey@wesetup.ru'])).rows.map(x=>({email:x.email,isActive:x.isActive,isRoot:x.isRoot,telegramLinked:Boolean(x.telegramChatId)}));
 console.log(JSON.stringify({organizationId:'cmwf277dm006031tsss56jbor',checkedAt:new Date().toISOString(),user:{isRoot:u.isRoot,platformSections:u.platformSections,platformSalesHead:u.platformSalesHead,platformRoleId:u.platformRoleId,sessionVersion:u.sessionVersion},customerChatInLegacyEnv:legacy.includes(u.telegramChatId),audit:audits[0],allowed},null,2));
 await c.end();
})().catch(err=>{console.error(err.message);process.exit(1)});
JS
`;
const r = spawnSync('C:/ProgramData/chocolatey/bin/plink.exe', ['-batch','-hostkey','ssh-ed25519 255 SHA256:NwU1dGS29JAjs2K5LfEtu3DLFgg04yo7ZEA4iOGkM6E','-P','22','-l','wesetupru','-pw',env.WESETUP_SSH_PASSWORD,'wesetup.ru','bash -s'], {input:script,encoding:'utf8',timeout:20000});
if (r.status !== 0) throw Error(r.stderr || 'Production check failed');
const report = JSON.parse(r.stdout.trim());
if (report.user.platformSections.length || report.user.platformSalesHead || report.customerChatInLegacyEnv || report.audit?.action !== 'platform.access.revoke') throw Error('Revocation check failed');
fs.writeFileSync(__dirname + '/production-check.json', JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
