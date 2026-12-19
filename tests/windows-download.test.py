#!/usr/bin/env python3
"""Exercise the PowerShell download bootstrap without network or Windows registry writes."""
import base64
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
pwsh = shutil.which('pwsh') or '/tmp/tab-autopilot-pwsh/pwsh'
if not Path(pwsh).is_file():
    raise SystemExit('PowerShell is required to run this test.')

with tempfile.TemporaryDirectory(prefix='tab-autopilot-download-test-') as tmp:
    work = Path(tmp)
    bun = work / 'bun.zip'
    with zipfile.ZipFile(bun, 'w') as archive:
        archive.writestr('bun-windows-x64/bun.exe', b'test executable')
    checksum = hashlib.sha256(bun.read_bytes()).hexdigest()
    source = work / 'source.zip'
    files = [
        'installer/windows/install.ps1', 'installer/windows/uninstall.ps1',
        'installer/windows/probe-ipc.js', 'installer/windows/BUN-LICENSE.md',
        'native-host/tab-autopilot-helper.js', 'native-host/browser-mcp.js',
        'native-host/protocol-version.json',
    ]
    with zipfile.ZipFile(source, 'w') as archive:
        for name in files:
            archive.write(ROOT / name, 'snapshot/' + name)
        archive.writestr('snapshot/installer/windows/bun-release.json', json.dumps({
            'version': '1.4.4', 'windowsX64Sha256': checksum,
        }))
    appdata = work / 'appdata'
    appdata.mkdir()
    registry = work / 'registry'
    registry.mkdir()
    tempdir = work / 'temp'
    tempdir.mkdir()
    script = r'''
$ErrorActionPreference = 'Continue'
New-PSDrive -Name HKCU -PSProvider FileSystem -Root $env:MOCK_REGISTRY | Out-Null
function Invoke-RestMethod { param($Uri, $Headers, [switch]$UseBasicParsing)
    if ($Uri -ne 'https://api.github.com/repos/chtisgit/firefox-tab-autopilot/commits/windows') { throw "Unexpected API: $Uri" }
    return @{ sha = ('a' * 40) }
}
function Invoke-WebRequest { param($Uri, $Headers, [switch]$UseBasicParsing, $OutFile)
    if ($Uri -eq ('https://github.com/chtisgit/firefox-tab-autopilot/archive/' + ('a' * 40) + '.zip')) {
        Copy-Item $env:MOCK_SOURCE $OutFile
    } elseif ($Uri -eq 'https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-windows-x64.zip') {
        Copy-Item $env:MOCK_BUN $OutFile
    } else { throw "Unexpected download: $Uri" }
}
function New-Item { param($Path, $ItemType, [switch]$Force)
    if ($Path -like 'HKCU:*') { $ItemType = 'Directory' }
    Microsoft.PowerShell.Management\New-Item -Path $Path -ItemType $ItemType -Force:$Force
}
function Set-Item { param($Path, $Value)
    if ($Path -notlike 'HKCU:*') { throw "Unexpected registry write: $Path" }
    [IO.File]::WriteAllText($env:MOCK_REGISTRY_VALUE, $Value)
}
try {
    Get-Content -LiteralPath $env:MOCK_INSTALLER -Raw | Invoke-Expression
    if ($env:MOCK_EXPECT_FAILURE -eq 'yes') { throw 'Expected checksum failure' }
    if ($ErrorActionPreference -ne 'Continue') { throw 'Caller preference changed' }
    if ([IO.File]::ReadAllText($env:MOCK_REGISTRY_VALUE) -ne (Join-Path $env:LOCALAPPDATA 'TabAutopilot/tab_autopilot_helper.json')) { throw 'Incorrect registration' }
} catch {
    if ($env:MOCK_EXPECT_FAILURE -eq 'yes' -and $_.Exception.Message -like '*SHA-256 verification*') { exit 0 }
    Write-Error $_; exit 1
}
'''
    encoded = base64.b64encode(script.encode('utf-16-le')).decode('ascii')
    env = os.environ | {
        'LOCALAPPDATA': str(appdata), 'TMPDIR': str(tempdir),
        'XDG_CACHE_HOME': str(work / 'cache'), 'XDG_CONFIG_HOME': str(work / 'config'),
        'XDG_DATA_HOME': str(work / 'data'), 'MOCK_REGISTRY': str(registry),
        'MOCK_REGISTRY_VALUE': str(work / 'registry-value'), 'MOCK_SOURCE': str(source),
        'MOCK_BUN': str(bun), 'MOCK_INSTALLER': str(ROOT / 'installer/windows/install.ps1'),
    }
    for fail in (True, False):
        if fail:
            bun.write_bytes(bun.read_bytes() + b'tampered')
        else:
            bun.write_bytes(bun.read_bytes()[:-8])
        env['MOCK_EXPECT_FAILURE'] = 'yes' if fail else 'no'
        result = subprocess.run([pwsh, '-NoProfile', '-EncodedCommand', encoded], env=env, capture_output=True, text=True)
        assert result.returncode == 0, result.stdout + result.stderr
        assert not list(tempdir.iterdir()), 'Temporary installer files were left behind'
        if fail:
            assert not (appdata / 'TabAutopilot').exists()
    assert (appdata / 'TabAutopilot/tab-autopilot-helper.js').read_bytes() == (ROOT / 'native-host/tab-autopilot-helper.js').read_bytes()
    assert (appdata / 'TabAutopilot/bun.exe').read_bytes() == b'test executable'
print('Windows download bootstrap, checksum rejection, registration and cleanup passed')
