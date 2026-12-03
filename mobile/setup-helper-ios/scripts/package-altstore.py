"""Package an unsigned physical-iPhone app; AltServer supplies personal signing."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import plistlib
import shutil
import stat
import struct
import zipfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inspect_macho(data):
    require(len(data) >= 32, 'Truncated Mach-O executable')
    magic, cpu, _, kind, count, size, _, _ = struct.unpack_from('<8I', data)
    require(magic == 0xFEEDFACF and cpu == 0x0100000C and kind == 2,
            'Expected an arm64 Mach-O executable for physical iPhone')
    end = 32 + size
    require(end <= len(data), 'Truncated Mach-O load commands')
    offset, versions = 32, []
    for _ in range(count):
        require(offset + 8 <= end, 'Invalid Mach-O load command')
        command, length = struct.unpack_from('<2I', data, offset)
        require(length >= 8 and offset + length <= end, 'Invalid load command size')
        if command == 0x32:  # LC_BUILD_VERSION: platform 2 is iOS, 7 is simulator.
            require(length >= 24, 'Truncated LC_BUILD_VERSION')
            platform, minimum = struct.unpack_from('<2I', data, offset + 8)
            require(platform == 2, 'Executable is not iPhoneOS (simulator is forbidden)')
            versions.append(minimum)
        offset += length
    require(offset == end and len(versions) == 1, 'Expected one iOS build version')
    version = versions[0]
    return {'architecture': 'arm64', 'platform': 'iPhoneOS',
            'minimumIOS': f'{version >> 16}.{(version >> 8) & 255}.{version & 255}'}


def inspect_ipa(ipa):
    prefix = 'Payload/SetupHelper.app/'
    with zipfile.ZipFile(ipa) as archive:
        entries = archive.infolist()
        names = [entry.filename for entry in entries]
        require(len(names) == len(set(names)), 'Duplicate ZIP entries')
        for entry in entries:
            path = PurePosixPath(entry.filename)
            require(entry.filename.startswith(prefix) and '..' not in path.parts
                    and '\\' not in entry.filename, 'Unexpected IPA path')
            require(not stat.S_ISLNK(entry.external_attr >> 16), 'Symlinks not supported')
            require(path.suffix.lower() not in {'.p12', '.p8', '.key', '.jks', '.mobileprovision'}
                    and not path.name.startswith('.env') and '_CodeSignature' not in path.parts,
                    'Signing inputs or an existing signature found in unsigned IPA')
            require(not any(part.endswith('.xctest') for part in path.parts)
                    and not path.name.endswith('.debug.dylib') and path.name != '__preview.dylib',
                    'Debug or test code is not allowed in the Release IPA')
        info = plistlib.loads(archive.read(prefix + 'Info.plist'))
        require(info['CFBundleIdentifier'] == 'ru.wesetup.helper', 'Unexpected bundle ID')
        require(info['CFBundleExecutable'] == 'SetupHelper', 'Unexpected executable')
        require(info['CFBundlePackageType'] == 'APPL', 'Not an application bundle')
        require(info['DTPlatformName'] == 'iphoneos'
                and info['CFBundleSupportedPlatforms'] == ['iPhoneOS'], 'Not a device build')
        require(info['UIDeviceFamily'] == [1], 'Expected iPhone app')
        require(info['MinimumOSVersion'] == '17.0', 'Unexpected minimum iOS version')
        require(bool(info.get('NSBluetoothAlwaysUsageDescription')), 'Missing Bluetooth purpose')
        executable = archive.getinfo(prefix + 'SetupHelper')
        require(executable.external_attr >> 16 & 0o111, 'Executable ZIP permissions missing')
        binary = inspect_macho(archive.read(executable))
        require(binary['minimumIOS'] == '17.0.0', 'Executable deployment target mismatch')
        templates = [name for name in names if name.startswith(prefix + 'Templates/')
                     and name.endswith('.json')]
        require(len(templates) == 12, 'Expected all 12 label templates')
        for name in templates:
            json.loads(archive.read(name).decode('utf-8-sig'))
        for locale in ['ru', 'en', 'uz']:
            for name in ['Localizable.strings', 'InfoPlist.strings']:
                require(prefix + locale + '.lproj/' + name in names, 'Missing localization')
        plistlib.loads(archive.read(prefix + 'PrivacyInfo.xcprivacy'))
        require(prefix + 'Assets.car' in names, 'Missing asset catalog')
        return {**binary, 'bundleID': info['CFBundleIdentifier'],
                'version': info['CFBundleShortVersionString'], 'build': info['CFBundleVersion'],
                'templates': len(templates), 'files': len(entries)}


def package(app, output, source_sha):
    require(app.is_dir() and app.name == 'SetupHelper.app', 'Missing SetupHelper.app')
    output.mkdir(parents=True, exist_ok=True)
    ipa = output / 'SetupHelper-AltStore.ipa'
    with zipfile.ZipFile(ipa, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(app.rglob('*')):
            require(not file.is_symlink(), 'Symlinks not supported')
            if file.is_file():
                archive.write(file, 'Payload/SetupHelper.app/' + file.relative_to(app).as_posix())
    try:
        details = inspect_ipa(ipa)
    except Exception:
        ipa.unlink(missing_ok=True)
        raise
    guide = output / 'ALTSTORE-WINDOWS.md'
    shutil.copyfile(Path(__file__).resolve().parents[1] / guide.name, guide)
    manifest = {**details, 'file': ipa.name, 'bytes': ipa.stat().st_size,
                'sha256': hashlib.sha256(ipa.read_bytes()).hexdigest(),
                'sourceCommit': source_sha, 'signing': 'unsigned-for-altstore-personal-signing',
                'installationVerified': False, 'physicalPrintingVerified': False}
    manifest_file = output / 'altstore-manifest.json'
    manifest_file.write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    (output / 'SHA256SUMS.txt').write_text(''.join(
        hashlib.sha256(file.read_bytes()).hexdigest() + '  ' + file.name + '\n'
        for file in [ipa, guide, manifest_file]), encoding='utf-8')
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--source-sha')
    parser.add_argument('--verify', type=Path, help='Inspect an existing IPA without extracting it')
    arguments = parser.parse_args()
    if arguments.verify:
        print(json.dumps(inspect_ipa(arguments.verify), indent=2))
    else:
        require(arguments.app and arguments.output and arguments.source_sha,
                '--app, --output and --source-sha are required')
        print(json.dumps(package(arguments.app, arguments.output, arguments.source_sha), indent=2))
