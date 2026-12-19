# Windows helper installation

The Windows installer runs under the current user account and includes its own Bun runtime. The current installer supports Windows x64 and fresh installations.

## Prerequisites

* Windows 10 or 11 on an Intel or AMD 64-bit processor.
* Firefox 153 or later.
* An installed, signed-in Claude Code CLI.
* PowerShell and internet access for the online installer.

Install Claude Code in PowerShell using Anthropic's native installer, then sign in:

```powershell
irm https://claude.ai/install.ps1 | iex
claude --version
claude
```

See [Claude Code setup](https://code.claude.com/docs/en/setup) for additional installation options.

## Install online

For v1.1.0, open PowerShell as the Windows user who runs Firefox and execute:

```powershell
irm https://raw.githubusercontent.com/chtisgit/firefox-tab-autopilot/v1.1.0/installer/windows/install.ps1 | iex
```

The installer resolves the release tag to a commit and downloads a single matching repository snapshot. It also downloads the pinned Windows x64 Bun archive and verifies its SHA-256 checksum before installing.

The helper is installed in `%LOCALAPPDATA%\TabAutopilot` and registered with Firefox under `HKCU\Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper`. Administrator privileges and a separate Node.js or Bun installation are unnecessary.

Obtain the matching extension from the [Tab Autopilot releases page](https://github.com/chtisgit/firefox-tab-autopilot/releases). Load it in Firefox as described in the [main README](https://github.com/chtisgit/firefox-tab-autopilot/blob/v1.1.0/README.md) and open the sidebar. Look for **Helper connected**.

## Install from an offline bundle

If you have the matching `tab-autopilot-windows-test.zip` bundle, extract it and open PowerShell in its extracted directory.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

The bundle includes the helper, pinned Bun runtime archive, and matching Firefox extension at `payload\tab-autopilot-test.zip`. To load the extension:

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Select **Load Temporary Add-on** and choose the extension ZIP.
3. Open the Tab Autopilot sidebar and look for **Helper connected**.

Temporary add-ons must be loaded again after Firefox exits. The helper stays installed.

## Update or troubleshoot

Close the sidebar or exit Firefox before replacing the helper. The installer currently requires an unused installation directory and registration, so uninstall the existing helper first and then run the installer for the new release. Saved conversations are preserved.

If the sidebar was already open during installation, click **Try again**. If it reports a protocol mismatch, use the extension and helper from the same release.

The helper looks for `%USERPROFILE%\.local\bin\claude.exe` and then `claude.exe` on Firefox's PATH. Check the native Claude Code installation if the sidebar reports that it cannot find Claude Code.

To diagnose the local socket connection with the offline bundle, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -ProbeOnly
```

## Uninstall

Close the sidebar or exit Firefox, then run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\TabAutopilot\uninstall.ps1"
```

The uninstaller verifies the installed files and removes its own registration. Firefox, Claude Code and saved conversations are preserved. Conversation workspaces are stored under `%USERPROFILE%\.local\share\firefox-tab-autopilot\conversations`.

## Build an offline bundle

From the repository root, build the matching extension using Python 3, Node.js and npm:

```sh
npm ci
./build.sh
```

Download the official `bun-windows-x64.zip` archive for the version pinned in [bun-release.json](bun-release.json), then run:

```sh
python3 installer/windows/build-test-bundle.py --bun-archive /path/to/bun-windows-x64.zip
```

The builder verifies the archive checksum and writes `installer/windows/tab-autopilot-windows-test.zip`.

When preparing a new release, update the release tag in the online installation command, the installer’s commit lookup and the corresponding download regression test to match the new extension version.
