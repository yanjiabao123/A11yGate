/**
 * 回归对比（R-A11Y-16）：本次结果与上一份结果比，分修复 / 新增 / 残留三类。
 *
 * 口径：只比违规集合（准则号 + 定位符）。提示与待人工逐条判定不稳，不进回归分母。
 * 三类之和 = 基线条数 + 本次条数 的并集拆分：
 *   修复 = 基线有、本次没有
 *   残留 = 两边都有
 *   新增 = 基线没有、本次有
 * 并据此自校验：修复 + 残留 = 基线条数，新增 + 残留 = 本次条数。
 */

import { violationSet } from '../audit.mjs';

/**
 * @param {object} baseline 上一次的结果模型（被 --baseline 读进来的 JSON）
 * @param {object} current  本次的结果模型
 */
export function compareReports(baseline, current) {
  const before = violationSet(baseline);
  const after = violationSet(current);

  const fixed = [];
  const remain = [];
  const added = [];

  for (const [key, value] of before) {
    if (after.has(key)) remain.push(value);
    else fixed.push(value);
  }
  for (const [key, value] of after) {
    if (!before.has(key)) added.push(value);
  }

  const counts = {
    baseline: before.size,
    current: after.size,
    fixed: fixed.length,
    added: added.length,
    remain: remain.length,
  };

  const arithmetic =
    counts.fixed + counts.remain === counts.baseline && counts.added + counts.remain === counts.current;

  return { counts, fixed, added, remain, arithmetic };
}

/** 人读一行：修复 3 / 新增 0 / 残留 11。 */
export function formatRegression(regression) {
  if (!regression) return '';
  const { counts } = regression;
  return `修复 ${counts.fixed} / 新增 ${counts.added} / 残留 ${counts.remain}（基线 ${counts.baseline} 条，本次 ${counts.current} 条，算术校验 ${regression.arithmetic ? '通过' : '不通过'}）`;
}
