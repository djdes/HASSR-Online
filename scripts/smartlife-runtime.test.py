"""Regressions for five-minute HTTP rollback without provider credentials."""
import importlib.util
import json
from pathlib import Path
import socket
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("smartlife_runtime", Path(__file__).with_name("smartlife-runtime.py"))
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class RuntimeTests(unittest.TestCase):
    def test_expired_http_trial_is_repaired_without_changing_authorization(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            storage = root / ".storage"
            storage.mkdir()
            auth = storage / "auth"
            auth.write_text('"existing-owner-fixture"')
            entries = storage / "core.config_entries"
            entries.write_text('"existing-connected-device-fixture"')
            old = {"version": 3, "minor_version": 2, "key": "http", "data": {
                "stable": {"server_port": 8123}, "pending": {"server_port": 44321, "error": "trial_expired"},
                "yaml_migration_done": True,
            }}
            (storage / "http").write_text(json.dumps(old))
            self.assertTrue(runtime.pin_http_storage(root, 44321, {"ssl_profile": "fixture"}, 3, 2))
            result = json.loads((storage / "http").read_text())
            self.assertEqual(result["data"]["stable"]["server_host"], ["127.0.0.1"])
            self.assertEqual(result["data"]["stable"]["server_port"], 44321)
            self.assertIsNone(result["data"]["pending"])
            self.assertTrue(result["data"]["yaml_migration_done"])
            self.assertEqual(json.loads((storage / "http.before-wesetup-pin").read_text()), old)
            self.assertEqual(auth.read_text(), '"existing-owner-fixture"')
            self.assertEqual(entries.read_text(), '"existing-connected-device-fixture"')
            before = (storage / "http").read_bytes()
            self.assertFalse(runtime.pin_http_storage(root, 44321, {"ssl_profile": "fixture"}, 3, 2))
            self.assertEqual((storage / "http").read_bytes(), before)

    def test_fresh_runtime_has_no_unconfirmed_http_trial(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime.pin_http_storage(root, 44322, {"ssl_profile": "fixture"}, 3, 2)
            result = json.loads((root / ".storage/http").read_text())
            self.assertEqual(result["key"], "http")
            self.assertEqual(result["data"]["stable"]["server_port"], 44322)
            self.assertIsNone(result["data"]["pending"])
            with self.assertRaises(ValueError):
                runtime.pin_http_storage(root, 0, {}, 3, 2)

    def test_only_the_assigned_loopback_tcp_listener_is_permitted(self):
        with socket.socket() as private, socket.socket() as public, socket.socket() as foreign:
            private.bind(("127.0.0.1", 0))
            public.bind(("0.0.0.0", 0))
            foreign.bind(("127.0.0.1", 0))
            original = runtime.install_listener_guard(private.getsockname()[1])
            try:
                private.listen()
                with self.assertRaises(PermissionError):
                    public.listen()
                with self.assertRaises(PermissionError):
                    foreign.listen()
            finally:
                socket.socket.listen = original


if __name__ == "__main__":
    unittest.main()
