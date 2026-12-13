/**
 * 2.4.4 链接目的（R-A11Y-10）。
 *
 * 判据：链接/按钮的可及名称落在歧义集（点击这里 / 这里 / 更多 / 详情 / 链接）里，
 *       且没有 aria-label / aria-labelledby / title 补充 → 违规（低危）。
 * 歧义集放在 rules.json 的 params.ambiguousTexts，不写死在规则里。
 */

import { accessibleName, attrOf, hasNameSupplement, isRendered } from './shared.mjs';

export const ruleId = '2.4.4';
export const title = '链接目的';
export const requirementId = 'R-A11Y-10';

export function evaluate(entries, config) {
  const hits = [];
  const ambiguous = new Set((config.params?.ambiguousTexts ?? []).map((text) => String(text).trim()));

  for (const entry of entries) {
    const node = entry.node;
    if (node.tag !== 'a' && node.tag !== 'button') continue;
    if (!isRendered(node.style)) continue;

    const name = accessibleName(node);
    if (!name || !ambiguous.has(name)) continue;
    if (hasNameSupplement(node)) continue;

    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: entry.locator,
      path: entry.path,
      measured: `名称「${name}」`,
      expected: '说明目的的名称',
      evidence: {
        tag: node.tag,
        name,
        href: typeof attrOf(node, 'href') === 'string' ? String(attrOf(node, 'href')).slice(0, 40) : null,
      },
      suggestions: [],
    });
  }

  return hits;
}
