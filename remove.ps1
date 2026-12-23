# Uninstalls the Airglass extension. Everything else in Spicetify stays as it is.
param([switch]$NoLaunch)
$ErrorActionPreference = 'Stop'

$exe  = Join-Path $env:APPDATA 'Spotify\Spotify.exe'
$cli  = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'
$file = Join-Path $env:APPDATA 'spicetify\Extensions\airglass.js'

function Invoke-Spicetify([string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    & $cli @Arguments 2>&1 | Where-Object { "$_" -notmatch '\[\d+/\d+\]|^\s*[-\\|/]\s|RemoteException|^\s*$' } |
        ForEach-Object { Write-Host "  $("$_".Trim())" }
    return $LASTEXITCODE
}

Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
for ($i = 0; $i -lt 20; $i++) {
    if (-not (Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })) { break }
    Start-Sleep -Milliseconds 250
}

$null = Invoke-Spicetify @('config', 'extensions', 'airglass.js-')
$code = Invoke-Spicetify @('-n', 'apply')
if ($code -eq 0 -and (Test-Path -LiteralPath $file)) { Remove-Item -LiteralPath $file -Force }
Write-Host $(if ($code -eq 0) { 'Airglass is removed.' } else { 'Spicetify reported a problem, see above.' })
if (-not $NoLaunch) { Start-Process -FilePath $exe }
if ($code -ne 0) { exit 1 }
