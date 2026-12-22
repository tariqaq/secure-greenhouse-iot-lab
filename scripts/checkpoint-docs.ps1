param([Parameter(Mandatory=$true)][string]$Milestone)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$paths=@('AGENTS.md','README.md','STATE.md','RESUME.md','deploy/monitoring/README.md')
$paths+=Get-ChildItem -LiteralPath (Join-Path $root 'docs') -Filter '*.md' -File | ForEach-Object { 'docs/'+$_.Name }
$stamp=Get-Date -Format 'yyyy-MM-dd HH:mm:ss K'
$utf8NoBom = [Text.UTF8Encoding]::new($false)
foreach($relative in $paths){
    $path=Join-Path $root $relative
    $body=[IO.File]::ReadAllText($path,$utf8NoBom)
    $body=[regex]::Replace($body,'(?s)\s*<!-- live-checkpoint -->.*?<!-- /live-checkpoint -->','').TrimEnd()
    $footer="`n`n<!-- live-checkpoint -->`nCurrent checkpoint ($stamp): $Milestone See root STATE.md and RESUME.md for observed results, verification status, and runbook commands. VM allocation remains 3072 MB RAM / 4 cores.`n<!-- /live-checkpoint -->`n"
    [IO.File]::WriteAllText($path,$body+$footer,$utf8NoBom)
}
Write-Output ('Updated active Markdown files: '+$paths.Count)
