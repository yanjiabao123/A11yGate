/**
 * 1.1.1 非文本内容（R-A11Y-04）。
 *
 * 对象：img / area / input[type=image]。
 * 判定：在文档流内且无任何替代文本（alt / aria-label / aria-labelledby / title）→ 违规（高危）；
 *       alt="" 且既无 role="presentation"（含 none）也无 aria-hidden="true" → 提示；
 *       标了装饰（role=presentation 或 aria-hidden）→ 不报。
 */

import { attrOf, hasNameSupplement, isRendered } from './shared.mjs';

export const ruleId = '1.1.1';
export const title = '非文本内容';
export const requirementId = 'R-A11Y-04';

const MEDIA_TAGS = new Set(['img', 'area']);
const DECORATIVE_ROLES = new Set(['presentation', 'none']);

function isImageInput(node) {
  return node.tag === 'input' && String(attrOf(node, 'type') ?? '').toLowerCase() === 'image';
}

export function evaluate(entries, config) {
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    if (!MEDIA_TAGS.has(node.tag) && !isImageInput(node)) continue;
    if (!isRendered(node.style)) continue;

    const altRaw = attrOf(node, 'alt');
    const hasAlt = altRaw !== null;
    const altText = String(altRaw ?? '').trim();
    const role = String(attrOf(node, 'role') ?? '').toLowerCase();
    const ariaHidden = String(attrOf(node, 'aria-hidden') ?? '').toLowerCase() === 'true';
    const decorative = DECORATIVE_ROLES.has(role) || ariaHidden;
    const supplemented = hasNameSupplement(node);

    const evidence = {
      tag: node.tag,
      alt: altRaw,
      role: role || null,
      ariaHidden,
      src: typeof attrOf(node, 'src') === 'string' ? String(attrOf(node, 'src')).slice(0, 60) : null,
    };

    if (hasAlt && altText === '') {
      if (decorative || supplemented) continue;
      hits.push({
        ruleId,
        zone: 'hint',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: 'alt=""',
        expected: '有替代文本或标明装饰',
        evidence,
        suggestions: [],
        note: 'alt 为空，且既无 role="presentation" 也无 aria-hidden="true"',
      });
      continue;
    }

    if (!hasAlt && !supplemented) {
      hits.push({
        ruleId,
        zone: 'violation',
        severity: config.severity,
        locator: entry.locator,
        path: entry.path,
        measured: '无替代文本',
        expected: '有 alt 或可及名称',
        evidence,
        suggestions: [],
        note: '图片在正文流内，但没有任何替代文本',
      });
    }
  }

  return hits;
}
