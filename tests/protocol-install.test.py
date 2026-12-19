#!/usr/bin/env python3
"""Exercise installation, legacy upgrades and integrity checks in temporary homes."""
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INSTALLER = ROOT / 'installer/linux/install.js'
LEGACY_FILES = ('tab-autopilot-helper.js', 'browser-mcp.js', 'uninstall.js', 'launch-helper.sh')

def digest(data):
    return hashlib.sha256(data).hexdigest()

def run(runtime, home, script, success=True):
    source = f"require('node:os').homedir = () => {json.dumps(str(home))}; require({json.dumps(str(script))});"
    result = subprocess.run([runtime, '-e', source], text=True, capture_output=True)
    assert (result.returncode == 0) == success, (runtime, result.returncode, result.stdout, result.stderr)
    return result

for runtime in filter(None, (shutil.which('node'), shutil.which('bun'))):
    with tempfile.TemporaryDirectory(prefix='tab-autopilot-install-') as tmp:
        home = Path(tmp)
        directory = home / '.config/firefox-tab-autopilot'
        marker = directory / 'install-manifest.json'
        registration = home / '.mozilla/native-messaging-hosts/tab_autopilot_helper.json'
        # Simulate the previous installer's integrity manifest, without a version file.
        directory.mkdir(parents=True)
        files = {}
        for name in LEGACY_FILES:
            source = ROOT / ('installer/linux' if name == 'uninstall.js' else 'native-host') / name
            data = b'#!/bin/sh\n' if name == 'launch-helper.sh' else source.read_bytes()
            (directory / name).write_bytes(data)
            files[name] = digest(data)
        marker.write_text(json.dumps({'version': 1, 'files': files}))
        run(runtime, home, INSTALLER)
        assert json.loads(marker.read_text())['files']['protocol-version.json'] == digest((directory / 'protocol-version.json').read_bytes())
        assert json.loads((directory / 'protocol-version.json').read_text()) == json.loads((ROOT / 'native-host/protocol-version.json').read_text())
        assert json.loads(registration.read_text())['name'] == 'tab_autopilot_helper'
        run(runtime, home, INSTALLER)
        (directory / 'protocol-version.json').write_text('locally modified')
        assert 'modified' in run(runtime, home, INSTALLER, False).stderr
        assert 'modified' in run(runtime, home, directory / 'uninstall.js', False).stderr
        shutil.copyfile(ROOT / 'native-host/protocol-version.json', directory / 'protocol-version.json')
        run(runtime, home, directory / 'uninstall.js')
        assert not registration.exists() and not directory.exists()
        run(runtime, home, INSTALLER)
        run(runtime, home, directory / 'uninstall.js')
        print(f'{runtime}: legacy upgrade, reinstall, integrity protection, fresh install and uninstall passed')
