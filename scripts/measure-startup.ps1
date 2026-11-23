# Cold-start benchmark for Windows (same contract as measure-startup.sh):
# runs tergen.exe N times with TERGEN_MEASURE_STARTUP=1; the app prints
# `startup_ms=<n>` after first render and exits. Fails if the median is over budget.
# Usage: scripts/measure-startup.ps1 <path-to-tergen.exe> [runs] [budget_ms]
param(
  [Parameter(Mandatory = $true)][string]$Target,
  [int]$Runs = 5,
  [int]$Budget = 500
)
$ErrorActionPreference = "Stop"
$env:TERGEN_MEASURE_STARTUP = "1"
$results = @()
for ($i = 1; $i -le $Runs; $i++) {
  $out = New-TemporaryFile
  $p = Start-Process -FilePath $Target -PassThru -NoNewWindow -RedirectStandardOutput $out.FullName
  if (-not $p.WaitForExit(15000)) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Write-Host "run ${i}: timeout"
    continue
  }
  $m = Select-String -Path $out.FullName -Pattern 'startup_ms=(\d+)' | Select-Object -First 1
  Remove-Item $out.FullName -ErrorAction SilentlyContinue
  if (-not $m) { Write-Host "run ${i}: no result"; continue }
  $ms = [int]$m.Matches[0].Groups[1].Value
  Write-Host "run ${i}: $ms ms"
  $results += $ms
}
if ($results.Count -eq 0) { Write-Host "no successful runs"; exit 1 }
$sorted = $results | Sort-Object
$median = $sorted[[int][Math]::Floor(($sorted.Count - 1) / 2)]
Write-Host "median: $median ms (budget $Budget ms)"
if ($median -gt $Budget) { Write-Host "over budget"; exit 1 }
