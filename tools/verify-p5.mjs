#!/usr/bin/env node
// 独立验收脚本 · P5（交付物：文档六件 + 映射表 + 自检 + 证据包）。
// 用法：node tools/verify-p5.mjs
// 只读：只看文件与跑一次自检审计，不改 data/ 与 src/。

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditTarget } from '../src/audit.mjs';
import { loadRulesConfig } from '../src/rules/index.mjs';
import { createSystemClock } from '../src/ports/clock.mjs';
import { createNetworkGuard } from '../src/ports/network-guard.mjs';
import { createPlaywrightPort } from '../src/ports/browser-port.mjs';
import { applyDecisions, loadDecisions } from '../src/verdict/decisions.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });

// 1. 文档六件
const DOCS = [
  ['01-SRS-需求规格说明书.md', 60],
  ['02-设计文档.md', 60],
  ['03-测试计划与用例卡.md', 60],
  ['04-测试记录与证据.md', 40],
  ['05-映射表.md', 20],
  ['06-复盘报告.md', 30],
];
for (const [name, minLines] of DOCS) {
  const path = join(ROOT, 'docs', name);
  if (!existsSync(path)) {
    fail(`文档 ${name}`, '缺文件');
    continue;
  }
  const text = readFileSync(path, 'utf8');
  const lines = text.split(/\r?\n/).length;
  const hasTitle = /^#\s+/m.test(text);
  lines >= minLines && hasTitle
    ? pass(`文档 ${name}`, `${lines} 行`)
    : fail(`文档 ${name}`, `${lines} 行，标题 ${hasTitle ? '有' : '无'}`);
}

// 2. 映射表：19 行，每条都指得到存在的文件
const mapPath = join(ROOT, 'docs', '05-映射表.md');
if (!existsSync(mapPath)) {
  fail('映射表可校验', '缺 docs/05-映射表.md');
} else {
  const text = readFileSync(mapPath, 'utf8');
  const rows = text.split(/\r?\n/).filter((line) => /\|\s*R-A11Y-\d{2}\b/.test(line));
  rows.length === 19 ? pass('映射表 19 行', 'R-A11Y-01~19 齐全') : fail('映射表 19 行', `${rows.length} 行`);

  const missing = [];
  for (const row of rows) {
    for (const token of row.match(/`[^`]+`/g) ?? []) {
      const path = token.replace(/`/g, '').trim();
      if (!/\.(mjs|json|csv|md|html)$/.test(path)) continue;
      if (path.includes(' ')) continue;
      if (!existsSync(join(ROOT, path))) missing.push(path);
    }
  }
  missing.length === 0 ? pass('映射表引用的文件都存在', '逐个 stat 过') : fail('映射表引用的文件都存在', [...new Set(missing)].join(' '));
}

// 3. 自检（R-A11Y-19）：0 高危 0 中危
const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });
try {
  const result = await auditTarget({ target: 'src/ui/index.html', port, clock, guard, config, withBoxes: false, phase: 'P5' });
  if (!result.ok) {
    fail('自检可跑', `${result.error.code}：${result.error.detail || result.error.message}`);
  } else {
    const { high, mid } = result.counts.bySeverity;
    high === 0 && mid === 0
      ? pass('自检 0 高危 0 中危', `违规 ${result.counts.violation}（高 ${high} / 中 ${mid}）/ 提示 ${result.counts.hint} / 待人工 ${result.counts.manual}`)
      : fail('自检 0 高危 0 中危', `高 ${high} 中 ${mid}`);
  }

  // 4. 裁定（R-18）跑得通且计数自洽。审计本身失败时只报失败原因，不许往下摸 counts
  //    （失败结果没有 counts，硬读会崩成 TypeError，把真正的失败原因盖掉）。
  const withDecisions = await auditTarget({ target: 'data/pages/fault/P07.html', port, clock, guard, config, withBoxes: false });
  if (!withDecisions.ok) {
    fail('人工裁定可用', `P07 审计失败（${withDecisions.error.code}）：${withDecisions.error.detail || withDecisions.error.message}`);
  } else {
    const decisions = loadDecisions(join(ROOT, 'data', 'decisions', 'decisions.json'));
    applyDecisions(withDecisions, decisions, config);
    const d = withDecisions.meta.decisions;
    const sumOk = withDecisions.counts.total ===
      withDecisions.counts.violation + withDecisions.counts.hint + withDecisions.counts.manual;
    d && !d.invalid && d.applied === 2 && sumOk
      ? pass('人工裁定可用', `应用 ${d.applied} 条（违规 ${d.asViolation} / 通过 ${d.asPass}），三区 ${withDecisions.counts.violation}/${withDecisions.counts.hint}/${withDecisions.counts.manual}`)
      : fail('人工裁定可用', JSON.stringify(d ?? {}));
  }
} finally {
  await port.close();
}

// 5. 证据包
const evidenceNeeded = ['baseline.txt', 'final.txt', 'metrics.json', 'self-audit.json'];
const missingEvidence = evidenceNeeded.filter((name) => !existsSync(join(ROOT, 'evidence', name)));
missingEvidence.length === 0 ? pass('证据文件齐', evidenceNeeded.join(' ')) : fail('证据文件齐', `缺 ${missingEvidence.join(' ')}`);

const shots = existsSync(join(ROOT, 'evidence', 'shots'))
  ? readdirSync(join(ROOT, 'evidence', 'shots')).filter((name) => name.endsWith('.png'))
  : [];
shots.length >= 9 ? pass('界面截图 ≥9 张', `${shots.length} 张`) : fail('界面截图 ≥9 张', `${shots.length} 张`);

// 6. 命令行工具完整（README 里承诺的五种用法都还在）
const cli = readFileSync(join(ROOT, 'src', 'cli.mjs'), 'utf8');
const flags = ['--json', '--snapshot', '--baseline', '--out', '--patch', '--decisions'];
const missingFlags = flags.filter((flag) => !cli.includes(flag));
missingFlags.length === 0 ? pass('CLI 六种用法齐全', flags.join(' ')) : fail('CLI 六种用法齐全', `缺 ${missingFlags.join(' ')}`);

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
console.log(`\n${results.length - bad.length} 通过 / ${bad.length} 未通过`);
console.log(bad.length === 0 ? 'PASS' : 'FAIL');
process.exit(bad.length === 0 ? 0 : 1);
