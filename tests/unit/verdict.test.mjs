/**
 * 判定层的形状与算术（R-A11Y-14 / 16 / 17 / 18）。
 *
 * 三件事在这里钉死：
 *   1. 补丁只认"改属性值与样式声明"，结构性操作与未知属性一律拒（STRUCTURE_CHANGED）；
 *   2. 人工裁定只挪位与打标，三区计数要重算且自洽；裁定文件坏了整体回退；
 *   3. 回归对比的修复 / 新增 / 残留必须同时满足两条算术恒等式
 *      （修复 + 残留 = 基线，新增 + 残留 = 本次）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { validatePatch } from '../../src/verdict/patch.mjs';
import { applyDecisions } from '../../src/verdict/decisions.mjs';
import { compareReports } from '../../src/report/regress.mjs';
import { renderMarkdown } from '../../src/report/markdown.mjs';

const config = {
  rules: {
    '1.4.3': { severity: 'high' },
    '3.3.2': { severity: 'high' },
  },
};

function hit(ruleId, locator, zone, severity = 'high', extra = {}) {
  return {
    ruleId,
    locator,
    zone,
    severity: zone === 'violation' ? severity : null,
    measured: '4.48',
    expected: '4.5',
    evidence: {},
    suggestions: [],
    ...extra,
  };
}

function result(zones) {
  const counts = {
    violation: zones.violation.length,
    hint: zones.hint.length,
    manual: zones.manual.length,
    total: zones.violation.length + zones.hint.length + zones.manual.length,
    bySeverity: { high: 0, mid: 0, low: 0 },
  };
  return {
    schema: 'a11ygate.result/1',
    page: { target: 'data/pages/fault/P04.html', title: '样例', lang: 'zh-CN', byteSize: 100, elementCount: 10 },
    meta: { registry: { activeCount: 10, plannedCount: 10 }, requests: { total: 1, allowed: 1, external: 0 }, locatorDuplicates: [] },
    counts,
    zones,
    missingFields: [],
  };
}

test('补丁：改样式与改属性都算合法操作', () => {
  const ok = validatePatch({
    page: 'P04',
    ops: [
      { path: 'body>p:nth-child(1)', property: 'color', from: '#777777', to: '#767676' },
      { path: 'body>img:nth-child(2)', property: 'alt', from: null, to: '封面' },
    ],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.ops.length, 2);
  assert.equal(ok.ops[0].kind, 'style');
  assert.equal(ok.ops[1].kind, 'attr');
});

test('补丁：结构性操作直接拒，理由记 STRUCTURE_CHANGED 的来源', () => {
  const bad = validatePatch({
    page: 'P03',
    ops: [{ type: 'restructure', path: 'body>form:nth-child(2)', action: 'wrap' }],
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.structural.length, 1);
});

test('补丁：不在白名单里的属性也按结构性拒，不当成样式硬套', () => {
  const bad = validatePatch({ ops: [{ path: 'body>p', property: 'innerHTML', to: '<b>x</b>' }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.structural[0].reason, 'PROPERTY_NOT_ALLOWED');
});

test('补丁：缺 path / locator 记错误，不下发浏览器', () => {
  const bad = validatePatch({ ops: [{ property: 'color', to: '#000000' }] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 1);
});

test('裁定：改判违规进违规区，判通过从三区移除，计数重算', () => {
  const base = result({
    violation: [hit('1.4.3', 'a｜正文', 'violation')],
    hint: [],
    manual: [hit('1.4.3', 'b｜横幅一', 'manual'), hit('1.4.3', 'c｜横幅二', 'manual')],
  });
  applyDecisions(
    base,
    {
      decisions: [
        { locator: 'b｜横幅一', verdict: 'violation', severity: 'high', note: '人工看图判违规' },
        { locator: 'c｜横幅二', verdict: 'pass', note: '深底白字够' },
      ],
    },
    config,
  );
  assert.equal(base.counts.violation, 2);
  assert.equal(base.counts.manual, 0);
  assert.equal(base.counts.total, 2);
  assert.equal(base.zones.violation[1].adjudicated, true);
  assert.equal(base.meta.decisions.asViolation, 1);
  assert.equal(base.meta.decisions.asPass, 1);
});

test('裁定：定位符对不上记过期，条目留在待人工不动数', () => {
  const base = result({ violation: [], hint: [], manual: [hit('1.4.3', 'b｜横幅', 'manual')] });
  applyDecisions(base, { decisions: [{ locator: 'zzz｜不存在', verdict: 'pass' }] }, config);
  assert.equal(base.counts.manual, 1);
  assert.equal(base.meta.decisions.stale, 1);
});

test('裁定：文件坏了整体回退，一个数都不改', () => {
  const base = result({ violation: [], hint: [], manual: [hit('1.4.3', 'b｜横幅', 'manual')] });
  applyDecisions(base, { error: 'Unexpected token' }, config);
  assert.equal(base.counts.manual, 1);
  assert.equal(base.meta.decisions.invalid, true);
});

test('回归：修复 + 残留 = 基线，新增 + 残留 = 本次', () => {
  const before = result({
    violation: [hit('1.4.3', 'a', 'violation'), hit('1.4.3', 'b', 'violation'), hit('1.1.1', 'c', 'violation')],
    hint: [],
    manual: [],
  });
  const after = result({
    violation: [hit('1.4.3', 'a', 'violation'), hit('4.1.2', 'd', 'violation')],
    hint: [],
    manual: [],
  });
  const regression = compareReports(before, after);
  assert.equal(regression.counts.baseline, 3);
  assert.equal(regression.counts.current, 2);
  assert.equal(regression.counts.fixed, 2);
  assert.equal(regression.counts.added, 1);
  assert.equal(regression.counts.remain, 1);
  assert.equal(regression.arithmetic, true);
});

test('导出：Markdown 四段齐全，数字与结果模型一致', () => {
  const report = result({
    violation: [hit('1.4.3', 'a｜灰字', 'violation', 'high', { suggestions: [{ property: 'color', from: '#777777', to: '#767676', ratio: '4.54' }] })],
    hint: [hit('1.2.1', 'b｜提示', 'hint', null, { note: '示例提示' })],
    manual: [hit('1.4.3', 'c｜横幅', 'manual', null, { manualReason: 'BG_GRADIENT', note: '渐变' })],
  });
  const md = renderMarkdown(report, {
    regression: compareReports(report, report),
  });
  assert.ok(md.includes('## 一、概览'));
  assert.ok(md.includes('## 二、非功能核对'));
  assert.ok(md.includes('## 三、三区清单'));
  assert.ok(md.includes('## 四、回归对比'));
  assert.ok(md.includes('| 违规 | 1 |'));
  assert.ok(md.includes('#767676'));
});
