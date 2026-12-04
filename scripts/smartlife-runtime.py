"""Start real Home Assistant with a stable, private HTTP configuration."""
from __future__ import annotations

from datetime import UTC, datetime
import json
import os
from pathlib import Path
import runpy
import socket
import sys


def pin_http_storage(config_dir: Path, port: int, defaults: dict, version: int, minor: int) -> bool:
    if isinstance(port, bool) or not 1 <= port <= 65535:
        raise ValueError("Invalid private runtime port")
    storage = config_dir / ".storage"
    storage.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = storage / "http"
    previous = None
    if target.exists():
        previous = json.loads(target.read_text(encoding="utf8"))
        data = previous.get("data", {})
        stable = data.get("stable") or {}
        if (previous.get("version") == version and previous.get("minor_version") == minor
                and stable.get("server_host") == ["127.0.0.1"] and stable.get("server_port") == port
                and not stable.get("ssl_certificate") and stable.get("error") is None
                and data.get("pending") is None and data.get("yaml_migration_done") is True):
            return False
        backup = storage / "http.before-wesetup-pin"
        try:
            with backup.open("x", encoding="utf8") as output:
                output.write(json.dumps(previous, ensure_ascii=False))
            backup.chmod(0o600)
        except FileExistsError:
            pass
    stable = {
        **defaults, "server_host": ["127.0.0.1"], "server_port": port,
        "created_at": datetime.now(UTC).isoformat(), "error": None, "error_message": None,
    }
    document = {
        "version": version, "minor_version": minor, "key": "http",
        "data": {"stable": stable, "pending": None, "yaml_migration_done": True},
    }
    temporary = storage / f".http-wesetup-{os.getpid()}"
    try:
        with temporary.open("x", encoding="utf8") as output:
            temporary.chmod(0o600)
            json.dump(document, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return True


def install_listener_guard(port: int):
    """Fail closed if HA recovery tries a public or another tenant's TCP port."""
    original = socket.socket.listen

    def private_listen(sock, backlog=socket.SOMAXCONN):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            address = sock.getsockname()
            if address[0] not in ("127.0.0.1", "::1") or address[1] != port:
                raise PermissionError("WeSetup runtime only permits its assigned loopback listener")
        return original(sock, backlog)

    socket.socket.listen = private_listen
    return original


def main() -> None:
    os.umask(0o077)
    port = int(os.environ["WESETUP_SMARTLIFE_PORT"])
    if not 1 <= port <= 65535:
        raise ValueError("Invalid private runtime port")
    config_dir = Path(sys.argv[sys.argv.index("--config") + 1]).resolve()
    install_listener_guard(port)
    # Derive the envelope/schema from the pinned HA release, not copied defaults.
    from homeassistant.components.http.config import (
        HTTP_STORAGE_SCHEMA, STORAGE_MINOR_VERSION, STORAGE_VERSION,
    )
    defaults = HTTP_STORAGE_SCHEMA({"server_host": ["127.0.0.1"], "server_port": port})
    pin_http_storage(config_dir, port, defaults, STORAGE_VERSION, STORAGE_MINOR_VERSION)
    runpy.run_module("homeassistant", run_name="__main__", alter_sys=True)


if __name__ == "__main__":
    main()
