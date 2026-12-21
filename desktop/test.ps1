# Use a disposable workspace, a separate WebView2 profile and an ephemeral port.
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
$server=[System.Diagnostics.ProcessStartInfo]::new()
$server.FileName=(Get-Command node.exe).Source
$server.Arguments='--experimental-transform-types test/serve.mjs'
$server.UseShellExecute=$false
$server.CreateNoWindow=$true
$server.WorkingDirectory=(Get-Location).Path
$server.RedirectStandardInput=$true
$server.RedirectStandardOutput=$true
$helper=[System.Diagnostics.Process]::Start($server)
try {
    $origin=$null
    while (!$helper.HasExited) {
        $line=$helper.StandardOutput.ReadLine()
        if ($line -match '^ORIGIN=(http://127\.0\.0\.1:\d+)$') { $origin=$Matches[1]; break }
        if ($null -eq $line) { break }
    }
    if (!$origin -or $origin -eq 'http://127.0.0.1:4387') { throw 'Failed to start disposable workspace' }
    $app=Start-Process -FilePath (Join-Path $PSScriptRoot 'bin\Starling.exe') -ArgumentList $origin,'--verify' -WindowStyle Hidden -PassThru
    if (!$app.WaitForExit(34000)) { throw 'WebView2 timeout' }
    Get-Content -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot 'bin\verify.log')
    if ($app.ExitCode -ne 0) { throw 'WebView2 smoke test failed' }
} finally {
    $helper.StandardInput.Close()
    [void]$helper.WaitForExit(12000)
}
