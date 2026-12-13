#!/usr/bin/env node
/**
 * 命令行入口。
 *
 *   node src/cli.mjs <page.html> [--json] [--snapshot <快照.json>]
 *   node src/cli.mjs <page.html> --baseline <上一份.json> [--out <目录>]
 *   node src/cli.mjs <page.html> --patch <data/patches/p01.json> [--json]
 *
 * --json            只输出结果 JSON（stdout 干净，便于 jq / 门禁脚本）
 * --snapshot        用假快照端口（不启浏览器），离线复算规则
 * --baseline        与上一份结果比，出"修复 / 新增 / 残留"
 * --out <目录>      同时写 <页面名>.report.json 与 .report.md
 * --patch <文件>    裁决一版候选补丁（R-A11Y-17）
 *
 * 退出码：0 = 跑完（有几条违规都是 0）；1 = 四类错误码之一或跑崩；
 *         2 = 参数错；3 = 补丁被拒（裁决本身跑完了，结论是拒绝）。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import process from 'node:process';

import { auditTarget } from './audit.mjs';
import { createSystemClock } from './ports/clock.mjs';
import { createNetworkGuard } from './ports/network-guard.mjs';
import { createPlaywrightPort, createSnapshotPort } from './ports/browser-port.mjs';
import { loadRulesConfig } from './rules/index.mjs';
import { adjudicatePatch, loadPatch, REJECT_CODES } from './verdict/patch.mjs';
import { applyDecisions, loadDecisions } from './verdict/decisions.mjs';
import { renderMarkdown } from './report/markdown.mjs';
import { compareReports, formatRegression } from './report/regress.mjs';
import { SEVERITY_LABEL } from './verdict/severity.mjs';

const USAGE = [
  '用法：',
  '  node src/cli.mjs <page.html|http://127.0.0.1:端口/页> [--json] [--snapshot <快照.json>]',
  '  node src/cli.mjs <page.html> --baseline <上一份结果.json> [--out <输出目录>]',
  '  node src/cli.mjs <page.html> --patch <data/patches/pNN.json> [--json]',
  '  --json            输出结果 JSON',
  '  --snapshot <文件>  用假快照跑（不启动浏览器）',
  '  --baseline <文件>  与上一份结果对比，出修复 / 新增 / 残留',
  '  --out <目录>       同时导出 <页面名>.report.json 与 <页面名>.report.md',
  '  --patch <文件>     裁决一版候选补丁',
  '  --decisions <文件> 读人工裁定，把待人工条目改判（R-18 最小版）',
].join('\n');

const ZONE_LABEL = { violation: '违规', hint: '提示', manual: '待人工' };

function parseArgs(argv) {
  const options = { target: null, json: false, snapshot: null, baseline: null, out: null, patch: null, decisions: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--snapshot') options.snapshot = argv[(i += 1)];
    else if (arg === '--baseline') options.baseline = argv[(i += 1)];
    else if (arg === '--out') options.out = argv[(i += 1)];
    else if (arg === '--patch') options.patch = argv[(i += 1)];
    else if (arg === '--decisions') options.decisions = argv[(i += 1)];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('-')) throw new Error(`看不懂的参数：${arg}`);
    else if (!options.target) options.target = arg;
    else throw new Error(`多余的参数：${arg}`);
  }
  return options;
}

function evidenceText(evidence) {
  const skip = new Set(['occurrences']);
  const pairs = Object.entries(evidence ?? {})
    .filter(([key, value]) => !skip.has(key) && value !== null && value !== undefined && value !== '')
    .slice(0, 5)
    .map(([key, value]) => `${key} ${value}`);
  return pairs.join('　') || '-';
}

function renderHuman(result, regression) {
  const { page, counts, meta, zones } = result;
  const lines = [];
  lines.push(`页面：${page.title || '（无标题）'}　${page.target}`);
  lines.push(`规模：${page.elementCount} 个元素 / ${page.byteSize} 字节　lang=${page.lang || '未声明'}`);
  lines.push(`注册：${meta.registry.activeCount}/${meta.registry.plannedCount} 条规则`);
  lines.push(
    `三区：违规 ${counts.violation}（高 ${counts.bySeverity.high} / 中 ${counts.bySeverity.mid} / 低 ${counts.bySeverity.low}）· 提示 ${counts.hint} · 待人工 ${counts.manual}`,
  );
  lines.push(
    `只读：${meta.fileUnchanged ? '审计前后 sha256 相等' : '★ 前后不相等，缺陷'}　外部请求：${meta.requests.external}　耗时：${meta.auditMs} ms`,
  );
  if (meta.dedupe) {
    lines.push(
      `去重：原始 ${meta.dedupe.before} → 保留 ${meta.dedupe.after}（同元素合并 ${meta.dedupe.sameElement}，同组件合并 ${meta.dedupe.sameComponent}）`,
    );
  }
  for (const zone of ['violation', 'hint', 'manual']) {
    for (const hit of zones[zone]) {
      const head =
        zone === 'violation'
          ? `[违规] ${hit.ruleId} ${SEVERITY_LABEL[hit.severity] ?? ''}　实测 ${hit.measured} / 期望 ${hit.expected}${hit.evidence?.hitCount > 1 ? `　（同一缺陷 ${hit.evidence.hitCount} 处）` : ''}`
          : zone === 'manual'
            ? `[待人工] ${hit.ruleId}　${hit.note ?? ''}（期望 ${hit.expected}）`
            : `[提示] ${hit.ruleId}　${hit.note ?? ''}`;
      lines.push(head);
      lines.push(`  定位：${hit.locator}`);
      lines.push(`  证据：${evidenceText(hit.evidence)}`);
      for (const suggestion of hit.suggestions ?? []) {
        lines.push(`  建议：${suggestion.property} ${suggestion.from} → ${suggestion.to}（${suggestion.ratio}:1）`);
      }
    }
  }
  if (regression) lines.push(`回归：${formatRegression(regression)}`);
  return lines.join('\n');
}

function renderPatchHuman(result) {
  const lines = [];
  lines.push(`裁决：${result.accepted ? '接受' : '拒绝'}　补丁 ${result.patch?.page ?? '?'}　操作 ${result.patch?.ops ?? 0} 条`);
  lines.push(
    `基线：违规 ${result.baseline.counts.violation}（高 ${result.baseline.counts.bySeverity.high} / 中 ${result.baseline.counts.bySeverity.mid} / 低 ${result.baseline.counts.bySeverity.low}）`,
  );
  if (result.patched) {
    lines.push(
      `副本：违规 ${result.patched.counts.violation}（高 ${result.patched.counts.bySeverity.high} / 中 ${result.patched.counts.bySeverity.mid} / 低 ${result.patched.counts.bySeverity.low}）`,
    );
  }
  lines.push(
    `耗时：基线 ${result.meta.baselineMs} ms + 副本 ${result.meta.patchedMs} ms = ${result.meta.totalMs} ms　原文件未被改写：${result.meta.fileUnchanged ? '是' : '否'}`,
  );
  for (const reason of result.reasons) {
    lines.push(`  拒绝原因 [${reason.code} ${REJECT_CODES[reason.code] ?? ''}] ${reason.ruleId ?? ''} ${reason.note ?? ''}`);
    if (reason.locator) lines.push(`    定位：${reason.locator}`);
  }
  if (!result.reasons.length) lines.push('  三条判据全过：目标消失、新引入 0、其余不变。');
  return lines.join('\n');
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }

  if (options.help || !options.target) {
    process.stdout.write(`${USAGE}\n`);
    return options.help ? 0 : 2;
  }

  const config = loadRulesConfig();
  const clock = createSystemClock();
  const guard = createNetworkGuard();
  let port;
  try {
    port =
      options.snapshot != null
        ? createSnapshotPort(JSON.parse(readFileSync(options.snapshot, 'utf8')))
        : createPlaywrightPort({ config, guard });
  } catch (error) {
    process.stderr.write(`快照读不出来：${error.message}\n`);
    return 1;
  }

  try {
    if (typeof port.warmup === 'function') {
      try {
        await port.warmup();
      } catch {
        // 启动失败由采集统一报 PAGE_LOAD_FAILED，不在这里抢先下结论
      }
    }

    // 补丁裁决是一条独立流水线：自己跑基线、自己跑副本，不共用一次审计的中间量。
    if (options.patch) {
      const patch = loadPatch(options.patch);
      const result = await adjudicatePatch({
        target: options.target,
        patch,
        port,
        clock,
        guard,
        config,
      });
      if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else process.stdout.write(`${result.ok ? renderPatchHuman(result) : `裁决没跑完：${result.error?.message}（${result.error?.code}）`}\n`);
      if (!result.ok) return 1;
      return result.accepted ? 0 : 3;
    }

    const result = await auditTarget({
      target: options.target,
      port,
      clock,
      guard,
      config,
      withBoxes: true,
      phase: 'P1',
    });

    if (!result.ok) {
      if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else process.stdout.write(`审计没跑完：${result.error.message}（${result.error.code}）\n`);
      return 1;
    }

    // R-18 最小版：人工裁定只改判与标记，不改三区模型；文件读坏了整体回退，一个数都不改。
    if (options.decisions) {
      applyDecisions(result, loadDecisions(options.decisions), config);
    }

    let regression = null;
    if (options.baseline) {
      const baseline = JSON.parse(readFileSync(options.baseline, 'utf8'));
      regression = compareReports(baseline, result);
      result.regression = regression;
    }

    if (options.out) {
      const dir = resolve(options.out);
      mkdirSync(dir, { recursive: true });
      const stem = basename(options.target, extname(options.target));
      const jsonPath = join(dir, `${stem}.report.json`);
      const mdPath = join(dir, `${stem}.report.md`);
      writeFileSync(jsonPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
      writeFileSync(mdPath, renderMarkdown(result, { regression }), 'utf8');
      if (!options.json) process.stdout.write(`已导出：${jsonPath}\n已导出：${mdPath}\n`);
    }

    if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else process.stdout.write(`${renderHuman(result, regression)}\n`);
    return 0;
  } finally {
    await port.close();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`跑崩了：${error?.message ?? error}\n`);
    process.exitCode = 1;
  });
