/**
 * 4.1.2 名称、角色、值（R-A11Y-13）。
 *
 * 判据：
 *   自定义控件（role="button" / onclick / 非原生 button）无 role 或无名称 → 违规（高危）；
 *   aria-* 取值不在枚举内 → 违规（高危）；
 *   取值合法但与控件语义不符（如 aria-expanded 用在非展开控件上）→ 提示。
 * aria 枚举表是 ARIA 规范的固定表，不是阈值，所以放在本文件而不是 rules.json。
 */

import { attrOf, accessibleName, isClickable, isRendered } from './shared.mjs';

export const ruleId = '4.1.2';
export const title = '名称、角色、值';
export const requirementId = 'R-A11Y-13';

const NATIVE_CONTROLS = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary']);
const EXPANDABLE_ROLES = new Set(['button', 'combobox', 'menuitem', 'treeitem', 'row', 'gridcell', 'link']);

const ARIA_ENUMS = {
  'aria-expanded': ['true', 'false'],
  'aria-hidden': ['true', 'false'],
  'aria-checked': ['true', 'false', 'mixed'],
  'aria-pressed': ['true', 'false', 'mixed'],
  'aria-selected': ['true', 'false', 'undefined'],
  'aria-disabled': ['true', 'false'],
  'aria-required': ['true', 'false'],
  'aria-invalid': ['true', 'false', 'grammar', 'spelling'],
  'aria-current': ['page', 'step', 'location', 'date', 'time', 'true', 'false'],
  'aria-haspopup': ['true', 'false', 'menu', 'listbox', 'tree', 'grid', 'dialog'],
  'aria-live': ['off', 'polite', 'assertive'],
  'aria-atomic': ['true', 'false'],
  'aria-busy': ['true', 'false'],
  'aria-modal': ['true', 'false'],
  'aria-multiselectable': ['true', 'false'],
  'aria-readonly': ['true', 'false'],
  'aria-orientation': ['horizontal', 'vertical', 'undefined'],
  'aria-sort': ['ascending', 'descending', 'none', 'other'],
  'aria-autocomplete': ['none', 'inline', 'list', 'both'],
};

export function evaluate(entries, config) {
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    if (!isRendered(node.style)) continue;
    const role = String(attrOf(node, 'role') ?? '').toLowerCase().trim();

    // 一、自定义控件要有 role 与名称
    if (isClickable(node) && !NATIVE_CONTROLS.has(node.tag)) {
      const name = accessibleName(node);
      if (!role) {
        hits.push({
          ruleId,
          zone: 'violation',
          severity: config.severity,
          locator: entry.locator,
          path: entry.path,
          measured: '无 role',
          expected: '有 role 与名称',
          evidence: { tag: node.tag, role: null, name: name || null, onclick: attrOf(node, 'onclick') !== null },
          suggestions: [],
        });
      } else if (!name) {
        hits.push({
          ruleId,
          zone: 'violation',
          severity: config.severity,
          locator: entry.locator,
          path: entry.path,
          measured: '无可及名称',
          expected: '有 role 与名称',
          evidence: { tag: node.tag, role, name: null },
          suggestions: [],
        });
      }
    }

    // 原生按钮也必须有名
    if (node.tag === 'button' && !accessibleName(node)) {
      hits.push({
        ruleId,
        zone: 'violation',
        severity: config.severity,
        locator: entry.locator,
        path: entry.path,
        measured: '无可及名称',
        expected: '有名称',
        evidence: { tag: node.tag, role: role || 'button', name: null },
        suggestions: [],
      });
    }

    // 二、aria-* 取值枚举
    for (const [name, allowed] of Object.entries(ARIA_ENUMS)) {
      const raw = attrOf(node, name);
      if (raw === null) continue;
      const value = String(raw).toLowerCase().trim();
      if (allowed.includes(value)) {
        if (name === 'aria-expanded' && !EXPANDABLE_ROLES.has(role) && attrOf(node, 'aria-controls') === null && attrOf(node, 'aria-haspopup') === null) {
          hits.push({
            ruleId,
            zone: 'hint',
            severity: null,
            locator: entry.locator,
            path: entry.path,
            measured: `${name}="${raw}"`,
            expected: '用在可展开控件上',
            evidence: { tag: node.tag, role: role || null, attribute: name, value: raw },
            suggestions: [],
            note: '取值合法，但控件语义不像可展开控件',
          });
        }
        continue;
      }
      hits.push({
        ruleId,
        zone: 'violation',
        severity: config.severity,
        locator: entry.locator,
        path: entry.path,
        measured: `${name}="${raw}"`,
        expected: `取值在枚举内：${allowed.join(' / ')}`,
        evidence: { tag: node.tag, role: role || null, attribute: name, value: raw },
        suggestions: [],
      });
    }
  }

  return hits;
}
