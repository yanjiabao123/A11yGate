#!/usr/bin/env node
/**
 * 盲标收卷与算分。
 *
 * 输入：两位标注人的 CSV（A / B），可选一份已填好的仲裁表。
 * 输出：
 *   1. 分歧清单 arbitration.csv —— 只有 zone 对不上的 (页 × 准则) 才进，能自动一致的绝不麻烦人；
 *   2. score.json —— 盲标口径下的召回与误报（分「仿真实页」「真实页」两层）；
 *   3. 终端一张表，直接能贴进报告。
 *
 * 用法：
 *   node tools/label-score.mjs --a data/labels/blind/A.csv --b data/labels/blind/B.csv --out data/labels/blind
 *   node tools/label-score.mjs --a ... --b ... --out ... --arbitration data/labels/blind/arbitration.csv
 *
 * 口径（与 tools/metrics.mjs 一致，写在这里免得两处漂移）：
 *   召回 = 两人一致（或仲裁后）标为 violation 的条数里，工具报出的比例；
 *   误报 = 工具报出、但标注里没有对应 (页 × 准则 × 区) 行的条数 / 该层总报数（含提示，不含待人工）。
 *   匹配按「页 × 准则号 × 区」的条数配对 —— 标注人写的是元素描述，不是工具定位符，逐条对齐做不到，这一点必须随数字一起报。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditTarget } from '../src/audit.mjs';
import { loadRulesConfig } from '../src/rules/index.mjs';
import { createSystemClock } from '../src/ports/clock.mjs';
import { createNetworkGuard } from '../src/ports/network-guard.mjs';
import { createPlaywrightPort } from '../src/ports/browser-port.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const A_PATH = arg('a');
const B_PATH = arg('b');
const OUT_DIR = resolve(arg('out', join(ROOT, 'data', 'labels', 'blind')));
const ARB_PATH = arg('arbitration');
const DEBUG = process.argv.includes('--debug');

if (!A_PATH || !B_PATH) {
  process.stderr.write('用法：node tools/label-score.mjs --a <A.csv> --b <B.csv> [--out <目录>] [--arbitration <已填仲裁表.csv>]\n');
  process.exit(2);
}

/** 最小 CSV 解析：支持引号包裹与双写引号。 */
function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (!lines.length) return [];
  const header = lines.shift().split(',').map((cell) => cell.trim());
  return lines.map((line) => {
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
      row[key] = (cells[index] ?? '').trim();
    });
    return row;
  });
}

/** 标注人写中文也认：两张卷子的口径统一在这里落地，避免"因为写了中文被判无效"。 */
const ZONE_ALIAS = {
  violation: 'violation',
  违规: 'violation',
  hint: 'hint',
  提示: 'hint',
  manual: 'manual',
  待人工: 'manual',
  pass: 'pass',
  通过: 'pass',
  合规: 'pass',
};
const SEVERITY_ALIAS = { high: 'high', 高: 'high', 高危: 'high', mid: 'mid', 中: 'mid', 中危: 'mid', low: 'low', 低: 'low', 低危: 'low' };

function normalize(rows, who) {
  const out = [];
  for (const row of rows) {
    const page = String(row.page ?? '').trim().toUpperCase();
    const rawRule = String(row.rule_id ?? '').trim();
    const zoneRaw = String(row.expected_zone ?? '').trim().toLowerCase();
    if (!page) continue;
    if (!rawRule) continue;
    if (rawRule === '') continue;
    const rule = rawRule === '-' ? '-' : rawRule;
    const zone = ZONE_ALIAS[zoneRaw] ?? ZONE_ALIAS[zoneRaw.trim()] ?? 'invalid';
    if (zone === 'invalid') {
      out.push({ ...row, page, rule, zone: 'invalid', who, problem: `expected_zone=${row.expected_zone}` });
      continue;
    }
    const severityRaw = String(row.expected_severity ?? '').trim().toLowerCase();
    if (zone === 'violation' && !SEVERITY_ALIAS[severityRaw]) {
      out.push({ ...row, page, rule, zone, who, problem: 'violation 未填档次（high/mid/low 或 高/中/低）' });
      continue;
    }
    out.push({ ...row, page, rule, zone, severity: SEVERITY_ALIAS[severityRaw] ?? null, who });
  }
  return out;
}

function zoneTally(rows) {
  const tally = new Map();
  for (const row of rows) {
    const key = `${row.page}|${row.rule}`;
    const bucket = tally.get(key) ?? {};
    bucket[row.zone] = (bucket[row.zone] ?? 0) + 1;
    tally.set(key, bucket);
  }
  return tally;
}

function describe(tally) {
  return Object.entries(tally)
    .sort()
    .map(([zone, count]) => `${zone}×${count}`)
    .join(' ');
}

if (!existsSync(A_PATH) || !existsSync(B_PATH)) {
  process.stderr.write(`找不到标注文件：${A_PATH} / ${B_PATH}\n`);
  process.exit(2);
}

const rowsA = normalize(parseCsv(readFileSync(A_PATH, 'utf8')), 'A');
const rowsB = normalize(parseCsv(readFileSync(B_PATH, 'utf8')), 'B');

const problems = [...rowsA, ...rowsB].filter((row) => row.problem);
if (problems.length) {
  process.stderr.write(`有 ${problems.length} 行填表不合规（会被跳过）：\n`);
  for (const row of problems.slice(0, 8)) process.stderr.write(`  ${row.page} ${row.rule} ${row.problem}\n`);
}

const tallyA = zoneTally(rowsA.filter((row) => !row.problem));
const tallyB = zoneTally(rowsB.filter((row) => !row.problem));
const keys = [...new Set([...tallyA.keys(), ...tallyB.keys()])].sort();

const agreed = [];
const disputed = [];
for (const key of keys) {
  const a = tallyA.get(key) ?? {};
  const b = tallyB.get(key) ?? {};
  const same = JSON.stringify(sortObject(a)) === JSON.stringify(sortObject(b));
  const [page, rule] = key.split('|');
  if (same) agreed.push({ key, page, rule, tally: a });
  else disputed.push({ key, page, rule, a, b });
}

function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort());
}

mkdirSync(OUT_DIR, { recursive: true });

// 先读旧仲裁表：里面可能已经有产品的裁定，写新表时要把这些裁定带过去，不能冲掉。
const existingDecisions = new Map();
if (ARB_PATH && existsSync(ARB_PATH)) {
  for (const row of parseCsv(readFileSync(ARB_PATH, 'utf8'))) {
    const zone = ZONE_ALIAS[String(row.decision_zone ?? '').trim().toLowerCase()];
    if (!zone) continue;
    const page = String(row.page ?? '').trim().toUpperCase();
    const rule = String(row.rule_id ?? '').trim();
    if (!page || !rule) continue;
    existingDecisions.set(`${page}|${rule}`, { zone, count: Number(row.decision_count ?? '1') || 1 });
  }
}

const arbRows = [
  ['page', 'rule_id', 'A_zones', 'B_zones', 'A_note', 'B_note', 'decision_zone', 'decision_count', 'arbiter'],
];
for (const item of disputed) {
  const aNotes = rowsA.filter((row) => `${row.page}|${row.rule}` === item.key).map((row) => row.note || row.element_desc).join(' ｜ ');
  const bNotes = rowsB.filter((row) => `${row.page}|${row.rule}` === item.key).map((row) => row.note || row.element_desc).join(' ｜ ');
  const carried = existingDecisions.get(item.key);
  arbRows.push([
    item.page,
    item.rule,
    describe(item.a),
    describe(item.b),
    aNotes,
    bNotes,
    carried ? carried.zone : '',
    carried ? carried.count : '',
    carried ? carried.arbiter || '已裁' : '',
  ]);
}
const arbText = arbRows.map((row) => row.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replace(/"/g, '""')}"` : cell)).join(',')).join('\n');
const arbPath = join(OUT_DIR, 'arbitration.csv');
writeFileSync(arbPath, `${arbText}\n`, 'utf8');

// 仲裁结果并入一致集
const consensus = [...agreed];
let arbitrated = 0;
for (const item of disputed) {
  const decision = existingDecisions.get(item.key);
  if (!decision) continue;
  const tally = {};
  tally[decision.zone] = decision.count;
  consensus.push({ key: item.key, page: item.page, rule: item.rule, tally });
  arbitrated += 1;
}

// 算分：逐页审计后按 (页 × 准则 × 区) 条数配对
const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });

function pagePath(page) {
  if (page.startsWith('R')) return `data/pages/real/${page}.html`;
  if (page.startsWith('W')) return `data/pages/web/${page}.html`;
  if (page.startsWith('P')) return `data/pages/fault/${page}.html`;
  return `data/pages/clean/${page}.html`;
}

const byPage = new Map();
for (const item of consensus) {
  const list = byPage.get(item.page) ?? [];
  for (const [zone, count] of Object.entries(item.tally)) {
    list.push({ rule: item.rule, zone, count });
  }
  byPage.set(item.page, list);
}

const scored = [];
try {
  for (const [page, labels] of [...byPage.entries()].sort()) {
    const result = await auditTarget({ target: pagePath(page), port, clock, guard, config, withBoxes: false });
    if (!result.ok) {
      scored.push({ page, ok: false, error: result.error });
      continue;
    }
    // 标注人数的是"页面上有几处"，去重后的条目用 hitCount 记处数 —— 这里按 hitCount 展开，
    // 否则"三处同色灰字被并成一条"会和标注人写 3 条顶牛，误报全是假的。
    const expand = (hits, zone) =>
      hits.flatMap((hit) => {
        const count = Math.max(1, Number(hit.evidence?.hitCount ?? hit.hitCount ?? 1) || 1);
        return Array.from({ length: count }, () => ({
          rule: hit.ruleId,
          zone,
          measured: hit.measured,
          locator: hit.locator,
        }));
      });
    const reported = [
      ...expand(result.zones.violation, 'violation'),
      ...expand(result.zones.hint, 'hint'),
      ...expand(result.zones.manual, 'manual'),
    ];
    const pool = labels.map((label) => ({ ...label, used: 0 }));
    let matched = 0;
    let falsePositive = 0;
    const unmatchedDetail = [];
    let reportedCountable = 0;
    for (const hit of reported) {
      if (hit.zone === 'manual') continue;
      reportedCountable += 1;
      const slot = pool.find((label) => label.rule === hit.rule && label.zone === hit.zone && label.used < label.count);
      if (slot) {
        slot.used += 1;
        if (hit.zone === 'violation') matched += 1;
      } else {
        falsePositive += 1;
        unmatchedDetail.push({ rule: hit.rule, zone: hit.zone, measured: hit.measured ?? null, locator: hit.locator ?? null });
      }
    }
    const labeledViolations = labels.filter((label) => label.zone === 'violation').reduce((sum, label) => sum + label.count, 0);
    scored.push({
      page,
      ok: true,
      labeledViolations,
      matched,
      reportedCountable,
      falsePositive,
      unmatchedDetail,
      recall: labeledViolations ? matched / labeledViolations : null,
      falsePositiveRate: reportedCountable ? falsePositive / reportedCountable : null,
    });
  }
} finally {
  await port.close();
}

function layer(prefix) {
  const rows = scored.filter((row) => row.ok && row.page.startsWith(prefix));
  const labeled = rows.reduce((sum, row) => sum + row.labeledViolations, 0);
  const matched = rows.reduce((sum, row) => sum + row.matched, 0);
  const reported = rows.reduce((sum, row) => sum + row.reportedCountable, 0);
  const fp = rows.reduce((sum, row) => sum + row.falsePositive, 0);
  return {
    pages: rows.length,
    labeledViolations: labeled,
    matched,
    recall: labeled ? matched / labeled : null,
    reported,
    falsePositive: fp,
    falsePositiveRate: reported ? fp / reported : null,
  };
}

const summary = {
  generatedAt: new Date().toISOString(),
  inputs: { a: A_PATH, b: B_PATH, arbitration: ARB_PATH ?? null },
  labeling: {
    rowsA: rowsA.length,
    rowsB: rowsB.length,
    keys: keys.length,
    agreed: agreed.length,
    disputed: disputed.length,
    arbitrated,
    invalidRows: problems.length,
  },
  layers: { real: layer('R'), web: layer('W'), all: layer('') },
  verdict: {},
  caveats: [
    '匹配按「页 × 准则号 × 区」条数配对，不逐条对定位符（标注人写的是元素描述）。',
    '只有 zone 对不上的 (页 × 准则) 才需要仲裁；仲裁表里 decision_count 必须与实际条数一致。',
    '真实页若含 oklch()/color-mix() 等现代颜色语法，1.4.3 会落待人工，不计入召回分母。',
  ],
};

const thresholds = { recall: 0.9, falsePositiveRate: 0.08, maxFalsePositives: 2 };
summary.verdict = {
  recall: summary.layers.real.recall === null ? null : summary.layers.real.recall >= thresholds.recall,
  falsePositive:
    summary.layers.real.falsePositiveRate === null
      ? null
      : summary.layers.real.falsePositiveRate <= thresholds.falsePositiveRate &&
        summary.layers.real.falsePositive <= thresholds.maxFalsePositives,
  arbitrationDone: arbitrated >= disputed.length,
};

writeFileSync(join(OUT_DIR, 'score.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

const pct = (value) => (value === null || value === undefined ? 'n/a' : `${(value * 100).toFixed(1)}%`);
const lines = [];
lines.push(`标注行：A ${summary.labeling.rowsA} / B ${summary.labeling.rowsB}；按 (页 × 准则) 归并 ${summary.labeling.keys} 组`);
lines.push(`一致 ${summary.labeling.agreed} 组；分歧 ${summary.labeling.disputed} 组（已写入 arbitration.csv）；已仲裁 ${summary.labeling.arbitrated} 组`);
if (summary.labeling.disputed > summary.labeling.arbitrated) {
  lines.push('还有分歧没裁：先把 arbitration.csv 的 decision_zone / decision_count 填完，再带 --arbitration 跑一次。');
}
for (const [name, row] of Object.entries(summary.layers)) {
  if (!row.pages) continue;
  lines.push(
    `${name === 'real' ? '仿真实页' : name === 'web' ? '真实页  ' : '合计    '}：召回 ${row.matched}/${row.labeledViolations} = ${pct(row.recall)}，误报 ${row.falsePositive}/${row.reported} = ${pct(row.falsePositiveRate)}`,
  );
}
if (DEBUG) {
  for (const row of scored.filter((item) => item.ok && (item.unmatchedDetail ?? []).length)) {
    lines.push(`${row.page} 工具多报 ${row.unmatchedDetail.length} 条：`);
    for (const item of row.unmatchedDetail) {
      lines.push(`  ${item.rule} ${item.zone}${item.measured ? ' 实测 ' + item.measured : ''}  ${String(item.locator ?? '').slice(0, 70)}`);
    }
  }
}
lines.push(`判据（泛化层）：召回 ≥90% → ${summary.verdict.recall === null ? '无数据' : summary.verdict.recall ? 'PASS' : 'FAIL'}；误报 ≤8% 且 ≤2 条 → ${summary.verdict.falsePositive === null ? '无数据' : summary.verdict.falsePositive ? 'PASS' : 'FAIL'}`);
process.stdout.write(`${lines.join('\n')}\n`);
