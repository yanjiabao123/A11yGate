/**
 * 人工裁定（R-18 最小版，按《变更申请 01》的 C-01 口径）。
 *
 * 只读 decisions.json，把待人工条目改判成违规或通过，不回写任何页面：
 *   verdict = "violation" → 从待人工挪进违规区，标 adjudicated，档次取 decision.severity，
 *                            没写就取该准则在 rules.json 里的默认档；
 *   verdict = "pass"      → 从三区里拿掉，标 adjudicated（算"人工判定通过"）；
 *   定位符不命中          → 标 STALE，条目留在待人工，不改数；
 *   decisions.json 损坏   → 整体回退，记 DECISIONS_INVALID，一个数都不改。
 *
 * 三区模型不变：区间还是违规 / 提示 / 待人工，裁定只是条目上的一个标记与一次挪位。
 */

import { readFileSync } from 'node:fs';

export const DECISION_CODES = {
  APPLIED_VIOLATION: '裁定为违规',
  APPLIED_PASS: '裁定为通过',
  STALE: '定位符对不上，裁定失效待确认',
  INVALID: '裁定文件损坏，整体回退',
};

function emptySeverityCounts() {
  return { high: 0, mid: 0, low: 0 };
}

/**
 * @param {object} result audit 的结果模型（会被就地改写）
 * @param {object} decisions { decisions: [ { locator, verdict, severity?, note?, by? } ] }
 * @param {object} config rules.json 解析结果（取默认档次）
 */
export function applyDecisions(result, decisions, config) {
  const meta = {
    applied: 0,
    asViolation: 0,
    asPass: 0,
    stale: 0,
    invalid: false,
    entries: [],
  };

  const list = Array.isArray(decisions?.decisions) ? decisions.decisions : null;
  if (!list) {
    meta.invalid = true;
    result.meta.decisions = meta;
    return result;
  }

  const byLocator = new Map();
  for (const decision of list) {
    if (decision && typeof decision.locator === 'string') byLocator.set(decision.locator, decision);
  }

  const kept = [];
  const moved = [];
  for (const hit of result.zones.manual) {
    const decision = byLocator.get(hit.locator);
    if (!decision) {
      kept.push(hit);
      continue;
    }
    const verdict = String(decision.verdict ?? '').toLowerCase();
    byLocator.delete(hit.locator);

    if (verdict === 'violation') {
      const severity = decision.severity ?? config.rules?.[hit.ruleId]?.severity ?? 'high';
      moved.push({
        ...hit,
        zone: 'violation',
        severity,
        adjudicated: true,
        adjudicationNote: decision.note ?? DECISION_CODES.APPLIED_VIOLATION,
        decidedBy: decision.by ?? null,
      });
      meta.applied += 1;
      meta.asViolation += 1;
      meta.entries.push({ locator: hit.locator, verdict: 'violation', severity });
      continue;
    }

    if (verdict === 'pass') {
      meta.applied += 1;
      meta.asPass += 1;
      meta.entries.push({ locator: hit.locator, verdict: 'pass', note: decision.note ?? DECISION_CODES.APPLIED_PASS });
      continue;
    }

    // 取值不认识：当没裁过，条目留在待人工
    kept.push(hit);
    meta.entries.push({ locator: hit.locator, verdict: 'unknown', note: '裁定取值不是 violation / pass，忽略' });
  }

  // 剩下没被任何待人工条目命中的裁定 = 过期裁定
  for (const [locator] of byLocator) {
    meta.stale += 1;
    meta.entries.push({ locator, verdict: 'stale', note: DECISION_CODES.STALE });
  }

  result.zones.manual = kept;
  result.zones.violation = [...result.zones.violation, ...moved];

  const bySeverity = emptySeverityCounts();
  for (const hit of result.zones.violation) {
    if (hit.severity in bySeverity) bySeverity[hit.severity] += 1;
  }
  result.counts = {
    violation: result.zones.violation.length,
    hint: result.zones.hint.length,
    manual: result.zones.manual.length,
    total: result.zones.violation.length + result.zones.hint.length + result.zones.manual.length,
    bySeverity,
  };
  result.meta.decisions = meta;
  return result;
}

/** 读裁定文件；读坏了不抛，交给 applyDecisions 记 INVALID。 */
export function loadDecisions(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}
