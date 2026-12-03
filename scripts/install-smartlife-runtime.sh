#!/usr/bin/env bash
# User-space dependencies only. The coordinator is started from deployed master.
set -euo pipefail
umask 077
root="${SMARTLIFE_RUNTIME_DIR:-$HOME/.local/share/wesetup-smartlife}"
mkdir -p "$root/tools"
chmod 700 "$root" "$root/tools"
export SMARTLIFE_RUNTIME_DIR="$root"

# Download the official, pinned PyPI wheel and verify its published SHA-256.
# Extract exactly one known executable; never extract archive paths wholesale.
python3 - <<'PY'
import hashlib, io, json, os, pathlib, platform, urllib.request, zipfile
root = pathlib.Path(os.environ['SMARTLIFE_RUNTIME_DIR'])
version = '0.13.12'
machine = platform.machine()
arch = {'x86_64': 'x86_64', 'aarch64': 'aarch64'}.get(machine)
if not arch:
    raise SystemExit('Unsupported architecture')
with urllib.request.urlopen(f'https://pypi.org/pypi/uv/{version}/json', timeout=30) as r:
    metadata = json.load(r)
wheel = next(item for item in metadata['urls'] if item['filename'].endswith('.whl') and f'manylinux2014_{arch}' in item['filename'])
with urllib.request.urlopen(wheel['url'], timeout=60) as r:
    blob = r.read()
if hashlib.sha256(blob).hexdigest() != wheel['digests']['sha256']:
    raise SystemExit('uv download digest mismatch')
with zipfile.ZipFile(io.BytesIO(blob)) as archive:
    executable = archive.read(f'uv-{version}.data/scripts/uv')
target = root / 'tools' / 'uv'
target.write_bytes(executable)
target.chmod(0o700)
PY

uv="$root/tools/uv"
export UV_PYTHON_INSTALL_DIR="$root/python"
export UV_CACHE_DIR="$root/cache"
"$uv" python install 3.14.2
if [[ ! -x "$root/venv/bin/python" ]]; then
  "$uv" venv --python 3.14.2 "$root/venv"
fi
"$uv" pip install --python "$root/venv/bin/python" 'homeassistant==2026.12.0'
mapfile -t requirements < <("$root/venv/bin/python" - <<'PY'
import importlib.util, json, pathlib
spec = importlib.util.find_spec('homeassistant')
base = pathlib.Path(spec.origin).parent / 'components'
for component in ['tuya', 'recorder', 'onboarding']:
    manifest = json.loads((base / component / 'manifest.json').read_text())
    for requirement in manifest.get('requirements', []):
        print(requirement)
PY
)
if (( ${#requirements[@]} )); then
  "$uv" pip install --python "$root/venv/bin/python" "${requirements[@]}"
fi
"$root/venv/bin/python" -c 'from homeassistant.const import __version__; print("Home Assistant runtime ready: " + __version__)'
