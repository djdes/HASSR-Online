"""Fresh checks of the current workflow and handoff contract, independent of CI."""
import json
from pathlib import Path
import subprocess
import yaml

repo = Path(__file__).resolve().parents[3]
task = Path(__file__).resolve().parent
raw = task / 'raw'
raw.mkdir(exist_ok=True)
workflow = yaml.safe_load((repo / '.github/workflows/setup-helper-ios.yml').read_text(encoding='utf-8'))
project = yaml.safe_load((repo / 'mobile/setup-helper-ios/project.yml').read_text(encoding='utf-8'))
assert str(project['targets']['SetupHelper']['settings']['base']['TARGETED_DEVICE_FAMILY']) == '1'
steps = workflow['jobs']['test']['steps']
device = next(step['run'] for step in steps if 'Release для физического' in step.get('name', ''))
assert '-sdk iphoneos' in device and "'generic/platform=iOS'" in device
assert 'ARCHS=arm64' in device and 'CODE_SIGNING_ALLOWED=NO' in device
assert 'Release-iphoneos/SetupHelper.app' in device
assert not any('secrets.' in str(step) for step in steps)
assert any(step.get('with', {}).get('name', '').startswith('setup-helper-ios-altstore-') for step in steps)
assert workflow['jobs']['sign']['if'].endswith("github.ref == 'refs/heads/master'")
assert workflow['jobs']['sign']['needs'] == 'test'
guide = (repo / 'mobile/setup-helper-ios/ALTSTORE-WINDOWS.md').read_text(encoding='utf-8')
for text in ['iOS 17', 'Classic', 'Windows', 'Developer Mode', 'My Apps', 'Refresh All',
             '7 дней', '3 активных', 'BLE', 'TSPL', 'не проверены', 'без подписи Apple']:
    assert text in guide, text
result = subprocess.run(['python', '-m', 'unittest', 'discover', '-s',
                         'mobile/setup-helper-ios/scripts', '-p', 'test_package_altstore.py', '-v'],
                        cwd=repo, capture_output=True, text=True)
(raw / 'python-tests-fresh.txt').write_text(result.stdout + result.stderr, encoding='utf-8')
assert result.returncode == 0, result.stderr
report = {'workflowDeviceTarget': 'PASS', 'secretsNotRequired': 'PASS',
          'existingAppStoreSigningPreserved': 'PASS', 'windowsGuide': 'PASS',
          'packagingNegativeTests': 'PASS', 'physicalInstallAndPrinting': 'UNVERIFIED'}
(raw / 'local-verification.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, indent=2))
