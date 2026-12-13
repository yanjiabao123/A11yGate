/**
 * 2.4.1 绕过区块（R-A11Y-09）。
 *
 * 判据：页首没有跳到主内容的入口，且可聚焦元素超过阈值 → 违规（中危）；
 *       有 nav 但没有 main landmark → 提示。
 * 阈值由 thresholds.focusableThreshold 提供。
 */

import { attrOf, descendantText, isFocusable } from './shared.mjs';

export const ruleId = '2.4.1';
export const title = '跳过导航';
export const requirementId = 'R-A11Y-09';

const SKIP_PATTERN = /跳过|跳到|跳至|skip/i;

function landmarks(entries) {
  let navIndex = -1;
  let mainIndex = -1;
  entries.forEach((entry, index) => {
    const tag = entry.node.tag;
    const role = String(attrOf(entry.node, 'role') ?? '').toLowerCase();
    if (navIndex < 0 && (tag === 'nav' || role === 'navigation')) navIndex = index;
    if (mainIndex < 0 && (tag === 'main' || role === 'main')) mainIndex = index;
  });
  return { navIndex, mainIndex };
}

function findSkipLink(entries, mainIndex) {
  for (const [index, entry] of entries.entries()) {
    const node = entry.node;
    if (node.tag !== 'a') continue;
    const href = String(attrOf(node, 'href') ?? '');
    if (!href.startsWith('#')) continue;
    if (!SKIP_PATTERN.test(descendantText(node))) continue;
    if (mainIndex >= 0 && index > mainIndex) continue;
    return entry;
  }
  return null;
}

export function evaluate(entries, config) {
  const hits = [];
  const threshold = config.thresholds.focusableThreshold;
  const { navIndex, mainIndex } = landmarks(entries);
  const focusableCount = entries.filter((entry) => isFocusable(entry.node)).length;
  const skipLink = findSkipLink(entries, mainIndex);

  if (focusableCount > threshold && !skipLink) {
    // 没有 main landmark 时退到 body：定位符不能是空串，也不能指到 head，否则界面画不出框。
    const anchor =
      entries[mainIndex] ??
      entries.find((entry) => entry.node.tag === 'body') ??
      entries.find((entry) => entry.path && entry.node.tag !== 'head') ??
      entries[0];
    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: anchor.locator,
      path: anchor.path,
      measured: `可聚焦 ${focusableCount} 个`,
      expected: `≤${threshold} 个，或页首给跳过入口`,
      evidence: { focusableCount, threshold, skipLink: false },
      suggestions: [],
      note: '可聚焦元素超过阈值，页首没有跳到主内容的链接',
    });
  }

  if (navIndex >= 0 && mainIndex < 0) {
    const nav = entries[navIndex];
    hits.push({
      ruleId,
      zone: 'hint',
      severity: null,
      locator: nav.locator,
      path: nav.path,
      measured: '有 nav 无 main',
      expected: '有 main landmark',
      evidence: { focusableCount },
      suggestions: [],
    });
  }

  return hits;
}
