/**
 * 定位符生成（R-A11Y-02）：结构路径 + 全角竖线 + 文本前 12 字指纹。
 *
 * 两个硬要求：
 * 1. 纯函数，只依赖快照树，不依赖时间、随机数、DOM 解析顺序之外的东西 —— 同页两次运行必须完全相等；
 * 2. 结构路径用 nth-child 逐级定位，单个定位符在页面内唯一命中。
 */

/** 文本指纹长度，R-A11Y-02 写死为前 12 字。 */
export const FINGERPRINT_LENGTH = 12;

/** 全角竖线，结果模型里定位符的分隔符。 */
export const LOCATOR_BAR = '｜';

/** 文本归一化：折叠空白、去首尾空格。 */
export function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function attrOf(node, name) {
  const attrs = node?.attrs;
  if (!attrs || !Object.hasOwn(attrs, name)) return '';
  return normalizeText(attrs[name]);
}

/**
 * 文本指纹：元素自身可见文本前 12 字；无文本时依次退到 alt / aria-label / title；
 * 仍为空则留空串。按码位（Array.from）切，避免把 emoji 劈成半个代理对。
 */
export function textFingerprint(node, length = FINGERPRINT_LENGTH) {
  const candidates = [
    normalizeText(node?.text),
    attrOf(node, 'alt'),
    attrOf(node, 'aria-label'),
    attrOf(node, 'title'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    return Array.from(candidate).slice(0, length).join('');
  }
  return '';
}

/**
 * 逐元素生成定位符。先序（DOM 序），父在前子在後。
 *
 * 路径写法：从 html 之下开始，首段只写标签名，其余段写 tag:nth-child(k)（k 为在该父元素
 * 元素子节点中的 1 基序号）。例：body>main>section:nth-child(2)>p:nth-child(3)｜这段灰字只有三点几
 *
 * @param {object} root 快照根节点 { tag, text, style, attrs, children }
 * @returns {{entries: Array<{node:object, locator:string, path:string, parents:object[], depth:number}>, count:number, duplicates:string[]}}
 */
export function indexSnapshot(root) {
  const entries = [];
  if (!root || typeof root !== 'object') return { entries, count: 0, duplicates: [] };

  const walk = (node, chain, parents) => {
    const segments = [...chain, { tag: node.tag, nth: parents.length === 0 ? 1 : node.__nth }];
    const named = segments.filter((segment) => segment.tag && segment.tag !== 'html');
    const path = named
      .map((segment, i) => (i === 0 ? segment.tag : `${segment.tag}:nth-child(${segment.nth})`))
      .join('>');
    const locator = `${path}${LOCATOR_BAR}${textFingerprint(node)}`;

    entries.push({ node, locator, path, parents, depth: segments.length });

    const children = Array.isArray(node.children) ? node.children : [];
    children.forEach((child, i) => {
      child.__nth = i + 1;
      walk(child, segments, [...parents, node]);
    });
  };

  root.__nth = 1;
  walk(root, [], []);

  const seen = new Map();
  for (const entry of entries) seen.set(entry.locator, (seen.get(entry.locator) ?? 0) + 1);
  const duplicates = [...seen.entries()].filter(([, n]) => n > 1).map(([locator]) => locator);

  return { entries, count: entries.length, duplicates };
}
