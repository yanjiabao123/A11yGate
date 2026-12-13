/**
 * 规则共用的小工具：可及名称、是否渲染、最近实色背景、可聚焦性。
 * 放在这里是为了让十条规则对外只依赖「快照形状」这一个契约，逻辑不各写一遍。
 */

import { normalizeText } from '../snapshot/locator.mjs';
import { parseColor } from './contrast.mjs';

export function attrOf(node, name) {
  const value = node?.attrs?.[name];
  return value === undefined ? null : value;
}

export function isRendered(style) {
  if (!style) return false;
  if (style.display === 'none') return false;
  if (style.visibility && style.visibility !== 'visible') return false;
  if (Number(style.opacity) === 0) return false;
  return true;
}

export function ownText(node) {
  return normalizeText(node?.text);
}

/** 自身文本 + 后代文本（img 取 alt），用于可及名称与链接目的。 */
export function descendantText(node) {
  let out = ownText(node);
  for (const child of node?.children ?? []) {
    if (child.tag === 'img') {
      const alt = normalizeText(attrOf(child, 'alt'));
      if (alt) out = `${out} ${alt}`;
      continue;
    }
    out = `${out} ${descendantText(child)}`;
  }
  return normalizeText(out);
}

/**
 * 可及名称，按 aria-labelledby → aria-label → alt（img/area）→ 后代文本 → title 取第一个非空。
 */
export function accessibleName(node) {
  const labelledBy = normalizeText(node?.labelledByText);
  if (labelledBy) return labelledBy;
  const ariaLabel = normalizeText(attrOf(node, 'aria-label'));
  if (ariaLabel) return ariaLabel;
  if (node?.tag === 'img' || node?.tag === 'area') {
    const alt = normalizeText(attrOf(node, 'alt'));
    if (alt) return alt;
  }
  const text = descendantText(node);
  if (text) return text;
  return normalizeText(attrOf(node, 'title'));
}

/** 是否有"名称补充"类属性（aria-label / aria-labelledby / title）。 */
export function hasNameSupplement(node) {
  return Boolean(
    normalizeText(attrOf(node, 'aria-label')) ||
      normalizeText(node?.labelledByText) ||
      normalizeText(attrOf(node, 'title')),
  );
}

/**
 * 由近及远找最近的实色背景（alpha 为 0 的跳过，半透明视为取不到）。
 * @returns {{r:number,g:number,b:number,a:number}|null}
 */
export function nearestOpaqueBackground(chain) {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const color = parseColor(chain[i]?.style?.backgroundColor);
    if (!color) continue;
    if (color.a === 0) continue;
    if (color.a < 1) return null;
    return color;
  }
  return null;
}

export function tabIndexOf(node) {
  const raw = attrOf(node, 'tabindex');
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** 原生可聚焦元素（不含 tabindex 覆盖）。 */
export function isNativelyFocusable(node) {
  const tag = node.tag;
  const attrs = node.attrs ?? {};
  if (attrs.disabled !== undefined) return false;
  if (tag === 'a' || tag === 'area') return Boolean(attrs.href);
  if (tag === 'input') return String(attrs.type ?? '').toLowerCase() !== 'hidden';
  return tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'summary';
}

/** 键盘能否落到这个元素上：原生可聚焦且未被 tabindex 置负，或有非负 tabindex。 */
export function isFocusable(node) {
  if (!isRendered(node.style)) return false;
  const tabindex = tabIndexOf(node);
  if (tabindex !== null) return tabindex >= 0;
  return isNativelyFocusable(node);
}

/** 有没有键盘处理（静态可判的部分：onkeydown / onkeyup / onkeypress）。 */
export function hasKeyboardHandler(node) {
  const attrs = node.attrs ?? {};
  return Boolean(attrs.onkeydown || attrs.onkeyup || attrs.onkeypress);
}

/** 可点击：role="button"、带 onclick、或原生 button。 */
export function isClickable(node) {
  const role = String(attrOf(node, 'role') ?? '').toLowerCase();
  if (role === 'button') return true;
  if (attrOf(node, 'onclick') !== null) return true;
  return node.tag === 'button';
}
