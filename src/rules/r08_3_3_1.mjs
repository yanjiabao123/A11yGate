/**
 * 3.3.1 错误识别（R-A11Y-11）。
 *
 * 判什么：处于错误态的控件（aria-invalid="true"，或 class 带 error / invalid / has-error）。
 * 判据：仅颜色变化，没有文字、没有图标、也没有 aria-describedby → 违规（中危）；
 *       有错误文字但没用 aria-describedby 关联 → 提示。
 */

import { attrOf, isRendered } from './shared.mjs';

export const ruleId = '3.3.1';
export const title = '错误识别';
export const requirementId = 'R-A11Y-11';

const ERROR_CLASS = /(^|[\s_-])(error|invalid|has-error|is-invalid)([\s_-]|$)/i;
const MESSAGE_CLASS = /error|msg|message|tip|hint|invalid|help/i;
const CONTROL_TAGS = new Set(['input', 'select', 'textarea']);

function inErrorState(node) {
  if (String(attrOf(node, 'aria-invalid') ?? '').toLowerCase() === 'true') return true;
  return ERROR_CLASS.test(String(attrOf(node, 'class') ?? ''));
}

export function evaluate(entries, config) {
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    if (!CONTROL_TAGS.has(node.tag)) continue;
    if (!isRendered(node.style)) continue;
    if (!inErrorState(node)) continue;

    const describedBy = String(node.describedByText ?? '').trim();
    if (describedBy) continue;

    const next = node.nextText;
    const hasIcon = Boolean(next && next.tag === 'svg');
    const hasMessage = Boolean(next && next.text && MESSAGE_CLASS.test(String(next.cls ?? '')));

    const evidence = {
      field: attrOf(node, 'name') || attrOf(node, 'id') || null,
      ariaInvalid: attrOf(node, 'aria-invalid'),
      describedBy: describedBy || null,
      hasMessage,
      hasIcon,
    };

    if (hasMessage || hasIcon) {
      hits.push({
        ruleId,
        zone: 'hint',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: '有错误提示但未关联',
        expected: '用 aria-describedby 关联提示',
        evidence,
        suggestions: [],
        note: '错误说明没有通过 aria-describedby 关联到控件',
      });
      continue;
    }

    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: entry.locator,
      path: entry.path,
      measured: '仅颜色变化',
      expected: '文字或图标，并关联说明',
      evidence,
      suggestions: [],
    });
  }

  return hits;
}
