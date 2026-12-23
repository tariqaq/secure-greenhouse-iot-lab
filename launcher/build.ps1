# Builds Greenhouse.exe with the compiler that is part of Windows. -Out builds somewhere else.
param([string]$Out = (Join-Path (Split-Path $PSScriptRoot) 'Greenhouse.exe'))
$ErrorActionPreference = 'Stop'
$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$temp = Join-Path ([IO.Path]::GetTempPath()) "greenhouse-build-$PID"
New-Item -ItemType Directory -Force $temp | Out-Null

# SHA-256 over name and content of every source, so a test can tell whether the exe is current
$files = @(Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object { $_.Name -like '*.cs' -or $_.Name -in 'app.ico', 'build.ps1' })
$names = [string[]]$files.Name
[Array]::Sort($names, [StringComparer]::Ordinal)
$utf8 = New-Object Text.UTF8Encoding $false
$latin = [Text.Encoding]::GetEncoding(28591)
$data = New-Object IO.MemoryStream
foreach ($name in $names) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot $name))
    if ($name -notlike '*.ico') { $bytes = $latin.GetBytes($latin.GetString($bytes).Replace("`r`n", "`n")) }
    $head = $utf8.GetBytes("$name`n$($bytes.Length)`n")
    $data.Write($head, 0, $head.Length)
    $data.Write($bytes, 0, $bytes.Length)
}
$hash = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($data.ToArray()) | ForEach-Object { $_.ToString('x2') })

try {
    Set-Content -LiteralPath "$temp\hash.cs" -Encoding ASCII -Value "[assembly: System.Reflection.AssemblyMetadata(`"SourceHash`", `"$hash`")]"
    Set-Content -LiteralPath "$temp\app.manifest" -Encoding ASCII -Value @'
<?xml version="1.0" encoding="utf-8"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="requireAdministrator" uiAccess="false" /></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}" /></application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
    </windowsSettings>
  </application>
  <dependency><dependentAssembly>
    <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*" />
  </dependentAssembly></dependency>
</assembly>
'@
    $sources = @($names | Where-Object { $_ -like '*.cs' } | ForEach-Object { Join-Path $PSScriptRoot $_ })
    & $csc /nologo /target:winexe /optimize+ /warn:4 /warnaserror+ "/out:$Out" "/win32icon:$PSScriptRoot\app.ico" "/win32manifest:$temp\app.manifest" `
        /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.ServiceProcess.dll /r:System.Management.dll /r:System.Web.Extensions.dll @sources "$temp\hash.cs"
    if ($LASTEXITCODE) { throw 'csc failed' }
    Write-Host "Built $Out"
    Write-Host "Source hash $hash"
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
