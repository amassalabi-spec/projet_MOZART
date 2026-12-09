$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$codexDirectory = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$destination = Join-Path $projectRoot 'codex_sessions/sessions'
$count = 0

foreach ($folder in @('sessions', 'archived_sessions')) {
    $source = Join-Path $codexDirectory $folder
    if (!(Test-Path -LiteralPath $source)) { continue }
    foreach ($file in Get-ChildItem -LiteralPath $source -Recurse -File -Filter '*.jsonl') {
        $firstLine = Get-Content -LiteralPath $file.FullName -Encoding UTF8 -TotalCount 1
        if (!$firstLine) { continue }
        try { $entry = $firstLine | ConvertFrom-Json } catch { continue }
        if ($entry.type -ne 'session_meta' -or $entry.payload.cwd -ne $projectRoot) { continue }
        [void][IO.Directory]::CreateDirectory($destination)
        Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
        $count++
    }
}
Write-Output "$count journal(aux) du projet exporte(s)."
