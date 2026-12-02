"""Copy the shared label templates and generate native ru/en/uz resources."""
import json
from pathlib import Path
import shutil

root = Path(__file__).resolve().parents[1]
templates = root / 'Resources/Templates'
templates.mkdir(parents=True, exist_ok=True)
source = root.parent / 'setup-helper/app/src/main/assets/templates'
files = sorted(source.glob('*.json'))
assert len(files) == 12
for file in files:
    shutil.copyfile(file, templates / file.name)
translations = {}
for line in (root / 'scripts/localization.tsv').read_text(encoding='utf-8').splitlines():
    if not line or line.startswith('#'):
        continue
    key, ru, en, uz = line.split('|')
    assert key not in translations, key
    translations[key] = [ru, en, uz]
for file in files:
    template = json.loads(file.read_text(encoding='utf-8-sig'))
    for text in [template['title'], *[f['label'] for f in template['fields']]]:
        assert text in translations, 'Missing template localization: ' + text
for index, locale in enumerate(['ru', 'en', 'uz']):
    folder = root / 'Resources' / (locale + '.lproj')
    folder.mkdir(exist_ok=True)
    def quoted(value):
        return json.dumps(value, ensure_ascii=False)
    (folder / 'Localizable.strings').write_text('\n'.join(quoted(key) + ' = ' + quoted(values[index]) + ';' for key, values in translations.items()) + '\n', encoding='utf-8', newline='\n')
    (folder / 'InfoPlist.strings').write_text('"NSBluetoothAlwaysUsageDescription" = ' + quoted(translations['bluetoothPurpose'][index]) + ';\n"CFBundleDisplayName" = ' + quoted(translations['appName'][index]) + ';\n', encoding='utf-8', newline='\n')
print('Prepared 12 templates and', len(translations), 'strings in ru/en/uz')
