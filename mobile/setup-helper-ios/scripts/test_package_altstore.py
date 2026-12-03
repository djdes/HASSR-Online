"""Reject non-installable simulator/debug payloads before handing an IPA to a user."""
import importlib.util
from pathlib import Path
import plistlib
import struct
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('package_altstore', Path(__file__).with_name('package-altstore.py'))
packager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packager)


class PackageTests(unittest.TestCase):
    def make_ipa(self, path, *, platform=2, cpu=0x0100000C, execute=True, extra=None, family=(1,)):
        prefix = 'Payload/SetupHelper.app/'
        binary = struct.pack('<8I', 0xFEEDFACF, cpu, 0, 2, 1, 24, 0, 0)
        binary += struct.pack('<6I', 0x32, 24, platform, 17 << 16, 26 << 16, 0)
        info = {'CFBundleIdentifier': 'ru.wesetup.helper', 'CFBundleExecutable': 'SetupHelper',
                'CFBundlePackageType': 'APPL', 'DTPlatformName': 'iphoneos',
                'CFBundleSupportedPlatforms': ['iPhoneOS'], 'UIDeviceFamily': list(family),
                'MinimumOSVersion': '17.0', 'NSBluetoothAlwaysUsageDescription': 'Print labels',
                'CFBundleShortVersionString': '1.0.0', 'CFBundleVersion': '10'}
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr(prefix + 'Info.plist', plistlib.dumps(info))
            entry = zipfile.ZipInfo(prefix + 'SetupHelper')
            entry.external_attr = (0o100755 if execute else 0o100644) << 16
            archive.writestr(entry, binary)
            archive.writestr(prefix + 'PrivacyInfo.xcprivacy', plistlib.dumps({}))
            archive.writestr(prefix + 'Assets.car', b'fixture')
            for index in range(12):
                archive.writestr(prefix + f'Templates/{index}.json', '{}')
            for locale in ['ru', 'en', 'uz']:
                for name in ['Localizable.strings', 'InfoPlist.strings']:
                    archive.writestr(prefix + locale + '.lproj/' + name, b'fixture')
            if extra:
                archive.writestr(extra, b'fixture')

    def test_device_fixture_is_recognized(self):
        with tempfile.TemporaryDirectory() as folder:
            ipa = Path(folder) / 'device.ipa'
            self.make_ipa(ipa)
            self.assertEqual(packager.inspect_ipa(ipa)['platform'], 'iPhoneOS')

    def test_simulator_rejected_even_with_device_plist(self):
        with tempfile.TemporaryDirectory() as folder:
            ipa = Path(folder) / 'simulator.ipa'
            self.make_ipa(ipa, platform=7)
            with self.assertRaisesRegex(ValueError, 'simulator'):
                packager.inspect_ipa(ipa)

    def test_intel_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            ipa = Path(folder) / 'intel.ipa'
            self.make_ipa(ipa, cpu=0x01000007)
            with self.assertRaisesRegex(ValueError, 'arm64'):
                packager.inspect_ipa(ipa)

    def test_unexpected_ipad_support_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            ipa = Path(folder) / 'universal.ipa'
            self.make_ipa(ipa, family=(1, 2))
            with self.assertRaisesRegex(ValueError, 'Expected iPhone app'):
                packager.inspect_ipa(ipa)

    def test_missing_executable_permissions_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            ipa = Path(folder) / 'permissions.ipa'
            self.make_ipa(ipa, execute=False)
            with self.assertRaisesRegex(ValueError, 'permissions'):
                packager.inspect_ipa(ipa)

    def test_secrets_and_unsafe_paths_rejected(self):
        for name in ['Payload/SetupHelper.app/key.p12', 'Payload/SetupHelper.app/../escape',
                     'Payload/SetupHelper.app/embedded.mobileprovision']:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as folder:
                ipa = Path(folder) / 'unsafe.ipa'
                self.make_ipa(ipa, extra=name)
                with self.assertRaises(ValueError):
                    packager.inspect_ipa(ipa)

    def test_truncated_commands_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Truncated'):
            packager.inspect_macho(struct.pack('<8I', 0xFEEDFACF, 0x0100000C, 0, 2, 1, 24, 0, 0))


if __name__ == '__main__':
    unittest.main()
