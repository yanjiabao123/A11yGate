# A11yGate 全量测试（Windows 主入口）。输出同时落 evidence\final.txt。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\run-tests.ps1
#       .\run-tests.cmd  （薄包装，等价）

$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot

$log = Join-Path $PSScriptRoot 'evidence\final.txt'
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
"「A11yGate 全量测试」 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Set-Content -LiteralPath $log -Encoding utf8

$failed = 0

function Step {
  param(
    [string]$Title,
    [string[]]$CommandArgs,
    [string]$Executable = 'node'
  )
  Write-Host ""
  Write-Host "=== $Title ===" -ForegroundColor Cyan
  "=== $Title ===" | Add-Content -LiteralPath $log -Encoding utf8
  $output = & $Executable @CommandArgs 2>&1 | Out-String
  Write-Host $output.TrimEnd()
  $output.TrimEnd() | Add-Content -LiteralPath $log -Encoding utf8
  if ($LASTEXITCODE -ne 0) {
    Write-Host "--- $Title : FAIL" -ForegroundColor Red
    "--- $Title : FAIL" | Add-Content -LiteralPath $log -Encoding utf8
    $script:failed += 1
  } else {
    Write-Host "--- $Title : PASS" -ForegroundColor Green
    "--- $Title : PASS" | Add-Content -LiteralPath $log -Encoding utf8
  }
}

Step -Title '1/7 逻辑层 node --test'          -CommandArgs @('--test')
Step -Title '2/7 P1 门禁（12 页 + 幂等 + 注册表）' -CommandArgs @('tools/verify-p1.mjs')
Step -Title '3/7 P2 门禁（三栏 + 描边 + 四态）'   -CommandArgs @('tools/verify-p2.mjs')
Step -Title '4/7 P3 门禁（裁决 7 版 + 导出 + 回归）' -CommandArgs @('tools/verify-p3.mjs')
Step -Title '5/7 指标（两层指标 + 待人工率）'      -CommandArgs @('tools/metrics.mjs')
Step -Title '6/7 P4 门禁（数据集 + 耗时）'        -CommandArgs @('tools/verify-p4.mjs')
Step -Title '7/7 P5 门禁（文档 + 映射表 + 自检）'  -CommandArgs @('tools/verify-p5.mjs')

Write-Host ""
Write-Host '=== 收尾：用工具审自己的界面（R-A11Y-19），结果落 evidence/self-audit.json ===' -ForegroundColor Cyan
$selfJson = & node src/cli.mjs src/ui/index.html --json 2>$null
$selfJson | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'evidence\self-audit.json') -Encoding utf8
$report = $selfJson | ConvertFrom-Json
$line = "自检：违规 $($report.counts.violation)（高 $($report.counts.bySeverity.high) / 中 $($report.counts.bySeverity.mid) / 低 $($report.counts.bySeverity.low)）· 提示 $($report.counts.hint) · 待人工 $($report.counts.manual)"
Write-Host $line
$line | Add-Content -LiteralPath $log -Encoding utf8
if ($report.counts.bySeverity.high -eq 0 -and $report.counts.bySeverity.mid -eq 0) {
  Write-Host '--- 自检 : PASS' -ForegroundColor Green
  '--- 自检 : PASS' | Add-Content -LiteralPath $log -Encoding utf8
} else {
  Write-Host '--- 自检 : FAIL' -ForegroundColor Red
  '--- 自检 : FAIL' | Add-Content -LiteralPath $log -Encoding utf8
  $failed += 1
}

Write-Host ""
if ($failed -eq 0) {
  Write-Host '全部通过。' -ForegroundColor Green
  '全部通过。' | Add-Content -LiteralPath $log -Encoding utf8
  exit 0
}
Write-Host "有 $failed 道未通过，见上面 FAIL 行。" -ForegroundColor Red
"有 $failed 道未通过。" | Add-Content -LiteralPath $log -Encoding utf8
exit 1
