#!/usr/bin/env python3
"""Validate the experimental Windows bundle and reject altered Bun archives."""
import hashlib
import json
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUNDLE = ROOT / 'installer/windows/tab-autopilot-windows-test.zip'
EXPECTED_BUN_SHA256 = json.loads((ROOT / 'installer/windows/bun-release.json').read_text())['windowsX64Sha256']
expected = {
    'install.ps1': ROOT / 'installer/windows/install.ps1',
    'README.md': ROOT / 'installer/windows/README.md',
    'LICENSE.txt': ROOT / 'LICENSE.txt',
    'bun-release.json': ROOT / 'installer/windows/bun-release.json',
    'uninstall.ps1': ROOT / 'installer/windows/uninstall.ps1',
    'probe-ipc.js': ROOT / 'installer/windows/probe-ipc.js',
    'BUN-LICENSE.md': ROOT / 'installer/windows/BUN-LICENSE.md',
    'payload/tab-autopilot-helper.js': ROOT / 'native-host/tab-autopilot-helper.js',
    'payload/browser-mcp.js': ROOT / 'native-host/browser-mcp.js',
    'payload/protocol-version.json': ROOT / 'native-host/protocol-version.json',
    'payload/tab-autopilot-test.zip': ROOT / 'tab-autopilot-test.zip',
}
with zipfile.ZipFile(BUNDLE) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == set(expected) | {'payload/bun-windows-x64.zip'}
    for name, source in expected.items():
        assert archive.read(name) == source.read_bytes(), name
    assert hashlib.sha256(archive.read('payload/bun-windows-x64.zip')).hexdigest() == EXPECTED_BUN_SHA256
    assert json.loads(archive.read('payload/protocol-version.json')) == json.loads((ROOT / 'native-host/protocol-version.json').read_text())
with tempfile.TemporaryDirectory(prefix='tab-autopilot-win-test-') as tmp:
    wrong = Path(tmp) / 'wrong.zip'
    wrong.write_bytes(b'not the official Bun archive')
    output = Path(tmp) / 'unexpected.zip'
    result = subprocess.run(['python3', str(ROOT / 'installer/windows/build-test-bundle.py'), '--bun-archive', str(wrong), '--output', str(output)], capture_output=True, text=True)
    assert result.returncode != 0 and 'SHA-256' in result.stderr and not output.exists()
print('Windows test bundle content, protocol version, Bun checksum and tamper rejection passed')
