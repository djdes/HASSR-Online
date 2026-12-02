import subprocess
from pathlib import Path
print('build_sha',Path('/var/www/wesetupru/data/www/wesetup.ru/app/.build-sha').read_text().strip())
p=subprocess.run(['pm2','jlist'],capture_output=True,text=True)
import json
for row in json.loads(p.stdout):
 if row['name'] in ['haccp-online','haccp-telegram-poller']:
  print(row['name'],row['pm2_env']['status'])
