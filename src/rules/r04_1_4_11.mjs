/**
 * 1.4.11 非文本对比度（R-A11Y-07）。
 *
 * 判什么：输入框/下拉/文本域的边框、图标按钮与图标的形状色、可点击容器的边框。
 * 判据：与相邻背景的比值 < thresholds.nonTextRatio → 违规（高危）；
 *       控件边框为 none / transparent → 待人工（取不到边界）；
 *       纯装饰元素（无边框、非控件、非图标）不报。
 *
 * 同一个元素只出一条：边框与图标都不达标时取更差的那个，命中次数由去重层记。
 */

import { attrOf, isRendered, nearestOpaqueBackground } from './shared.mjs';
import { contrastRatio, formatRatio, formatThreshold, meetsThreshold, parseColor, suggestDarker, toHex } from './contrast.mjs';

export const ruleId = '1.4.11';
export const title = '非文本对比度';
export const requirementId = 'R-A11Y-07';

const CONTROL_TAGS = new Set(['input', 'select', 'textarea']);

// 一路透明到底时按浏览器画布的白底判，而不是当成"判不了"跳过 —— 白底是确定的，不该白丢一条。
const CANVAS_WHITE = { r: 255, g: 255, b: 255, a: 1 };
const CLICKABLE_ROLES = new Set(['button', 'link']);
const GRAPHIC_TAGS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'text']);

function borderCandidate(node) {
  const style = node.style ?? {};
  const width = Number.parseFloat(String(style.borderTopWidth ?? ''));
  const borderStyle = String(style.borderTopStyle ?? 'none').toLowerCase();
  const color = parseColor(style.borderTopColor);
  const visible = Number.isFinite(width) && width > 0 && borderStyle !== 'none' && color && color.a > 0;
  return { visible, color, width: Number.isFinite(width) ? width : 0, borderStyle };
}

/** 顶层 svg 里所有有填充/描边的图形色（取最差的那一个）。 */
function iconColors(node) {
  const colors = [];
  const walk = (current) => {
    if (GRAPHIC_TAGS.has(current.tag) || current.tag === 'svg') {
      for (const key of ['fill', 'stroke']) {
        const color = parseColor(current.style?.[key]);
        if (color && color.a > 0) colors.push(color);
      }
    }
    for (const child of current.children ?? []) walk(child);
  };
  walk(node);
  return colors;
}

export function evaluate(entries, config) {
  const hits = [];
  const threshold = config.thresholds.nonTextRatio;
  const tolerance = config.thresholds.ratioTolerance;
  const expected = formatThreshold(threshold);
  const maxSteps = config.suggest?.maxSteps;

  for (const entry of entries) {
    const node = entry.node;
    const tag = node.tag;
    const style = node.style ?? {};
    if (!isRendered(style)) continue;
    if (tag === 'input' && String(attrOf(node, 'type') ?? '').toLowerCase() === 'hidden') continue;

    const role = String(attrOf(node, 'role') ?? '').toLowerCase();
    const isControl = CONTROL_TAGS.has(tag);
    const isClickableBox = CLICKABLE_ROLES.has(role) || tag === 'button' || (tag === 'a' && attrOf(node, 'href') !== null);
    const isTopSvg = tag === 'svg' && !entry.parents.some((parent) => parent.tag === 'svg');

    // 边框的对照色是控件外部的底色（WCAG 1.4.11 判的是"组件边界与相邻颜色的对比"），
    // 不是控件自己的填充色 —— 按钮填充 #1f3b57、边框同为 #1f3b57 时，比的是边框对页面白底，
    // 不是边框对自己的填充。图标是控件内部的图形，对照色才是自己这一层。
    const outerBackground = nearestOpaqueBackground(entry.parents) ?? CANVAS_WHITE;
    const innerBackground = nearestOpaqueBackground([...entry.parents, node]) ?? CANVAS_WHITE;
    const boundaryBackground = outerBackground ?? innerBackground;
    if (!boundaryBackground) continue;
    const bgHex = toHex(boundaryBackground);

    const candidates = [];
    const border = borderCandidate(node);

    if (isControl && !border.visible) {
      hits.push({
        ruleId,
        zone: 'manual',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: '不可判定',
        expected,
        evidence: { kind: 'border', fg: null, bg: bgHex, borderStyle: border.borderStyle, borderWidth: border.width },
        suggestions: [],
        manualReason: 'BORDER_NONE',
        note: '控件边框为 none 或 transparent，取不到边界色，交给人工',
      });
      continue;
    }

    if (border.visible && (isControl || isClickableBox) && outerBackground) {
      candidates.push({ kind: 'border', color: border.color, property: 'border-color', background: outerBackground });
    }

    if (isTopSvg && innerBackground) {
      for (const color of iconColors(node)) {
        candidates.push({ kind: 'icon', color, property: 'fill', background: innerBackground });
      }
    }

    if (!candidates.length) continue;

    let worst = null;
    for (const candidate of candidates) {
      const ratio = contrastRatio(candidate.color, candidate.background);
      if (!Number.isFinite(ratio)) continue;
      if (!worst || ratio < worst.ratio) worst = { ...candidate, ratio };
    }
    if (!worst) continue;
    if (meetsThreshold(worst.ratio, threshold, tolerance)) continue;

    const suggestion = suggestDarker(worst.color, worst.background, threshold, maxSteps);
    hits.push({
      ruleId,
      zone: 'violation',
      severity: config.severity,
      locator: entry.locator,
      path: entry.path,
      measured: formatRatio(worst.ratio),
      expected,
      evidence: {
        kind: worst.kind,
        fg: toHex(worst.color),
        bg: toHex(worst.background),
        borderWidth: worst.kind === 'border' ? border.width : null,
      },
      suggestions: suggestion ? [{ ...suggestion, property: worst.property }] : [],
    });
  }

  return hits;
}
