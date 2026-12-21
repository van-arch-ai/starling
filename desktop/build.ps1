$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$version='1.0.2903.40'
$sha='EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$work=Join-Path $PSScriptRoot '..\tmp'
[void](New-Item -ItemType Directory -Force -Path $work)
$pkg=Join-Path $work "webview2-$version.zip"
if (!(Test-Path -LiteralPath $pkg)) {
  Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $pkg
}
if ((Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash -ne $sha){throw "SDK checksum mismatch"}
$sdk=Join-Path $work 'desktop-sdk'
Expand-Archive -LiteralPath $pkg -DestinationPath $sdk -Force
$bin=Join-Path $PSScriptRoot 'bin'
[void](New-Item -ItemType Directory -Path $bin -Force)
Copy-Item -LiteralPath "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll","$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll","$sdk\runtimes\win-x64\native\WebView2Loader.dll","$sdk\LICENSE.txt","$sdk\NOTICE.txt" -Destination $bin -Force
$csc=Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$speech=Get-ChildItem -LiteralPath "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\System.Speech" -Recurse -Filter System.Speech.dll | Select-Object -First 1
if (!$speech) { throw "Windows .NET Framework System.Speech not found." }
& $csc /nologo "/r:$($speech.FullName)" /target:winexe /platform:x64 /codepage:65001 /win32icon:starling.ico /out:bin\Starling.exe /r:System.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:bin\Microsoft.Web.WebView2.WinForms.dll /r:bin\Microsoft.Web.WebView2.Core.dll Starling.cs Tools.cs
if($LASTEXITCODE -ne 0){throw "Starling desktop build failed."}
