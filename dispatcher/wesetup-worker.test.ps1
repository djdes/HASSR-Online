param([string]$PackedFixtureFile, [string]$PlainFixtureFile)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'wesetup-worker.ps1'
$script:Root = $PSScriptRoot
$tokens = $null; $parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'Worker PowerShell syntax failed' }
foreach ($name in @('Process-SelfContained', 'Invoke-RalphText', 'Expand-GglWebmastersJob')) {
  $node = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name }, $true)
  if (-not $node) { throw "Missing worker function: $name" }
  Invoke-Expression $node.Extent.Text
}
$script:Cfg = @{ TimeoutSec = 100 }
$script:SELF_CONTAINED_SYSTEM = 'Return the requested advisory JSON only.'
$script:Completed = $null
$script:ShouldFailRalph = $false
$script:ExpectedPrompt = 'fixture prompt'
function Log([string]$message) {}
function Invoke-Claude { throw 'SEO analysis must not invoke Claude' }
function Invoke-RalphText([string]$promptText, [int]$watchdogSec) {
  if ($promptText -ne $script:ExpectedPrompt -or $watchdogSec -ne 100) { throw 'Ralph prompt or deadline changed' }
  if ($script:ShouldFailRalph) { return @{ ok = $false; text = ''; reason = 'fixture_failed' } }
  return @{ ok = $true; text = '{"summary":"fixture"}'; costUsd = 0; tokensIn = 0; tokensOut = 0 }
}
function Complete-Job($id, $ok, $text, $errorMessage, $cost) { $script:Completed = @{ id=$id; ok=$ok; text=$text; error=$errorMessage } }
$job = @{ id = 'fixture'; inputText = 'fixture prompt' }
if (-not (Process-SelfContained $job 'wesetup_ggl_webmasters')) { throw 'SEO worker failed' }
if (-not $script:Completed.ok -or $script:Completed.text -ne '{"summary":"fixture"}') { throw 'Queue completion contract failed' }
$articleJob = @{ id = 'fixture-article'; inputText = "type: wesetup_ggl_article`nfixture article prompt" }
$script:ExpectedPrompt = $articleJob.inputText
if (-not (Process-SelfContained $articleJob 'wesetup_ggl_article')) { throw 'GGL article worker failed' }
if (-not $script:Completed.ok -or $script:Completed.id -ne 'fixture-article' -or $script:Completed.text -ne '{"summary":"fixture"}') { throw 'GGL article completion contract failed' }
$script:ExpectedPrompt = 'fixture prompt'
$script:ShouldFailRalph = $true
if (Process-SelfContained $job 'wesetup_ggl_webmasters') { throw 'Failed Ralph call must fail the queue job' }
if ($script:Completed.ok -or $script:Completed.error -ne 'ralph:fixture_failed') { throw 'Wrong Ralph failure attribution' }
$script:ExpectedPrompt = $articleJob.inputText
if (Process-SelfContained $articleJob 'wesetup_ggl_article') { throw 'Failed Ralph article call must fail the queue job' }
if ($script:Completed.ok -or $script:Completed.error -ne 'ralph:fixture_failed') { throw 'Wrong Ralph article failure attribution' }
function Pack-Fixture([string]$text) {
  $path = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($path, $text, [Text.UTF8Encoding]::new($false))
    $code = "process.stdout.write(require('node:zlib').brotliCompressSync(require('node:fs').readFileSync(process.argv[1])).toString('base64'))"
    $packed = & node -e $code $path
    if ($LASTEXITCODE -ne 0) { throw 'Fixture compression failed' }
    return "type: wesetup_ggl_webmasters`nencoding: brotli-base64-v1`n`n" + $packed
  } finally { Remove-Item -LiteralPath $path }
}
$script:ShouldFailRalph = $false
$script:ExpectedPrompt = "type: wesetup_ggl_webmasters`n" + ('fixture-site-123;' * 6000) + [char]0x0416
$job.inputText = Pack-Fixture $script:ExpectedPrompt
if ((Expand-GglWebmastersJob $job.inputText) -cne $script:ExpectedPrompt) { throw 'Compressed fixture did not roundtrip' }
if (-not (Process-SelfContained $job 'wesetup_ggl_webmasters') -or -not $script:Completed.ok) { throw 'Lossless compressed routing failed' }
foreach ($invalid in @(
  "type: wesetup_ggl_webmasters`nencoding: brotli-base64-v1`n`nINVALID!",
  (Pack-Fixture 'type: other'),
  (Pack-Fixture ("type: wesetup_ggl_webmasters`n" + ('a' * 650001))),
  (Pack-Fixture ("type: wesetup_ggl_webmasters`n" + ('a' * 2700000)))
)) {
  $job.inputText = $invalid
  if (Process-SelfContained $job 'wesetup_ggl_webmasters') { throw 'Invalid payload reached the model' }
  if ($script:Completed.error -ne 'ralph:invalid_ggl_payload') { throw 'Invalid envelope failure contract changed' }
}
if ($PackedFixtureFile -or $PlainFixtureFile) {
  if (-not $PackedFixtureFile -or -not $PlainFixtureFile) { throw 'Both interop fixture paths are required' }
  $decoded = Expand-GglWebmastersJob ([IO.File]::ReadAllText($PackedFixtureFile, [Text.Encoding]::UTF8))
  if ($decoded -cne [IO.File]::ReadAllText($PlainFixtureFile, [Text.Encoding]::UTF8)) { throw 'Node-to-PowerShell Unicode roundtrip failed' }
}
# ---- wesetup_ppk_import: scans of a paper PPK, own system prompt, up to 6 pages, own timeout ----
foreach ($name in @('Parse-KeyLines', 'Split-VisionJob', 'Test-VisionImageUrl', 'Invoke-VisionExtract', 'Read-PpkImportSystemPrompt', 'Get-PpkImportTimeoutSec', 'Process-PpkImport', 'Process-VisionExtract', 'Process-Job', 'Submit-PpkImport', 'Update-PpkImportChild', 'Invoke-PpkJobFile')) {
  $node = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name }, $true)
  if (-not $node) { throw "Missing worker function: $name" }
  Invoke-Expression $node.Extent.Text
}
foreach ($var in @('VISION_JOB_TYPE', 'VISION_MAX_IMAGES', 'VISION_IMAGE_PATH', 'VISION_SYSTEM', 'PPK_IMPORT_JOB_TYPE', 'PPK_IMPORT_MAX_IMAGES', 'PPK_IMPORT_PROMPT_PATH', 'KNOWN_TYPES', 'script:PpkQueue', 'script:PpkChild')) {
  $node = $ast.Find({ param($a) $a -is [System.Management.Automation.Language.AssignmentStatementAst] -and $a.Left.Extent.Text -eq "`$$var" }, $false)
  if (-not $node) { throw "Missing worker constant: $var" }
  Invoke-Expression $node.Extent.Text
}
if ($PPK_IMPORT_JOB_TYPE -ne 'wesetup_ppk_import' -or $PPK_IMPORT_MAX_IMAGES -ne 6) { throw 'PPK import type or page limit changed' }
$script:Cfg = @{ TimeoutSec = 100; PpkImportTimeoutSec = 600; SiteBaseUrl = 'https://wesetup.ru' }
$script:VisionCall = $null
function Get-VisionImage([string]$url) { return @{ bytes = [byte[]](0xFF, 0xD8, 0xFF, 0x00); mediaType = 'image/jpeg' } }
function Invoke-VisionOnImages($images, [string]$instruction, [string]$systemText, [int]$watchdogSec) {
  $n = 0
  foreach ($img in $images) { $n++ }
  $script:VisionCall = @{ count = $n; instruction = $instruction; system = $systemText; timeout = $watchdogSec }
  return @{ ok = $true; text = '{"lastSection":null,"sections":{}}'; costUsd = 0; tokensIn = 0; tokensOut = 0 }
}
function New-ScanJob([int]$pages, [string]$type = 'wesetup_ppk_import') {
  $lines = @("type: $type")
  for ($i = 1; $i -le $pages; $i++) { $lines += "image_url: https://wesetup.ru/api/ai/vision-image/$('a' * 32)-jpg?exp=1&sig=s$i" }
  $lines += '---'
  $lines += 'scan batch instruction'
  return ($lines -join "`n")
}
$promptText = [IO.File]::ReadAllText($PPK_IMPORT_PROMPT_PATH, [Text.Encoding]::UTF8)
if (-not $promptText.Contains('"controlPoints"')) { throw 'PPK import prompt file not found next to the worker' }

$scanJob = @{ id = 'scan-6'; inputText = (New-ScanJob 6) }
if (-not (Process-PpkImport $scanJob)) { throw 'PPK import with 6 pages failed' }
if (-not $script:Completed.ok -or $script:Completed.id -ne 'scan-6') { throw 'PPK import completion contract failed' }
if ($script:VisionCall.count -ne 6 -or $script:VisionCall.instruction -ne 'scan batch instruction') { throw 'PPK import images or instruction lost' }
if ($script:VisionCall.system -ne $promptText.Trim()) { throw 'PPK import system prompt did not reach the engine' }
if ($script:VisionCall.timeout -ne 600) { throw 'PPK import timeout is not PpkImportTimeoutSec' }

$script:VisionCall = $null
$scanJob = @{ id = 'scan-7'; inputText = (New-ScanJob 7) }
if (Process-PpkImport $scanJob) { throw 'PPK import with 7 pages must fail' }
if ($script:Completed.error -ne 'ppk_import:too_many_images' -or $script:VisionCall) { throw 'Seventh page reached the engine' }

$realPromptPath = $PPK_IMPORT_PROMPT_PATH
$PPK_IMPORT_PROMPT_PATH = Join-Path $PSScriptRoot 'prompts/does-not-exist.md'
$scanJob = @{ id = 'scan-noprompt'; inputText = (New-ScanJob 2) }
if (Process-PpkImport $scanJob) { throw 'PPK import without the prompt file must fail' }
if ($script:Completed.error -ne 'ppk_import:system_prompt_missing' -or $script:VisionCall) { throw 'Missing prompt file contract changed' }
$PPK_IMPORT_PROMPT_PATH = $realPromptPath

# Photo recognition keeps its own prompt, 3-photo limit and timeout.
$visionJob = @{ id = 'vision-3'; inputText = (New-ScanJob 3 'wesetup_vision_extract') }
if (-not (Process-Job $visionJob)) { throw 'Vision job failed' }
if ($script:VisionCall.system -ne $VISION_SYSTEM -or $script:VisionCall.timeout -ne 100) { throw 'Vision job lost its prompt or timeout' }
$visionJob = @{ id = 'vision-4'; inputText = (New-ScanJob 4 'wesetup_vision_extract') }
if (Process-Job $visionJob) { throw 'Vision job with 4 photos must fail' }
if ($script:Completed.error -ne 'vision:too_many_images') { throw 'Vision photo limit changed' }

# A foreign link is refused before any download.
$foreign = (New-ScanJob 1).Replace('https://wesetup.ru/', 'https://evil.example/')
$scanJob = @{ id = 'scan-foreign'; inputText = $foreign }
if (Process-PpkImport $scanJob) { throw 'Foreign image host must be refused' }
if ($script:Completed.error -ne 'ppk_import:image_url_refused:foreign_host') { throw 'Foreign host refusal contract changed' }

# Main loop: a PPK batch takes minutes, so it goes to a child process and the
# loop stays free for short jobs (photo callers give up after 100 s).
$script:Started = New-Object System.Collections.Generic.List[string]
$script:FakeChild = $null
function New-FakeChild {
  $p = [pscustomobject]@{ Id = 4242; HasExited = $false; Killed = $false }
  $p | Add-Member -MemberType ScriptMethod -Name Kill -Value { $this.Killed = $true; $this.HasExited = $true }
  return $p
}
function Start-PpkImportChild($job) { $script:Started.Add([string]$job.id); $script:FakeChild = New-FakeChild; return $script:FakeChild }
$script:Completed = $null
$script:VisionCall = $null
if (-not (Process-Job @{ id = 'ppk-a'; inputText = (New-ScanJob 4) })) { throw 'PPK handoff must report success' }
if ($script:Started.Count -ne 1 -or $script:Started[0] -ne 'ppk-a') { throw 'PPK job was not handed to a child process' }
if ($script:VisionCall -or $script:Completed) { throw 'Main loop must not run or complete a PPK job itself' }
Process-Job @{ id = 'ppk-b'; inputText = (New-ScanJob 4) } | Out-Null
if ($script:Started.Count -ne 1 -or $script:PpkQueue.Count -ne 1) { throw 'Second PPK job must wait for the running child' }
if (-not (Process-Job @{ id = 'vision-busy'; inputText = (New-ScanJob 1 'wesetup_vision_extract') }) -or $script:Completed.id -ne 'vision-busy') { throw 'Short job blocked by a running PPK child' }
$script:FakeChild.HasExited = $true
Update-PpkImportChild
if ($script:Started.Count -ne 2 -or $script:Started[1] -ne 'ppk-b' -or $script:PpkQueue.Count -ne 0) { throw 'Queued PPK job did not start after the child exited' }

# Watchdog: a child that outlives PpkImportTimeoutSec plus grace is stopped and its job failed.
$script:PpkChild.startedAt = (Get-Date).AddSeconds(-1200)
$script:Completed = $null
Update-PpkImportChild
if (-not $script:FakeChild.Killed -or $script:Completed.id -ne 'ppk-b' -or $script:Completed.error -ne 'ppk_import:timeout' -or $script:PpkChild) { throw 'Hung PPK child not stopped' }

# A child that cannot start fails its job at once instead of leaving it claimed.
function Start-PpkImportChild($job) { throw 'spawn refused' }
Process-Job @{ id = 'ppk-c'; inputText = (New-ScanJob 1) } | Out-Null
if ($script:Completed.id -ne 'ppk-c' -or $script:Completed.error -ne 'ppk_import:child_start_failed' -or $script:PpkChild) { throw 'Child start failure not reported' }

# Child process side: reads the job file, deletes it (signed links), runs the import inline.
$jobFile = Join-Path ([IO.Path]::GetTempPath()) ('ppk-test-' + [guid]::NewGuid().ToString('N') + '.json')
[IO.File]::WriteAllText($jobFile, (@{ id = 'ppk-child'; inputText = (New-ScanJob 2) } | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
$script:VisionCall = $null
if (-not (Invoke-PpkJobFile $jobFile)) { throw 'Child run failed' }
if (Test-Path -LiteralPath $jobFile) { throw 'Child must delete the job file' }
if ($script:Completed.id -ne 'ppk-child' -or -not $script:Completed.ok -or $script:VisionCall.count -ne 2) { throw 'Child did not run the import' }

Write-Output 'PASS: syntax, Ralph-only routing, prompt/deadline, lossless compression, expansion limits, successful and failed queue completion; PPK scan import (6 pages, 7th refused, own prompt and timeout, missing prompt, foreign host, child process handoff, queue, watchdog); no Claude or external calls.'

