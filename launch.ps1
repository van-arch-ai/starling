param([switch]$NoBrowser, [switch]$StopService)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$port=4387
if ($env:STARLING_PORT) { $port=[int]$env:STARLING_PORT }
$origin="http://127.0.0.1:$port"
$homeDir=Join-Path $PSScriptRoot '.starling'
if ($env:STARLING_HOME) { $homeDir=[System.IO.Path]::GetFullPath($env:STARLING_HOME) }
function Test-StarlingReady {
    try {
        $value=Invoke-RestMethod -Uri "$origin/api/health" -TimeoutSec 2
        return ($value.app -eq 'starling' -and $value.online)
    } catch {return $false}
}
if ($StopService) {
    $health=Invoke-RestMethod -Uri "$origin/api/health" -TimeoutSec 4
    if ($health.app -ne 'starling' -or $health.busy) { throw "Check the local server and wait for active runs to finish." }
    $row=netstat.exe -ano -p tcp | Select-String -Pattern "^\s*TCP\s+127\.0\.0\.1:$port\s+0\.0\.0\.0:0\s+\S+\s+([0-9]+)\s*$"
    if (@($row).Count -ne 1) { throw "Cannot identify the local starling process." }
    $serverId=[int]$row.Matches[0].Groups[1].Value
    $process=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$serverId"
    if ($process.Name -ne 'node.exe' -or $process.CommandLine -notmatch '\s--experimental-transform-types\s+server\.mjs\s*$') {
        throw "Process does not match the starling launcher."
    }
    if ($health.version -notin @('0.3.0','0.4.0')) {
    $state=Invoke-RestMethod -Uri "$origin/api/state" -TimeoutSec 4
    if ($state.runs.status -contains 'running' -or $state.runs.status -contains 'queued') { throw "Please finish pending runs first." }
    }
    Stop-Process -Id $serverId -ErrorAction Stop
    Write-Output 'starling stopped.'
    return
}
if (!(Test-StarlingReady)) {
    $nodePath=(Get-Command node.exe -ErrorAction Stop).Source
    if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules/lucide/dist/umd/lucide.min.js'))) {
        throw "Run npm ci in $PSScriptRoot first."
    }
    [void](New-Item -ItemType Directory -Path $homeDir -Force)
    $logFile=Join-Path $homeDir 'service.log'
    $errFile=Join-Path $homeDir 'service-errors.log'
    $process=Start-Process -FilePath $nodePath -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -ArgumentList @('--experimental-transform-types','server.mjs') -RedirectStandardOutput $logFile -RedirectStandardError $errFile -PassThru
    $limit=(Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Milliseconds 400
        if(Test-StarlingReady){break}
        if ($process.HasExited -or (Get-Date) -gt $limit) {throw "Cannot start starling. Check $errFile"}
    } while ($true)
}
Write-Output "starling is ready at $origin"
if (!$NoBrowser) { Start-Process -FilePath $origin }
