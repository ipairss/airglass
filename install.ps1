# Installs Airglass as a Spicetify extension and restarts Spotify. Undo it with remove.ps1.
# After a Spotify update, run this again.
param([switch]$NoLaunch, [string]$Brand)
$ErrorActionPreference = 'Stop'

$spotify   = Join-Path $env:APPDATA 'Spotify'
$exe       = Join-Path $spotify 'Spotify.exe'
$config    = Join-Path $env:APPDATA 'spicetify'
$configIni = Join-Path $config 'config-xpui.ini'
$cli       = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'

foreach ($p in $exe, $configIni, $cli) {
    if (-not (Test-Path -LiteralPath $p)) { throw "Not found: $p" }
}

function Invoke-Spicetify([string[]]$Arguments) {
    # Windows PowerShell 5.1 treats redirected stderr as an error while preference is Stop.
    $ErrorActionPreference = 'Continue'
    & $cli @Arguments 2>&1 | Where-Object { "$_" -notmatch '\[\d+/\d+\]|^\s*[-\\|/]\s|RemoteException|^\s*$' } |
        ForEach-Object { Write-Host "  $("$_".Trim())" }
    return $LASTEXITCODE
}
function Get-Setting([string]$File, [string]$Name) {
    $line = Select-String -LiteralPath $File -Pattern "^\s*$Name\s*=\s*(.*?)\s*$" | Select-Object -First 1
    if ($line) { $line.Matches[0].Groups[1].Value } else { '' }
}
Write-Host '1/3 Building'
$file = Join-Path $PSScriptRoot 'dist\airglass.js'
if ($Brand) {
    $file = Join-Path ([IO.Path]::GetTempPath()) 'airglass.js'
    & (Join-Path $PSScriptRoot 'build.ps1') -Brand $Brand -Out $file
} else {
    & (Join-Path $PSScriptRoot 'build.ps1')
}

Write-Host '2/3 Closing Spotify'
Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
for ($i = 0; $i -lt 20; $i++) {
    if (-not (Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })) { break }
    Start-Sleep -Milliseconds 250
}

Write-Host '3/3 Installing'
$extensions = Join-Path $config 'Extensions'
New-Item -ItemType Directory -Force -Path $extensions | Out-Null
Copy-Item -LiteralPath $file -Destination $extensions -Force
if ($Brand) { Remove-Item -LiteralPath $file -Force }
if ((Get-Setting $configIni 'extensions') -notmatch '(^|\|)airglass\.js($|\|)') {
    $null = Invoke-Spicetify @('config', 'extensions', 'airglass.js')
}
# Fresh bundles mean Spotify was updated (or never patched) and Spicetify has to take a new backup first.
$fresh = Test-Path -LiteralPath (Join-Path $spotify 'Apps\xpui.spa')
$code = Invoke-Spicetify $(if ($fresh) { @('-n', 'backup', 'apply') } else { @('-n', 'apply') })

$ok = $code -eq 0 -and (Test-Path -LiteralPath (Join-Path $spotify 'Apps\xpui\extensions\airglass.js'))
if ($ok) {
    Write-Host 'Done. Ctrl+Alt+P inside Spotify turns Airglass off and on.'
} else {
    Write-Warning 'Spicetify could not install Airglass on this Spotify version. Run remove.ps1 to go back.'
}
if (-not $NoLaunch) { Start-Process -FilePath $exe }
if (-not $ok) { exit 1 }
