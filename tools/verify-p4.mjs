#!/usr/bin/env node
// 独立验收脚本 · P4（数据集齐备 + 两层指标 + 待人工率 + 单页耗时）。
// 用法：node tools/verify-p4.mjs
// 只读：自己算，不改 data/ 与 src/；指标落 evidence/metrics.json 的活儿由 tools/metrics.mjs 干。
// 逐页实测耗时写 evidence/perf.json（性能数字的唯一出处）。
// 纪律：浏览器起不来、或任一页审计失败，依赖审计的检查一律判失败——
// 没跑成不许报通过（组员机器上 ms-playwright 为空时，这里曾经假绿）。

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditTarget } from '../src/audit.mjs';
import { loadRulesConfig } from '../src/rules/index.mjs';
import { createSystemClock } from '../src/ports/clock.mjs';
import { createNetworkGuard } from '../src/ports/network-guard.mjs';
import { createPlaywrightPort } from '../src/ports/browser-port.mjs';
import { perfBudgetFor, writePerfEvidence } from './perf-evidence.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });

const listHtml = (dir) => {
  const full = join(ROOT, 'data', 'pages', dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).filter((name) => name.toLowerCase().endsWith('.html')).sort();
};

const fault = listHtml('fault');
const clean = listHtml('clean');
const real = listHtml('real');

fault.length === 12 ? pass('故障页 12 个', fault.join(' ')) : fail('故障页 12 个', `${fault.length} 个`);
clean.length === 3 ? pass('合规页 3 个', clean.join(' ')) : fail('合规页 3 个', `${clean.length} 个`);
real.length >= 3 ? pass('真实页快照 ≥3 个', `${real.join(' ')}（本期为仿真实页，报告需注明）`) : fail('真实页快照 ≥3 个', `${real.length} 个`);

const patchFiles = existsSync(join(ROOT, 'data', 'patches'))
  ? readdirSync(join(ROOT, 'data', 'patches')).filter((name) => name.endsWith('.json'))
  : [];
patchFiles.length === 7 ? pass('补丁样本 7 版', patchFiles.sort().join(' ')) : fail('补丁样本 7 版', `${patchFiles.length} 版`);

// 标注表
const labelsPath = join(ROOT, 'data', 'labels', 'labels.csv');
if (!existsSync(labelsPath)) {
  fail('标注表存在', '缺 data/labels/labels.csv');
} else {
  const rows = readFileSync(labelsPath, 'utf8').split(/\r?\n/).filter(Boolean).slice(1);
  rows.length >= 80 ? pass('标注 ≥80 行', `${rows.length} 行`) : fail('标注 ≥80 行', `${rows.length} 行`);
  const missing = [...fault, ...clean, ...real]
    .map((name) => name.replace(/\.html$/i, ''))
    .filter((id) => !rows.some((row) => row.startsWith(`${id},`)));
  missing.length === 0 ? pass('每页都有标注', `${fault.length + clean.length + real.length} 页`) : fail('每页都有标注', `缺 ${missing.join(' ')}`);
}

const web = listHtml('web');
if (web.length >= 3) {
  const evidencePath = join(ROOT, 'evidence', 'real-pages.json');
  const captured = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, 'utf8')) : null;
  const okPages = (captured?.pages ?? []).filter((page) => page.ok).length;
  okPages === web.length
    ? pass('真实页离线快照 ≥3 份', `${web.join(' ')}（抽查结果见 evidence/real-pages.json，不进指标分母）`)
    : fail('真实页离线快照 ≥3 份', captured ? `${okPages}/${web.length} 页审计成功` : '先跑 node tools/real-pages.mjs');
} else {
  fail('真实页离线快照 ≥3 份', `${web.length} 份`);
}

// 逐页审计：合规页必须 0；真实页待人工率；单页耗时（常规页与边界页分档，见 spec/变更申请-02.md）
const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });

const perfRows = [];
const auditFailures = [];

async function auditPage(dir, name) {
  const result = await auditTarget({ target: `data/pages/${dir}/${name}`, port, clock, guard, config, withBoxes: false });
  if (!result.ok) {
    auditFailures.push(`${name}（${result.error.code}）`);
    return null;
  }
  perfRows.push({
    page: name.replace(/\.html$/i, ''),
    auditMs: result.meta.auditMs,
    elementCount: result.page.elementCount,
    byteSize: result.page.byteSize,
  });
  return result;
}

try {
  // 先确认浏览器真的起来了。起不来就整段判失败，不许后面的检查拿空结果凑绿。
  let browserReady = true;
  try {
    await port.warmup();
    pass('浏览器可启动', port.browserName ?? '已启动');
  } catch (error) {
    browserReady = false;
    fail('浏览器可启动', String(error?.message ?? error));
  }

  if (!browserReady) {
    fail('合规页 0 违规 0 提示 0 待人工', '浏览器没起来，未审计，不判通过');
    fail('真实页待人工率 ≤30%', '浏览器没起来，未审计，不判通过');
    fail('单页审计耗时分档达标', '浏览器没起来，未审计，不判通过');
  } else {
    let cleanHits = 0;
    let cleanAudited = 0;
    for (const name of clean) {
      const result = await auditPage('clean', name);
      if (!result) continue;
      cleanAudited += 1;
      cleanHits += result.counts.violation + result.counts.hint + result.counts.manual;
    }
    cleanAudited === clean.length && cleanHits === 0
      ? pass('合规页 0 违规 0 提示 0 待人工', `${clean.length} 页全零`)
      : fail('合规页 0 违规 0 提示 0 待人工', cleanAudited < clean.length ? `只审计了 ${cleanAudited}/${clean.length} 页` : `共报 ${cleanHits} 条`);

    let manual = 0;
    let total = 0;
    let realAudited = 0;
    for (const name of real) {
      const result = await auditPage('real', name);
      if (!result) continue;
      realAudited += 1;
      manual += result.counts.manual;
      total += result.counts.total;
    }
    const rate = total ? manual / total : 0;
    realAudited === real.length && total > 0 && rate <= 0.3
      ? pass('真实页待人工率 ≤30%', `${manual}/${total} = ${(rate * 100).toFixed(1)}%`)
      : fail('真实页待人工率 ≤30%', realAudited < real.length ? `只审计了 ${realAudited}/${real.length} 页` : `${(rate * 100).toFixed(1)}%`);

    let faultAudited = 0;
    for (const name of fault) {
      const result = await auditPage('fault', name);
      if (result) faultAudited += 1;
    }

    const expectedPages = clean.length + real.length + fault.length;
    if (perfRows.length < expectedPages) {
      fail('单页审计耗时分档达标', `只测了 ${perfRows.length}/${expectedPages} 页，失败：${auditFailures.join(' ')}`);
    } else {
      const slow = perfRows
        .map((row) => ({ ...row, ...perfBudgetFor(row.elementCount, config) }))
        .filter((row) => row.auditMs > row.budgetMs)
        .map((row) => `${row.page} ${row.auditMs}ms（${row.tier === 'boundary' ? '边界页' : '常规页'}上限 ${row.budgetMs}ms）`);
      const boundary = perfRows.filter((row) => perfBudgetFor(row.elementCount, config).tier === 'boundary');
      slow.length === 0
        ? pass(
            '单页审计耗时分档达标',
            `常规页 ≤${config.audit.perf.regularPageMs} ms；边界页 ${boundary.map((row) => `${row.page} ${row.auditMs}ms`).join(' ')}（上限 ${config.audit.perf.boundaryPageMs} ms）；逐页实测见 evidence/perf.json`,
          )
        : fail('单页审计耗时分档达标', slow.join(' '));
      writePerfEvidence(ROOT, {
        source: 'tools/verify-p4.mjs',
        browserName: port.browserName,
        pages: perfRows,
        config,
      });
    }
  }
} finally {
  await port.close();
}

// 指标文件（由 tools/metrics.mjs 生成）
const metricsPath = join(ROOT, 'evidence', 'metrics.json');
if (!existsSync(metricsPath)) {
  fail('指标文件', '先跑 node tools/metrics.mjs');
} else {
  const metrics = JSON.parse(readFileSync(metricsPath, 'utf8'));
  const v = metrics.verdict ?? {};
  const bad = Object.entries(v).filter(([, ok]) => !ok).map(([key]) => key);
  bad.length === 0 ? pass('七条指标判据全过', JSON.stringify(v)) : fail('七条指标判据全过', bad.join(' '));
  const caveats = metrics.caveats ?? [];
  caveats.length >= 3 ? pass('指标局限已声明', `${caveats.length} 条`) : fail('指标局限已声明', `${caveats.length} 条`);
}

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
console.log(`\n${results.length - bad.length} 通过 / ${bad.length} 未通过`);
console.log(bad.length === 0 ? 'PASS' : 'FAIL');
process.exit(bad.length === 0 ? 0 : 1);
