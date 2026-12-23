# Joins the source files into the extension Spicetify loads (dist\airglass.js) and the offline test page (build\demo.js).
# With -Brand and -Out it writes a private version with another name and logo instead, and leaves dist\ alone.
param([string]$Brand, [string]$Out)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding $false
$sources = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Filter *.js | Sort-Object Name

function Join-Parts([string[]]$Files) {
    if ($Brand) { $Files = @($Brand) + @($Files | Where-Object { $_ -notmatch '00-brand\.js$' }) }
    $parts = $Files | ForEach-Object { [IO.File]::ReadAllText($_, $utf8).TrimEnd() }
    $css = ConvertTo-Json ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'user.css'), $utf8))
    "// Airglass for Spicetify. Built by build.ps1 from src\. Change the files there, not this one.`n(() => {`n`"use strict`";`nconst AIRGLASS_CSS = $css;`n" + ($parts -join "`n`n") + "`n})();`n"
}

if ($Brand) {
    if (-not $Out) { throw 'A private version needs -Out, so that it never lands in dist.' }
    [IO.File]::WriteAllText($Out, (Join-Parts $sources.FullName), $utf8)
    return
}

$dist = Join-Path $PSScriptRoot 'dist'
$build = Join-Path $PSScriptRoot 'build'
New-Item -ItemType Directory -Force -Path $dist, $build | Out-Null
[IO.File]::WriteAllText((Join-Path $dist 'airglass.js'), (Join-Parts $sources.FullName), $utf8)

# The test page swaps the Spotify connection for invented songs.
$offline = @($sources | Where-Object { $_.Name -notmatch 'spotify|start' } | ForEach-Object FullName) + (Join-Path $PSScriptRoot 'test\demo.js')
[IO.File]::WriteAllText((Join-Path $build 'demo.js'), (Join-Parts $offline), $utf8)
Write-Host "Built $dist\airglass.js"
