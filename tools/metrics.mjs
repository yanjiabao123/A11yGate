#!/usr/bin/env node
/**
 * 两层指标 + 待人工率 + 裁决正确率（spec 第六节口径）。
 *
 * 跑法：node tools/metrics.mjs [--json]
 * 只读：不改 data/ 与 src/，结果写 evidence/metrics.json，
 * 逐页实测耗时写 evidence/perf.json（性能数字的唯一出处，连机器信息一起记）。
 * 任一页审计失败就整轮作废：不覆盖已有证据，退出码非 0。
 *
 * 口径与局限（必须随数字一起报）：
 *   1. 匹配按「页 × 准则号 × 区」的条数配对，不逐条对定位符 —— 定位符由工具生成，
 *      标注阶段还没有这个值，逐条对会被工具的写法绑死。
 *   2. 召回的分子分母只含标注为 violation 的行；提示与待人工不进召回分母。
 *   3. 误报分母 = 本次总报数（含提示，不含待人工）；分子 = 报出但标注里没有对应行的条目。
 *   4. 自证层标签由造页清单给出，泛化层标签由埋点设计给出，两者都不是盲标；
 *      泛化层用的是 3 个仿真实页（真实页快照需联网另存，本期未做），属弱证据。
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditTarget } from '../src/audit.mjs';
import { loadRulesConfig } from '../src/rules/index.mjs';
import { createSystemClock } from '../src/ports/clock.mjs';
import { createNetworkGuard } from '../src/ports/network-guard.mjs';
import { createPlaywrightPort } from '../src/ports/browser-port.mjs';
import { adjudicatePatch, loadPatch } from '../src/verdict/patch.mjs';
import { writePerfEvidence } from './perf-evidence.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AS_JSON = process.argv.includes('--json');

function readLabels() {
  const text = readFileSync(join(ROOT, 'data', 'labels', 'labels.csv'), 'utf8');
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines.shift().split(',');
  return lines.map((line) => {
    // 只处理不带引号的简单行与带引号的 note 列
    const cells = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else quoted = !quoted;
      } else if (ch === ',' && !quoted) {
        cells.push(current);
        current = '';
      } else current += ch;
    }
    cells.push(current);
    const row = {};
    header.forEach((key, index) => {
      row[key.trim()] = (cells[index] ?? '').trim();
    });
    return row;
  });
}

function pagePath(pageId) {
  if (pageId.startsWith('P')) return `data/pages/fault/${pageId}.html`;
  if (pageId.startsWith('C')) return `data/pages/clean/${pageId}.html`;
  return `data/pages/real/${pageId}.html`;
}

function scoreLayer(labels, reports) {
  let labeledViolations = 0;
  let matchedViolations = 0;
  let reported = 0;
  let falsePositives = 0;

  for (const label of labels) {
    if (label.expected_zone === 'violation') labeledViolations += 1;
  }

  for (const report of reports) {
    const own = labels.filter((label) => label.page === report.page);
    const pool = own.map((label) => ({ ...label, used: false }));
    const hits = [
      ...report.result.zones.violation.map((hit) => ({ ...hit, zone: 'violation' })),
      ...report.result.zones.hint.map((hit) => ({ ...hit, zone: 'hint' })),
      ...report.result.zones.manual.map((hit) => ({ ...hit, zone: 'manual' })),
    ].filter((hit) => hit.zone !== 'manual');

    reported += hits.length;
    for (const hit of hits) {
      const index = pool.findIndex((label) => !label.used && label.rule_id === hit.ruleId && label.expected_zone === hit.zone);
      if (index < 0) {
        falsePositives += 1;
        continue;
      }
      pool[index].used = true;
      if (hit.zone === 'violation') matchedViolations += 1;
    }
  }

  return {
    labeledViolations,
    matchedViolations,
    recall: labeledViolations ? matchedViolations / labeledViolations : null,
    reported,
    falsePositives,
    falsePositiveRate: reported ? falsePositives / reported : null,
  };
}

const labels = readLabels();
const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });

const reports = [];
const perfRows = [];
const auditFailures = [];
try {
  // 预启动浏览器，计时口径与 verify-p4 一致：auditMs 不含浏览器冷启动。
  await port.warmup();
  const pages = [...new Set(labels.map((label) => label.page))].sort();
  for (const page of pages) {
    const result = await auditTarget({ target: pagePath(page), port, clock, guard, config, withBoxes: false, phase: 'P4' });
    if (!result.ok) {
      process.stderr.write(`${page} 审计失败：${result.error.code} ${result.error.detail || ''}\n`);
      auditFailures.push(page);
      continue;
    }
    reports.push({ page, result });
    perfRows.push({
      page,
      auditMs: result.meta.auditMs,
      elementCount: result.page.elementCount,
      byteSize: result.page.byteSize,
    });
  }
  if (auditFailures.length > 0) {
    process.stderr.write(`共 ${auditFailures.length} 页审计失败（${auditFailures.join(' ')}），本轮指标作废，不覆盖 evidence/ 里的旧证据。\n`);
    process.exitCode = 1;
    throw new Error('AUDIT_FAILURES');
  }

  const faultLabels = labels.filter((label) => label.page.startsWith('P'));
  const realLabels = labels.filter((label) => label.page.startsWith('R'));
  const cleanLabels = labels.filter((label) => label.page.startsWith('C'));

  const selfLayer = scoreLayer(faultLabels, reports.filter((r) => r.page.startsWith('P')));
  const realLayer = scoreLayer(realLabels, reports.filter((r) => r.page.startsWith('R')));

  const cleanReports = reports.filter((r) => r.page.startsWith('C'));
  const cleanReported = cleanReports.reduce(
    (sum, item) => sum + item.result.counts.violation + item.result.counts.hint,
    0,
  );

  let manual = 0;
  let total = 0;
  for (const item of reports.filter((r) => r.page.startsWith('R'))) {
    manual += item.result.counts.manual;
    total += item.result.counts.total;
  }

  const patchCases = [
    ['p01', 'P04', true],
    ['p02', 'P01', true],
    ['p03', 'P03', true],
    ['p04', 'P03', false],
    ['p05', 'P04', false],
    ['p06', 'P04', false],
    ['p07', 'P03', false],
  ];
  let patchCorrect = 0;
  const patchDetail = [];
  const adjudicationTimes = [];
  for (const [id, page, expectAccepted] of patchCases) {
    const startedAt = Date.now();
    const result = await adjudicatePatch({
      target: pagePath(page),
      patch: loadPatch(join(ROOT, 'data', 'patches', `${id}.json`)),
      port,
      clock,
      guard,
      config,
    });
    adjudicationTimes.push({ id, ms: Date.now() - startedAt });
    const ok = result.ok && result.accepted === expectAccepted;
    if (ok) patchCorrect += 1;
    patchDetail.push({ id, page, expectAccepted, accepted: result.accepted, ok, codes: (result.reasons ?? []).map((r) => r.code) });
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    pages: reports.length,
    labels: labels.length,
    layers: {
      self: selfLayer,
      real: realLayer,
      clean: { reported: cleanReported, pages: cleanReports.length },
    },
    manualRate: total ? manual / total : null,
    manual,
    total,
    adjudication: { correct: patchCorrect, total: patchCases.length, rate: patchCorrect / patchCases.length, detail: patchDetail },
    thresholds: {
      selfRecall: 0.98,
      selfFalsePositive: 0.02,
      realRecall: 0.9,
      realFalsePositive: 0.08,
      manualRate: 0.3,
      adjudicationRate: 1,
    },
    verdict: {},
    caveats: [
      '匹配按「页 × 准则号 × 区」条数配对，不逐条对定位符。',
      '自证层标签由造页清单给出，泛化层标签由埋点设计给出，均非盲标。',
      '泛化层用 3 个仿真实页替代真实页快照，属弱证据；真实页需联网另存后重新标注。',
      '标注为非穷尽子集，召回分母不是全页违规全集。',
    ],
  };

  summary.verdict = {
    selfRecall: selfLayer.recall >= 0.98,
    selfFalsePositive: selfLayer.falsePositiveRate <= 0.02,
    realRecall: realLayer.recall >= 0.9,
    realFalsePositive: realLayer.falsePositiveRate <= 0.08 && realLayer.falsePositives <= 2,
    cleanZero: cleanReported === 0,
    manualRate: summary.manualRate <= 0.3,
    adjudication: patchCorrect === patchCases.length,
  };

  mkdirSync(join(ROOT, 'evidence'), { recursive: true });
  writeFileSync(join(ROOT, 'evidence', 'metrics.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  writePerfEvidence(ROOT, {
    source: 'tools/metrics.mjs',
    browserName: port.browserName,
    pages: perfRows,
    adjudications: adjudicationTimes,
    config,
  });

  if (AS_JSON) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    const pct = (value) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`);
    const lines = [];
    lines.push(`页数 ${summary.pages} · 标注 ${summary.labels} 行`);
    lines.push(`自证层：召回 ${selfLayer.matchedViolations}/${selfLayer.labeledViolations} = ${pct(selfLayer.recall)}，误报 ${selfLayer.falsePositives}/${selfLayer.reported} = ${pct(selfLayer.falsePositiveRate)}`);
    lines.push(`泛化层：召回 ${realLayer.matchedViolations}/${realLayer.labeledViolations} = ${pct(realLayer.recall)}，误报 ${realLayer.falsePositives}/${realLayer.reported} = ${pct(realLayer.falsePositiveRate)}`);
    lines.push(`合规页：${cleanReports.length} 页共报 ${cleanReported} 条（要求 0）`);
    lines.push(`待人工率（真实页）：${manual}/${total} = ${pct(summary.manualRate)}`);
    lines.push(`裁决正确率：${patchCorrect}/${patchCases.length} = ${pct(summary.adjudication.rate)}`);
    lines.push(`判据：${Object.entries(summary.verdict).map(([k, v]) => `${k}=${v ? 'PASS' : 'FAIL'}`).join('  ')}`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
} catch (error) {
  if (error?.message !== 'AUDIT_FAILURES') throw error;
} finally {
  await port.close();
}
