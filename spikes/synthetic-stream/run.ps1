# aivora-harness -- P0 spike runner.
#
# Chay MOT luot DSH headless trong do plugin `spikes/synthetic-stream/index.js`
# thay stream cua model bang stream `tool-call` tong hop, roi thu bang chung tho.
#
# Vi sao script nay ton tai (xem docs/P0-SPIKE-RESULT.md):
#
#   * `llm/stream` la waterfall. Mot listener khong goi `next()` se thay toan bo
#     phan con lai, ke ca adapter -> khong can API key, khong can mang.
#   * Nhung `agent-default-model` mac dinh tro provider chinh thuc, va
#     `prepareCall` co the di nhanh model-listing qua HTTP va chet TRUOC
#     waterfall. Vi vay overlay keo no sang `aivora-spike`, mot provider khong
#     co adapter nao dang ky. `prepareCall` nem `NO_ADAPTER`, agent-loop nuot loi
#     do va van goi waterfall.
#   * Overlay phai dung duong dan TUYET DOI trong `insert:`; `app-boot` doi no
#     thanh `file:` URL. Nho vay khong can pnpm, khong can cai gi.
#   * Overlay sinh ra chua duong dan tuyet doi, nen no PHAI nam trong thu muc da
#     bi gitignore (`.agent/tmp/`), khong duoc commit.
#
# Vi du:
#   pwsh -File spikes/synthetic-stream/run.ps1 -Tag tool
#   pwsh -File spikes/synthetic-stream/run.ps1 -Tag text   -Plan text-only
#   pwsh -File spikes/synthetic-stream/run.ps1 -Tag control -Plan passthrough
#   pwsh -File spikes/synthetic-stream/run.ps1 -Tag off    -Enabled $false
[CmdletBinding()]
param(
    # Ten thi nghiem; quyet dinh ten DSH_HOME va thu muc bang chung.
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9._-]+$')]
    [string]$Tag,

    # `tool-then-text` goi tool o luot 1 roi tra text; `text-only` khong goi tool;
    # `passthrough` goi next() -- nhom doi chung.
    [ValidateSet('tool-then-text', 'text-only', 'passthrough')]
    [string]$Plan = 'tool-then-text',

    # `$false` = plugin khong ton tai (nhanh tat han).
    [bool]$Enabled = $true,

    # Ten tool phai co that trong profile headless.
    [string]$Tool = 'read',

    # Arguments cua tool, dang JSON object.
    [string]$ToolArguments = '{"file_path":"package.json"}',

    [string]$FinalText = '[aivora-spike] synthetic stream complete',

    [int]$MaxInterventions = 2,

    # Task gui cho headless. Khong quan trong: stream bi thay nen model khong doc.
    [string]$Task = 'Read package.json and report the project name.',

    # Provider khong co adapter -- dung de ne nhanh model-listing.
    [string]$Provider = 'aivora-spike',
    [string]$Model = 'spike-model',

    # Duong dan `dsh`; rong = tu tim tren PATH.
    [string]$DshPath = '',

    # Giu lai DSH_HOME cu (mac dinh: xoa va tao moi cho sach).
    [switch]$KeepHome
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Ghi UTF-8 KHONG BOM. `Set-Content -Encoding utf8` tren Windows PowerShell 5.1
# luon chen BOM, va BOM lam JSON.parse chet. Dung cho moi file may doc.
function Write-Utf8NoBom {
    param([string]$Path, [string]$Text)
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

# -- Duong dan: tinh tu $PSScriptRoot, khong hard-code o dia -------------------
$SpikeDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $SpikeDir)
$PluginEntry = Join-Path $SpikeDir 'index.js'
$OverlayGen = Join-Path $SpikeDir 'overlay.mjs'

$TmpRoot = Join-Path $RepoRoot '.agent/tmp'
$EvidenceDir = Join-Path $TmpRoot "evidence/$Tag"
$DshHome = Join-Path $TmpRoot "dsh-home-$Tag"
$OverlayPath = Join-Path $EvidenceDir 'overlay.yml'
$StdoutPath = Join-Path $EvidenceDir 'stdout.jsonl'
$StderrPath = Join-Path $EvidenceDir 'stderr.log'
$ExitPath = Join-Path $EvidenceDir 'exit-code.txt'
$MetaPath = Join-Path $EvidenceDir 'meta.json'
$CommandPath = Join-Path $EvidenceDir 'command.txt'
$SnippetPath = Join-Path $EvidenceDir 'evidence-snippets.txt'
$PluginLogPath = Join-Path $EvidenceDir 'plugin-log.jsonl'

foreach ($required in @($PluginEntry, $OverlayGen)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "run.ps1: thieu file $required" }
}

# -- Tim `dsh` -----------------------------------------------------------------
function Resolve-Dsh {
    param([string]$Explicit)
    if ($Explicit) {
        if (-not (Test-Path -LiteralPath $Explicit)) { throw "run.ps1: -DshPath khong ton tai: $Explicit" }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }
    # Uu tien launcher native (.cmd/.exe) de $LASTEXITCODE la exit code that.
    $app = Get-Command dsh -CommandType Application -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -match '\.(cmd|exe|bat)$' } |
        Select-Object -First 1
    if ($app) { return $app.Source }
    $any = Get-Command dsh -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($any) { return $any.Source }
    throw 'run.ps1: khong tim thay `dsh` tren PATH; truyen -DshPath'
}

$DshExe = Resolve-Dsh -Explicit $DshPath

# -- Thu muc sach --------------------------------------------------------------
if (Test-Path -LiteralPath $EvidenceDir) { Remove-Item -LiteralPath $EvidenceDir -Recurse -Force }
New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null

if (-not $KeepHome -and (Test-Path -LiteralPath $DshHome)) {
    Remove-Item -LiteralPath $DshHome -Recurse -Force
}
New-Item -ItemType Directory -Path $DshHome -Force | Out-Null

# -- Overlay YAML --------------------------------------------------------------
# Tham so di qua FILE JSON, khong qua argv: Windows PowerShell 5.1 an dau nhay
# kep khi goi tien trinh native, nen mot chuoi JSON tren dong lenh se den Node
# duoi dang hong. File spec cung la bang chung doc duoc.
$SpecPath = Join-Path $EvidenceDir 'spec.json'

$toolArgumentsObject = $ToolArguments | ConvertFrom-Json
if ($null -eq $toolArgumentsObject) { throw "run.ps1: -ToolArguments phai la JSON object, nhan duoc: $ToolArguments" }

$spec = [ordered]@{
    plugin           = $PluginEntry
    enabled          = $Enabled
    plan             = $Plan
    tool             = $Tool
    args             = $toolArgumentsObject
    finalText        = $FinalText
    maxInterventions = $MaxInterventions
    sessionAllowList = @()
    logPath          = $PluginLogPath
    provider         = $Provider
    model            = $Model
}
Write-Utf8NoBom -Path $SpecPath -Text ($spec | ConvertTo-Json -Depth 6)

& node $OverlayGen --spec $SpecPath --out $OverlayPath | Out-Null
if ($LASTEXITCODE -ne 0) { throw "run.ps1: overlay.mjs that bai (exit $LASTEXITCODE)" }
if (-not (Test-Path -LiteralPath $OverlayPath)) { throw "run.ps1: overlay.mjs khong sinh ra $OverlayPath" }

# -- Moi truong con: tach hoan toan khoi ~/.dsh, va chung minh khong dung key --
$hadApiKey = [bool]$env:DEEPSEEK_API_KEY
# Giu lai gia tri goc de tra lai trong `finally`. Script khong duoc phep de lai
# dau vet len phien shell cua nguoi dung.
#
# Chi DOC o day, khong DOI: moi thao tac doi moi truong nam trong `try` ben
# duoi. Neu doi o day thi mot loi o phan chuan bi (validate tham so, sinh
# overlay) se thoat script ma khong qua `finally`, va key cua shell cha bien mat.
$previousHome = $env:DSH_HOME
$previousTelemetry = $env:DSH_TELEMETRY_DISABLED
$previousApiKey = $env:DEEPSEEK_API_KEY

# -- Lenh that -----------------------------------------------------------------
$dshArgs = @(
    '--profile', 'headless',
    '--patch', $OverlayPath,
    '--json',
    '--approval-policy', 'never',
    '--permission-mode', 'workspace-write',
    $Task
)

# Lenh "hien thi": dung thu nguoi doc se go lai de tai hien thi nghiem.
$quotedArgs = ($dshArgs | ForEach-Object {
    if ($_ -match '\s') { "'" + ($_ -replace "'", "''") + "'" } else { $_ }
}) -join ' '

# Lenh "thuc thi": cmd.exe lam redirection (xem giai thich o khoi chay ben duoi).
# Khong cho phep `%` va `"` trong tham so: cmd se dien giai chung.
foreach ($arg in $dshArgs) {
    if ($arg -match '[%"]') { throw ('run.ps1: tham so chua ky tu cmd nguy hiem (% hoac double-quote): ' + $arg) }
}
if ($DshExe -match '\.ps1$') {
    $launcher = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + $DshExe + '"'
} else {
    $launcher = '"' + $DshExe + '"'
}
$cmdArgLine = ($dshArgs | ForEach-Object {
    if ($_ -match '\s') { '"' + $_ + '"' } else { $_ }
}) -join ' '
$cmdLine = $launcher + ' ' + $cmdArgLine + ' 1> "' + $StdoutPath + '" 2> "' + $StderrPath + '"'

$commandText = @"
# sinh tu dong boi spikes/synthetic-stream/run.ps1 -- Tag=$Tag
`$env:DSH_HOME='$DshHome'
`$env:DSH_TELEMETRY_DISABLED='1'
Remove-Item Env:DEEPSEEK_API_KEY -ErrorAction SilentlyContinue
& '$DshExe' $quotedArgs

# Lenh thuc te ma script chay (cmd.exe lam redirection de stderr khong bi
# PowerShell bien thanh ErrorRecord):
$cmdLine
"@
Write-Utf8NoBom -Path $CommandPath -Text $commandText

Write-Host "run.ps1: tag=$Tag plan=$Plan enabled=$Enabled tool=$Tool"
Write-Host "run.ps1: DSH_HOME=$DshHome"
Write-Host "run.ps1: evidence=$EvidenceDir"

$startedAt = (Get-Date).ToUniversalTime()
Push-Location $RepoRoot
try {
    # Doi moi truong PHAI nam trong `try`: chi khi do moi bao dam `finally`
    # khoi phuc duoc, ke ca khi lenh ben duoi nem.
    $env:DSH_HOME = $DshHome
    $env:DSH_TELEMETRY_DISABLED = '1'
    # Xoa key khoi moi truong con: neu turn van chay duoc thi do la bang chung
    # khong co duong nao toi provider.
    Remove-Item Env:DEEPSEEK_API_KEY -ErrorAction SilentlyContinue

    # Vi sao phai boc qua cmd.exe thay vi `& $DshExe @args 1> $out 2> $err`:
    #
    # Windows PowerShell 5.1 bien moi dong stderr cua tien trinh native thanh
    # mot ErrorRecord. Voi `$ErrorActionPreference = 'Stop'` (dung cho phan con
    # lai cua script) dong do nem loi va giet script giua chung; voi 'Continue'
    # thi file stderr bi tron van ban trang tri cua PowerShell ("At line ...",
    # "CategoryInfo", "FullyQualifiedErrorId"), mat tinh "bang chung tho".
    #
    # De cmd.exe lam ca hai viec redirection: PowerShell khong bao gio nhin thay
    # stderr, file nhan dung byte ma `dsh` ghi ra, va exit code van la cua `dsh`.
    # Start-Process -RedirectStandardOutput la lua chon tuong duong nhung bi
    # sandbox tu choi ("Access is denied"), nen khong dung.
    & "$env:ComSpec" /c $cmdLine
    $exitCode = $LASTEXITCODE
}
finally {
    Pop-Location
    $env:DSH_HOME = $previousHome
    $env:DSH_TELEMETRY_DISABLED = $previousTelemetry
    # Tra lai key: neu shell cha khong co key thi xoa han cho sach.
    if ($null -eq $previousApiKey) {
        Remove-Item Env:DEEPSEEK_API_KEY -ErrorAction SilentlyContinue
    }
    else {
        $env:DEEPSEEK_API_KEY = $previousApiKey
    }
}
$finishedAt = (Get-Date).ToUniversalTime()

Write-Utf8NoBom -Path $ExitPath -Text "$exitCode"

# -- Chuan hoa encoding ------------------------------------------------------
# Khi cmd.exe lam redirection, file da la UTF-8 do Node ghi ra. Chi sua khi gap
# BOM UTF-16 (truong hop ai do doi lai thanh `1> file` thuan PowerShell).
function Repair-EncodingIfBom {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -lt 2) { return }
    $isUtf16 = ($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) -or ($bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF)
    if (-not $isUtf16) { return }
    $raw = Get-Content -LiteralPath $Path -Raw
    if ($null -eq $raw) { $raw = '' }
    Write-Utf8NoBom -Path $Path -Text $raw
}
Repair-EncodingIfBom -Path $StdoutPath
Repair-EncodingIfBom -Path $StderrPath

# -- Doc bang chung ------------------------------------------------------------
$stdoutLines = @()
if (Test-Path -LiteralPath $StdoutPath) {
    $stdoutLines = @(Get-Content -LiteralPath $StdoutPath -ErrorAction SilentlyContinue)
}
$stderrText = ''
if (Test-Path -LiteralPath $StderrPath) {
    $stderrText = (Get-Content -LiteralPath $StderrPath -Raw -ErrorAction SilentlyContinue)
    if ($null -eq $stderrText) { $stderrText = '' }
}

$toolCalls = @($stdoutLines | Where-Object { $_ -match '"type"\s*:\s*"tool_call"' })
$toolResults = @($stdoutLines | Where-Object { $_ -match '"type"\s*:\s*"tool_result"' })
# `--json` phat turn ket thuc dang {"type":"status","phase":"turn_end",...},
# khong phai {"type":"turn_end",...}. Giu ca hai dang de khong bo sot neu host
# doi lai hinh dang cu.
$turnEnds = @($stdoutLines | Where-Object {
    $_ -match '"type"\s*:\s*"turn_end"' -or $_ -match '"phase"\s*:\s*"turn_end"'
})
$finals = @($stdoutLines | Where-Object { $_ -match '"type"\s*:\s*"final"' })

$snippets = @()
if ($toolCalls.Count -gt 0) { $snippets += '# tool_call (dau tien)'; $snippets += $toolCalls[0] }
if ($toolResults.Count -gt 0) { $snippets += ''; $snippets += '# tool_result (dau tien)'; $snippets += $toolResults[0] }
if ($turnEnds.Count -gt 0) { $snippets += ''; $snippets += '# turn_end (cuoi cung)'; $snippets += $turnEnds[-1] }
if ($finals.Count -gt 0) { $snippets += ''; $snippets += '# final'; $snippets += $finals[-1] }
if ($stderrText.Trim()) {
    $snippets += ''
    $snippets += '# stderr'
    $snippets += ($stderrText.Trim() -split "`r?`n")
}
Write-Utf8NoBom -Path $SnippetPath -Text ($snippets -join [Environment]::NewLine)

$pluginLogLines = 0
$pluginLogEvents = @()
if (Test-Path -LiteralPath $PluginLogPath) {
    $logLines = @(Get-Content -LiteralPath $PluginLogPath -ErrorAction SilentlyContinue)
    $pluginLogLines = $logLines.Count
    $pluginLogEvents = @($logLines | ForEach-Object {
        try { ($_ | ConvertFrom-Json).event } catch { 'unparsed' }
    })
}

$meta = [ordered]@{
    tag             = $Tag
    plan            = $Plan
    enabled         = $Enabled
    tool            = $Tool
    toolArguments   = $ToolArguments
    maxInterventions = $MaxInterventions
    task            = $Task
    provider        = $Provider
    model           = $Model
    dshExe          = $DshExe
    dshHome         = $DshHome
    repoRoot        = $RepoRoot
    overlay         = $OverlayPath
    startedAtUtc    = $startedAt.ToString('o')
    finishedAtUtc   = $finishedAt.ToString('o')
    durationSeconds = [math]::Round(($finishedAt - $startedAt).TotalSeconds, 2)
    exitCode        = $exitCode
    stdoutLines     = $stdoutLines.Count
    stderrBytes     = $stderrText.Length
    toolCallCount   = $toolCalls.Count
    toolResultCount = $toolResults.Count
    turnEndCount    = $turnEnds.Count
    pluginLogLines  = $pluginLogLines
    pluginLogEvents = $pluginLogEvents
    deepseekApiKeyPresentInParent = $hadApiKey
    deepseekApiKeyPresentInChild  = $false
    files           = @($SpecPath, $OverlayPath, $StdoutPath, $StderrPath, $ExitPath, $PluginLogPath)
}
Write-Utf8NoBom -Path $MetaPath -Text ($meta | ConvertTo-Json -Depth 6)

# -- Ket luan ------------------------------------------------------------------
$verdict = if ($toolCalls.Count -gt 0 -and $toolResults.Count -gt 0) {
    'TOOL_RAN'
} elseif ($toolCalls.Count -gt 0) {
    'TOOL_CALLED_NO_RESULT'
} elseif ($Plan -eq 'passthrough' -or -not $Enabled) {
    'NO_INTERVENTION (dung ky vong cho nhom doi chung)'
} else {
    'NO_TOOL'
}

Write-Host ''
Write-Host "run.ps1: exit code        = $exitCode"
Write-Host "run.ps1: tool_call        = $($toolCalls.Count)"
Write-Host "run.ps1: tool_result      = $($toolResults.Count)"
Write-Host "run.ps1: plugin log lines = $pluginLogLines"
Write-Host "run.ps1: verdict          = $verdict"
Write-Host ''
Write-Host 'Bang chung da luu:'
foreach ($file in @($OverlayPath, $StdoutPath, $StderrPath, $ExitPath, $PluginLogPath, $MetaPath, $SnippetPath, $CommandPath)) {
    $exists = Test-Path -LiteralPath $file
    Write-Host ("  [{0}] {1}" -f $(if ($exists) { 'x' } else { ' ' }), $file)
}
Write-Host ''
Write-Host "run.ps1: exit code (lan nua) = $exitCode"
exit $exitCode
