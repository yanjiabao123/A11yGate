/**
 * 2.1.1 键盘可达（R-A11Y-08）。
 *
 * 判什么：带 click 监听或 role="button" 的元素。
 * 判据：可点击但不可聚焦且没有键盘处理 → 违规（高危）；
 *       tabindex > 0 → 提示（打乱 Tab 顺序）。
 */

import { attrOf, hasKeyboardHandler, isClickable, isFocusable, isRendered, tabIndexOf } from './shared.mjs';

export const ruleId = '2.1.1';
export const title = '键盘可达';
export const requirementId = 'R-A11Y-08';

export function evaluate(entries, config) {
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    if (!isRendered(node.style)) continue;

    const tabindex = tabIndexOf(node);
    if (tabindex !== null && tabindex > 0) {
      hits.push({
        ruleId,
        zone: 'hint',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: `tabindex="${tabindex}"`,
        expected: 'tabindex 不取正值',
        evidence: { tag: node.tag, tabindex },
        suggestions: [],
        note: '正 tabindex 会把元素插到 Tab 序列前面',
      });
    }

    // 禁用控件点不动，也就不存在键盘够不到的问题：先把 disabled 排掉，别把它报成 2.1.1
    if (attrOf(node, 'disabled') !== null) continue;
    if (!isClickable(node)) continue;
    if (isFocusable(node)) continue;
    if (hasKeyboardHandler(node)) continue;

    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: entry.locator,
      path: entry.path,
      measured: '不可聚焦且无键盘处理',
      expected: '可聚焦或绑定键盘事件',
      evidence: {
        tag: node.tag,
        role: attrOf(node, 'role'),
        tabindex,
        onclick: attrOf(node, 'onclick') !== null,
      },
      suggestions: [],
    });
  }

  return hits;
}
