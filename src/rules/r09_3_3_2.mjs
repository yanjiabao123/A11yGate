/**
 * 3.3.2 标签与说明（R-A11Y-12）。
 *
 * 判什么：input / textarea / select（排除 hidden、按钮类 input）。
 * 判据：没有任何可及名称（label[for]、包裹 label、aria-label、aria-labelledby、title）→ 违规（高危）；
 *       只有 placeholder → 同样违规（placeholder 不是可及名称）。
 */

import { attrOf, isRendered } from './shared.mjs';

export const ruleId = '3.3.2';
export const title = '标签与说明';
export const requirementId = 'R-A11Y-12';

const CONTROL_TAGS = new Set(['input', 'textarea', 'select']);
const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

function hasName(node) {
  if (String(node.labels ?? '').trim()) return true;
  if (String(attrOf(node, 'aria-label') ?? '').trim()) return true;
  if (String(node.labelledByText ?? '').trim()) return true;
  return Boolean(String(attrOf(node, 'title') ?? '').trim());
}

export function evaluate(entries, config) {
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    if (!CONTROL_TAGS.has(node.tag)) continue;
    const type = String(attrOf(node, 'type') ?? '').toLowerCase();
    if (node.tag === 'input' && SKIP_INPUT_TYPES.has(type)) continue;
    if (!isRendered(node.style)) continue;
    if (hasName(node)) continue;

    const placeholder = attrOf(node, 'placeholder');

    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: entry.locator,
      path: entry.path,
      measured: placeholder ? '只有 placeholder' : '无名称',
      expected: 'label 或 aria-label',
      evidence: {
        tag: node.tag,
        type: type || null,
        placeholder: placeholder ?? null,
        labels: String(node.labels ?? '') || null,
      },
      suggestions: [],
      note: placeholder ? 'placeholder 不能代替可及名称' : '控件没有可及名称',
    });
  }

  return hits;
}
