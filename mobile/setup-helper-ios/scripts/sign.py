"""Manual-distribution signing on an ephemeral macOS runner. Never logs private material."""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
temp = Path(os.environ['RUNNER_TEMP']) / 'setup-helper-ios-signing'
keychain = temp / 'release.keychain-db'


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


if '--cleanup' in sys.argv:
    if keychain.exists():
        subprocess.run(['security', 'delete-keychain', str(keychain)], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    profile_marker = temp / 'installed-profile.txt'
    if profile_marker.exists():
        Path(profile_marker.read_text()).unlink(missing_ok=True)
    if temp.exists():
        shutil.rmtree(temp)
    sys.exit(0)

team = os.environ['SETUP_HELPER_APPLE_TEAM_ID']
build = os.environ['BUILD_NUMBER']
assert re.fullmatch(r'[A-Z0-9]{10}', team), 'Invalid Apple Team ID'
assert re.fullmatch(r'[1-9][0-9]{0,8}', build), 'Invalid build number'
temp.mkdir(mode=0o700, parents=True, exist_ok=True)
p12 = temp / 'distribution.p12'
profile_file = temp / 'distribution.mobileprovision'
p12.write_bytes(base64.b64decode(os.environ['SETUP_HELPER_IOS_P12_BASE64'], validate=True))
profile_file.write_bytes(base64.b64decode(os.environ['SETUP_HELPER_IOS_PROFILE_BASE64'], validate=True))
profile = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', str(profile_file)]))
assert profile['TeamIdentifier'] == [team], 'Profile belongs to another Apple team'
assert profile['Entitlements']['application-identifier'] == team + '.ru.wesetup.helper', 'Profile is not for Setup Helper'
assert not profile['Entitlements'].get('get-task-allow', True), 'Development profile is not allowed'
assert not profile.get('ProvisionedDevices') and not profile.get('ProvisionsAllDevices'), 'An App Store distribution profile is required'
assert profile['ExpirationDate'] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None), 'Profile expired'
password = secrets.token_urlsafe(32)
run('security', 'create-keychain', '-p', password, str(keychain), stdout=subprocess.DEVNULL)
run('security', 'set-keychain-settings', '-lut', '21600', str(keychain))
run('security', 'unlock-keychain', '-p', password, str(keychain))
run('security', 'import', str(p12), '-k', str(keychain), '-P', os.environ['SETUP_HELPER_IOS_P12_PASSWORD'], '-T', '/usr/bin/codesign', '-T', '/usr/bin/security', stdout=subprocess.DEVNULL)
run('security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', password, str(keychain), stdout=subprocess.DEVNULL)
run('security', 'list-keychains', '-d', 'user', '-s', str(keychain))
identities = subprocess.check_output(['security', 'find-identity', '-v', '-p', 'codesigning', str(keychain)], text=True)
assert 'Apple Distribution:' in identities or 'iPhone Distribution:' in identities, 'No valid Apple distribution identity in P12'
folder = Path.home() / 'Library/MobileDevice/Provisioning Profiles'
folder.mkdir(parents=True, exist_ok=True)
installed = folder / (profile['UUID'] + '.mobileprovision')
shutil.copyfile(profile_file, installed)
(temp / 'installed-profile.txt').write_text(str(installed))
export_options = temp / 'ExportOptions.plist'
export_options.write_bytes(plistlib.dumps({'method': 'app-store-connect', 'teamID': team, 'signingStyle': 'manual', 'signingCertificate': 'Apple Distribution', 'provisioningProfiles': {'ru.wesetup.helper': profile['Name']}, 'uploadSymbols': True}))
archive = root / 'build/SetupHelper.xcarchive'
export = root / 'build/export'
run('xcodebuild', 'archive', '-project', str(root / 'SetupHelper.xcodeproj'), '-scheme', 'SetupHelper', '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', str(archive),
    'DEVELOPMENT_TEAM=' + team, 'CODE_SIGN_STYLE=Manual', 'CODE_SIGN_IDENTITY=Apple Distribution', 'PROVISIONING_PROFILE_SPECIFIER=' + profile['Name'], 'CURRENT_PROJECT_VERSION=' + build)
run('xcodebuild', '-exportArchive', '-archivePath', str(archive), '-exportPath', str(export), '-exportOptionsPlist', str(export_options))
ipa = export / 'SetupHelper.ipa'
assert ipa.exists(), 'No IPA produced'
check = temp / 'verify'
with zipfile.ZipFile(ipa) as archive_zip:
    archive_zip.extractall(check)
app = check / 'Payload/SetupHelper.app'
run('codesign', '--verify', '--deep', '--strict', str(app))
info = plistlib.loads((app / 'Info.plist').read_bytes())
assert info['CFBundleIdentifier'] == 'ru.wesetup.helper' and info['CFBundleShortVersionString'] == '1.0.0' and info['CFBundleVersion'] == build
actual_profile = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', str(app / 'embedded.mobileprovision')]))
assert actual_profile['UUID'] == profile['UUID']
entitlements = plistlib.loads(subprocess.check_output(['codesign', '-d', '--entitlements', ':-', str(app)], stderr=subprocess.DEVNULL))
assert entitlements.get('application-identifier') == team + '.ru.wesetup.helper' and not entitlements.get('get-task-allow', False)
privacy = plistlib.loads((app / 'PrivacyInfo.xcprivacy').read_bytes())
assert privacy['NSPrivacyTracking'] is False
manifest = {'applicationId': info['CFBundleIdentifier'], 'version': info['CFBundleShortVersionString'], 'buildNumber': build, 'sourceCommit': os.environ['GITHUB_SHA'], 'verification': 'codesign --verify --deep --strict; profile UUID, app ID, version, build and entitlements verified', 'artifacts': [{'file': ipa.name, 'bytes': ipa.stat().st_size, 'sha256': hashlib.sha256(ipa.read_bytes()).hexdigest()}]}
(root / 'build/release-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
