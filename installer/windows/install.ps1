# Install the experimental Windows helper for the current user only.
[CmdletBinding()]
param([switch]$ProbeOnly)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$BunSha256 = 'cd2c0fccc78f3ede1f50ca827a15f063eda13d4d150a3d0674f4f6e323d864a5'
$Payload = Join-Path $PSScriptRoot 'payload'
$BunArchive = Join-Path $Payload 'bun-windows-x64.zip'
$Probe = Join-Path $PSScriptRoot 'probe-ipc.js'
$InstallDir = Join-Path $env:LOCALAPPDATA 'TabAutopilot'
$HostManifest = Join-Path $InstallDir 'tab_autopilot_helper.json'
$RegistryKey = 'HKCU:\Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is not set.' }
if (-not [Environment]::Is64BitOperatingSystem) { throw 'This test bundle requires 64-bit Windows.' }
if ((Get-FileHash -LiteralPath $BunArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $BunSha256) {
    throw 'The bundled Bun archive failed SHA-256 verification. Obtain a fresh test bundle.'
}

# Expand the verified Bun archive to a temporary directory for the probe or installation.
$TempDir = Join-Path ([IO.Path]::GetTempPath()) ('tab-autopilot-install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TempDir | Out-Null
try {
    Expand-Archive -LiteralPath $BunArchive -DestinationPath $TempDir
    $BunExe = Join-Path $TempDir 'bun-windows-x64\bun.exe'
    if (-not (Test-Path -LiteralPath $BunExe -PathType Leaf)) { throw 'The verified archive does not contain bun.exe.' }
    if ($ProbeOnly) {
        & $BunExe $Probe
        if ($LASTEXITCODE -ne 0) { throw "Socket probe failed (exit $LASTEXITCODE)." }
        exit 0
    }

    # This preview only installs into an unused location; it never replaces another host.
    if (Test-Path -LiteralPath $InstallDir) { throw "Installation directory already exists: $InstallDir. Uninstall the previous test version first." }
    if (Test-Path -LiteralPath $RegistryKey) { throw "A Firefox native host is already registered at $RegistryKey. Leave it intact and investigate before installing." }

    $StagedDir = Join-Path $env:LOCALAPPDATA ('TabAutopilot.install-' + [Guid]::NewGuid().ToString('N'))
    $Installed = $false
    $Registered = $false
    try {
        New-Item -ItemType Directory -Path $StagedDir | Out-Null
        Copy-Item -LiteralPath $BunExe -Destination (Join-Path $StagedDir 'bun.exe')
        foreach ($name in @('tab-autopilot-helper.js', 'browser-mcp.js', 'protocol-version.json')) {
            Copy-Item -LiteralPath (Join-Path $Payload $name) -Destination (Join-Path $StagedDir $name)
        }
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'uninstall.ps1') -Destination (Join-Path $StagedDir 'uninstall.ps1')
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'BUN-LICENSE.md') -Destination (Join-Path $StagedDir 'BUN-LICENSE.md')
        # Firefox's native host receives binary frames on stdout; the launcher prints nothing.
        $launcher = "@echo off`r`n`"%~dp0bun.exe`" `"%~dp0tab-autopilot-helper.js`"`r`n"
        [IO.File]::WriteAllText((Join-Path $StagedDir 'launch-helper.bat'), $launcher, $Utf8)
        $manifest = [ordered]@{
            name = 'tab_autopilot_helper'
            description = 'Local helper for Tab Autopilot'
            path = (Join-Path $InstallDir 'launch-helper.bat')
            type = 'stdio'
            allowed_extensions = @('tab-autopilot@local.invalid')
        }
        [IO.File]::WriteAllText((Join-Path $StagedDir 'tab_autopilot_helper.json'), ($manifest | ConvertTo-Json -Depth 4), $Utf8)
        $names = @('bun.exe', 'tab-autopilot-helper.js', 'browser-mcp.js', 'protocol-version.json', 'uninstall.ps1', 'BUN-LICENSE.md', 'launch-helper.bat', 'tab_autopilot_helper.json')
        $hashes = [ordered]@{}
        foreach ($name in $names) { $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $StagedDir $name) -Algorithm SHA256).Hash.ToLowerInvariant() }
        $marker = [ordered]@{ version = 1; files = $hashes } | ConvertTo-Json -Depth 4
        [IO.File]::WriteAllText((Join-Path $StagedDir 'install-manifest.json'), $marker, $Utf8)
        # Directory.Move fails if the destination appeared; Move-Item could nest inside it.
        [IO.Directory]::Move($StagedDir, $InstallDir)
        $Installed = $true
        # Recheck immediately before registration in case another installer ran meanwhile.
        if (Test-Path -LiteralPath $RegistryKey) { throw 'The Firefox native host registration appeared during installation.' }
        New-Item -Path $RegistryKey -Force | Out-Null
        $Registered = $true
        Set-Item -Path $RegistryKey -Value $HostManifest
        Write-Host "Installed the experimental helper: $InstallDir"
        Write-Host 'Open the Tab Autopilot sidebar in Firefox or use Try again.'
    } catch {
        if ($Registered) {
            $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper', $true)
            if ($key) {
                try {
                    if ($key.GetValue('') -eq $HostManifest) { $key.DeleteValue('', $false) }
                    $empty = $key.GetValueNames().Count -eq 0 -and $key.GetSubKeyNames().Count -eq 0
                } finally { $key.Dispose() }
                if ($empty) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey('Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper', $false) }
            }
        }
        if ($Installed) {
            foreach ($name in $names) {
                $file = Join-Path $InstallDir $name
                if ((Test-Path -LiteralPath $file -PathType Leaf) -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -eq $hashes[$name]) {
                    Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
                }
            }
            $writtenMarker = Join-Path $InstallDir 'install-manifest.json'
            if ((Test-Path -LiteralPath $writtenMarker -PathType Leaf) -and [IO.File]::ReadAllText($writtenMarker) -eq $marker) { Remove-Item -LiteralPath $writtenMarker -Force -ErrorAction SilentlyContinue }
            if (-not (Get-ChildItem -LiteralPath $InstallDir -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue }
        }
        throw
    } finally {
        if (Test-Path -LiteralPath $StagedDir) { Remove-Item -LiteralPath $StagedDir -Recurse -Force -ErrorAction SilentlyContinue }
    }
} finally {
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
