"""Independently verify downloaded binary data, not CI names or builder claims."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import plistlib
import struct
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument('folder', type=Path)
args = parser.parse_args()
folder = args.folder
manifest = json.loads((folder / 'altstore-manifest.json').read_text(encoding='utf-8'))
ipa = folder / 'SetupHelper-AltStore.ipa'
assert hashlib.sha256(ipa.read_bytes()).hexdigest() == manifest['sha256']
assert ipa.stat().st_size == manifest['bytes']
assert manifest['signing'] == 'unsigned-for-altstore-personal-signing'
assert manifest['installationVerified'] is False and manifest['physicalPrintingVerified'] is False
for line in (folder / 'SHA256SUMS.txt').read_text(encoding='utf-8').splitlines():
    digest, name = line.split('  ', 1)
    assert PurePosixPath(name).name == name
    assert hashlib.sha256((folder / name).read_bytes()).hexdigest() == digest
with zipfile.ZipFile(ipa) as archive:
    assert archive.testzip() is None
    prefix = 'Payload/SetupHelper.app/'
    names = archive.namelist()
    assert all(name.startswith(prefix) and '..' not in PurePosixPath(name).parts for name in names)
    assert not any(name.endswith(('.p12', '.p8', '.mobileprovision')) or '_CodeSignature/' in name for name in names)
    info = plistlib.loads(archive.read(prefix + 'Info.plist'))
    assert info['CFBundleIdentifier'] == 'ru.wesetup.helper'
    assert info['DTPlatformName'] == 'iphoneos' and info['MinimumOSVersion'] == '17.0'
    assert info['UIDeviceFamily'] == [1]
    executable = archive.getinfo(prefix + 'SetupHelper')
    assert executable.external_attr >> 16 & 0o111
    binary = archive.read(executable)
    header = struct.unpack_from('<8I', binary)
    assert header[0] == 0xFEEDFACF and header[1] == 0x0100000C and header[3] == 2
    offset, platforms = 32, []
    for _ in range(header[4]):
        command, size = struct.unpack_from('<II', binary, offset)
        if command == 0x32:
            platforms.append(struct.unpack_from('<II', binary, offset + 8))
        offset += size
    assert platforms == [(2, 17 << 16)], platforms
    repo = Path(__file__).resolve().parents[3]
    templates = repo / 'mobile/setup-helper/app/src/main/assets/templates'
    for source in templates.glob('*.json'):
        assert json.loads(archive.read(prefix + 'Templates/' + source.name).decode('utf-8-sig')) == json.loads(source.read_text(encoding='utf-8-sig'))
    assert len(list(templates.glob('*.json'))) == 12
    for locale in ['ru', 'en', 'uz']:
        assert prefix + locale + '.lproj/Localizable.strings' in names
    assert prefix + 'PrivacyInfo.xcprivacy' in names and prefix + 'Assets.car' in names
report = {'ipa': str(ipa), 'sha256': manifest['sha256'], 'sourceCommit': manifest['sourceCommit'],
          'architecture': 'arm64', 'platform': 'iPhoneOS', 'minimumIOS': '17.0',
          'binaryAndResources': 'PASS', 'checksums': 'PASS', 'noSigningCredentials': 'PASS',
          'installationAndPhysicalPrinting': 'UNVERIFIED'}
raw = Path(__file__).resolve().parent / 'raw'
raw.mkdir(exist_ok=True)
(raw / 'delivery-verification.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, indent=2))
