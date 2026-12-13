#!/usr/bin/env node
// 独立验收脚本 · P3（补丁裁决 + 导出 + 回归对比）。由产品侧维护，执行方不许改。
// 用法：node tools/verify-p3.mjs
// 只读：不写 src/、不写 data/、不写 spec/，临时文件落在 os.tmpdir()

import { readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });

function run(args) {
  try {
    const out = execFileSync(process.execPath, args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function jsonOf(out) {
  const start = out.indexOf('{');
  if (start < 0) return null;
  try {
    return JSON.parse(out.slice(start));
  } catch {
    return null;
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const workDir = mkdtempSync(join(tmpdir(), 'a11y-p3-'));

// 1. 七版补丁的裁决结论
const CASES = [
  { id: 'p01', page: 'P04', expect: 'accept' },
  { id: 'p02', page: 'P01', expect: 'accept' },
  { id: 'p03', page: 'P03', expect: 'accept' },
  { id: 'p04', page: 'P03', expect: 'NEW_VIOLATION' },
  { id: 'p05', page: 'P04', expect: 'TARGET_REMAINS' },
  { id: 'p06', page: 'P04', expect: 'SET_CHANGED' },
  { id: 'p07', page: 'P03', expect: 'STRUCTURE_CHANGED' },
];

const adjudications = [];
for (const item of CASES) {
  const pagePath = join('data', 'pages', 'fault', `${item.page}.html`);
  const patchPath = join('data', 'patches', `${item.id}.json`);
  if (!existsSync(join(ROOT, patchPath))) {
    fail(`${item.id} 补丁文件`, '缺文件');
    continue;
  }
  const before = sha256(join(ROOT, pagePath));
  const r = run(['src/cli.mjs', pagePath, '--patch', patchPath, '--json']);
  const result = jsonOf(r.out);
  if (!result) {
    fail(`${item.id} 可裁决`, r.out.slice(0, 160));
    continue;
  }
  adjudications.push({ ...item, result });
  const codes = (result.reasons ?? []).map((x) => x.code);

  if (item.expect === 'accept') {
    if (result.accepted === true) pass(`${item.id} 接受`, `副本违规 ${result.patched.counts.violation} < 基线 ${result.baseline.counts.violation}`);
    else fail(`${item.id} 接受`, `应接受，实际拒绝：${codes.join(',')}`);
  } else if (codes.includes(item.expect)) {
    pass(`${item.id} 拒绝·${item.expect}`, (result.reasons ?? []).map((x) => `${x.ruleId ?? '-'}`).join(' '));
  } else {
    fail(`${item.id} 拒绝·${item.expect}`, `拒绝码是 ${codes.join(',') || '无'}`);
  }

  if (result.meta.totalMs <= 1600) pass(`${item.id} 一次裁决 ≤1.6s`, `${result.meta.totalMs} ms（基线 ${result.meta.baselineMs} + 副本 ${result.meta.patchedMs}）`);
  else fail(`${item.id} 一次裁决 ≤1.6s`, `${result.meta.totalMs} ms`);

  const after = sha256(join(ROOT, pagePath));
  if (before === after && result.meta.fileUnchanged === true) pass(`${item.id} 原文件未被改写`, 'sha256 前后相等');
  else fail(`${item.id} 原文件未被改写`, '原文件被改动了');
}

// 2. 拒绝原因必须带准则号与定位符（结构性拒绝除外）
const rejectCase = adjudications.find((x) => x.id === 'p04');
if (rejectCase) {
  const reason = (rejectCase.result.reasons ?? []).find((x) => x.code === 'NEW_VIOLATION');
  if (reason && reason.ruleId === '3.3.2' && reason.locator) pass('拒绝原因指向 3.3.2', `${reason.ruleId} ${reason.locator}`);
  else fail('拒绝原因指向 3.3.2', JSON.stringify(reason ?? {}));
} else {
  fail('拒绝原因指向 3.3.2', 'p04 没跑出结果');
}

// 3. 导出：JSON 与 Markdown 同源，字段完整率 100%
const outDir = join(workDir, 'exports');
const exportRun = run(['src/cli.mjs', 'data/pages/fault/P04.html', '--out', outDir, '--json']);
const exportResult = jsonOf(exportRun.out);
const jsonPath = join(outDir, 'P04.report.json');
const mdPath = join(outDir, 'P04.report.md');
if (existsSync(jsonPath) && existsSync(mdPath)) {
  pass('导出 JSON + Markdown', '两份文件都在');
  const exported = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const all = ['violation', 'hint', 'manual'].flatMap((zone) => exported.zones[zone]);
  const complete = all.every((hit) => hit.ruleId && hit.locator && hit.measured !== undefined && hit.expected !== undefined);
  complete ? pass('导出字段完整率 100%', `${all.length} 条四字段齐`) : fail('导出字段完整率 100%', '有缺字段的条目');

  const md = readFileSync(mdPath, 'utf8');
  const sections = ['## 一、概览', '## 二、非功能核对', '## 三、三区清单'].filter((s) => md.includes(s));
  sections.length === 3 ? pass('Markdown 四段结构', sections.join(' / ')) : fail('Markdown 四段结构', `缺 ${3 - sections.length} 段`);

  const mdNumbers = /违规 \| (\d+) \|/.exec(md);
  const countsMatch = mdNumbers && Number(mdNumbers[1]) === exportResult.counts.violation;
  countsMatch ? pass('报告数字与 JSON 一致', `违规 ${exportResult.counts.violation}`) : fail('报告数字与 JSON 一致', `MD ${mdNumbers?.[1]} vs JSON ${exportResult.counts.violation}`);
  writeFileSync(join(workDir, 'baseline.json'), JSON.stringify(exportResult, null, 2), 'utf8');
} else {
  fail('导出 JSON + Markdown', '文件没写出来');
}

// 4. 回归对比：把两条灰字改达标后重跑，报告应写"修复 2 / 新增 0 / 残留 3"
const originalHtml = readFileSync(join(ROOT, 'data', 'pages', 'fault', 'P04.html'), 'utf8');
const fixedHtml = originalHtml
  .replace('.muted-1 { color: #777777; }', '.muted-1 { color: #767676; }')
  .replace('.muted-2 { color: #808080; }', '.muted-2 { color: #767676; }');
const fixedPath = join(workDir, 'P04-fixed.html');
writeFileSync(fixedPath, fixedHtml, 'utf8');

const baselinePath = join(workDir, 'baseline.json');
if (existsSync(baselinePath)) {
  const rerun = run(['src/cli.mjs', fixedPath, '--baseline', baselinePath, '--json']);
  const result = jsonOf(rerun.out);
  const reg = result?.regression;
  if (reg) {
    const ok =
      reg.counts.fixed === 2 && reg.counts.added === 0 && reg.counts.remain === 3 && reg.arithmetic === true;
    ok
      ? pass('回归 修复2/新增0/残留3', `算术校验 ${reg.arithmetic}`)
      : fail('回归 修复2/新增0/残留3', JSON.stringify(reg.counts));
  } else {
    fail('回归 修复2/新增0/残留3', `没有 regression 字段：${rerun.out.slice(0, 160)}`);
  }
} else {
  fail('回归 修复2/新增0/残留3', '没有基线文件');
}

// 5. 被拒补丁不写文件
const rejected = adjudications.filter((x) => x.result.accepted === false);
const strayFiles = rejected.filter((x) => existsSync(join(ROOT, 'data', 'patches', `${x.id}.applied.json`)));
strayFiles.length === 0 ? pass('被拒补丁不落文件', `${rejected.length} 版被拒，均未写文件`) : fail('被拒补丁不落文件', strayFiles.map((x) => x.id).join(' '));

rmSync(workDir, { recursive: true, force: true });

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
console.log(`\n${results.length - bad.length} 通过 / ${bad.length} 未通过`);
console.log(bad.length === 0 ? 'PASS' : 'FAIL');
process.exit(bad.length === 0 ? 0 : 1);
