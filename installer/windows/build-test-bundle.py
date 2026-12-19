#!/usr/bin/env python3
"""Assemble an offline, version-matched experimental Windows test bundle."""
import argparse
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WINDOWS = ROOT / 'installer/windows'
BUN_RELEASE = json.loads((WINDOWS / 'bun-release.json').read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bun-archive', type=Path, required=True, help=f"Official bun-v{BUN_RELEASE['version']} bun-windows-x64.zip")
    parser.add_argument('--output', type=Path, default=WINDOWS / 'tab-autopilot-windows-test.zip')
    args = parser.parse_args()
    archive = args.bun_archive.resolve()
    checksum = hashlib.sha256()
    with archive.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            checksum.update(chunk)
    digest = checksum.hexdigest()
    if digest != BUN_RELEASE['windowsX64Sha256']:
        raise SystemExit(f"Bun archive SHA-256 does not match the pinned official bun-v{BUN_RELEASE['version']} Windows x64 release.")
    with zipfile.ZipFile(archive) as bun:
        if bun.testzip() is not None or 'bun-windows-x64/bun.exe' not in bun.namelist():
            raise SystemExit('The Bun archive is missing bun.exe or is damaged.')
    extension = ROOT / 'tab-autopilot-test.zip'
    if not extension.is_file():
        raise SystemExit('Build the matching extension first with ./build.sh.')
    version_file = ROOT / 'native-host/protocol-version.json'
    with zipfile.ZipFile(extension) as addon:
        if addon.testzip() is not None:
            raise SystemExit('The extension ZIP is damaged.')
        if json.loads(addon.read('native-host/protocol-version.json')) != json.loads(version_file.read_text()):
            raise SystemExit('The extension and helper protocol versions differ. Rebuild with ./build.sh.')
        if json.loads(addon.read('manifest.json'))['browser_specific_settings']['gecko']['id'] != 'tab-autopilot@local.invalid':
            raise SystemExit('The extension ID does not match the native host registration.')
        for name in ('manifest.json', 'sidepanel.html', 'sidebar.js', 'background.js'):
            if addon.read(name) != (ROOT / name).read_bytes():
                raise SystemExit(f'The extension ZIP has an outdated {name}. Rebuild with ./build.sh.')
    files = {
        WINDOWS / 'install.ps1': 'install.ps1',
        WINDOWS / 'bun-release.json': 'bun-release.json',
        WINDOWS / 'uninstall.ps1': 'uninstall.ps1',
        WINDOWS / 'probe-ipc.js': 'probe-ipc.js',
        WINDOWS / 'BUN-LICENSE.md': 'BUN-LICENSE.md',
        ROOT / 'native-host/tab-autopilot-helper.js': 'payload/tab-autopilot-helper.js',
        ROOT / 'native-host/browser-mcp.js': 'payload/browser-mcp.js',
        version_file: 'payload/protocol-version.json',
        extension: 'payload/tab-autopilot-test.zip',
    }
    # The optional local test guide is intentionally not tracked in Git.
    if (ROOT / 'WINDOWS.md').is_file():
        files[ROOT / 'WINDOWS.md'] = 'WINDOWS.md'
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, 'w', zipfile.ZIP_DEFLATED) as bundle:
        for source, destination in files.items():
            bundle.write(source, destination)
        # Bun is already compressed; do not compress the ZIP a second time.
        bundle.write(archive, 'payload/bun-windows-x64.zip', compress_type=zipfile.ZIP_STORED)
    with zipfile.ZipFile(args.output) as bundle:
        if bundle.testzip() is not None:
            raise SystemExit('The generated test bundle failed ZIP integrity verification.')
    print(f'Built {args.output} ({args.output.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
