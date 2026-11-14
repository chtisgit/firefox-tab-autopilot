# Remove only this experimental installation and its own Firefox registration.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'TabAutopilot'
$MarkerPath = Join-Path $InstallDir 'install-manifest.json'
$HostManifest = Join-Path $InstallDir 'tab_autopilot_helper.json'
$RegistrySubkey = 'Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper'
$Names = @('bun.exe', 'tab-autopilot-helper.js', 'browser-mcp.js', 'protocol-version.json', 'uninstall.ps1', 'BUN-LICENSE.md', 'launch-helper.bat', 'tab_autopilot_helper.json')
if (-not (Test-Path -LiteralPath $MarkerPath -PathType Leaf)) { throw "Installation manifest not found: $MarkerPath" }
$marker = Get-Content -LiteralPath $MarkerPath -Raw | ConvertFrom-Json
if ($marker.version -ne 1 -or -not $marker.files) { throw 'The installation manifest is invalid.' }
foreach ($name in $Names) {
    $entry = $marker.files.PSObject.Properties[$name]
    if (-not $entry -or $entry.Value -notmatch '^[0-9a-f]{64}$') { throw "Invalid installed file entry: $name" }
    $file = Join-Path $InstallDir $name
    if (Test-Path -LiteralPath $file) {
        $item = Get-Item -LiteralPath $file -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.Value) {
            throw "Installed file has been modified: $file"
        }
    }
}
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($RegistrySubkey, $true)
if ($key) {
    try {
        $registered = $key.GetValue('')
        if ($registered -ne $HostManifest) { throw 'A different Firefox native helper is registered; leaving it intact.' }
        $key.DeleteValue('', $false)
        $empty = $key.GetValueNames().Count -eq 0 -and $key.GetSubKeyNames().Count -eq 0
    } finally { $key.Dispose() }
    if ($empty) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($RegistrySubkey, $false) }
}
foreach ($name in $Names) {
    $file = Join-Path $InstallDir $name
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
}
Remove-Item -LiteralPath $MarkerPath -Force
if (-not (Get-ChildItem -LiteralPath $InstallDir -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $InstallDir -Force }
Write-Host 'Removed the experimental helper. Claude Code, Firefox, and saved conversations were left in place.'
