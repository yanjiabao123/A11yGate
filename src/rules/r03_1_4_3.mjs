/**
 * 1.4.3 文本对比度（R-A11Y-06）。
 *
 * 正常文本 < normalTextRatio 判违规；大字 < largeTextRatio 判违规。
 * 三种待人工（背景是 background-image、背景是渐变、前景或背景带 alpha）各算一次，
 * 互不合并 —— 顺序判断，命中第一个就落 manual，不叠加。
 *
 * 阈值全部从 config.thresholds 读，函数体内不出现任何判定阈值字面量（红线 3）。
 */

import { normalizeText } from '../snapshot/locator.mjs';
import {
  contrastRatio,
  formatRatio,
  formatThreshold,
  isLargeText,
  meetsThreshold,
  parseColor,
  suggestDarker,
  toFontMetrics,
  toHex,
} from './contrast.mjs';

export const ruleId = '1.4.3';
export const title = '文本对比度';
export const requirementId = 'R-A11Y-06';

/** 待人工原因码，报告里逐条点名用。 */
export const MANUAL_REASONS = {
  BG_IMAGE: '背景是 img 或 background-image，取不到实色',
  BG_GRADIENT: '背景是渐变，取不到单一实色',
  ALPHA: '前景或背景带 alpha，叠加到根仍非实色',
  UNRESOLVED: '取值失败，无法判定',
};

const UNDECIDABLE = '不可判定';

function isRendered(style) {
  if (!style) return false;
  if (style.display === 'none') return false;
  if (style.visibility && style.visibility !== 'visible') return false;
  if (Number(style.opacity) === 0) return false;
  return true;
}

/**
 * 由近及远找最近的实色背景。遇到 background-image 或渐变立即记待人工，不往下猜。
 * 一路透明到底按浏览器画布的白底算：真实页常常不写 body 背景，白底是确定的，
 * 不该把整页文字全推进待人工（否则待人工率会被这件事顶到 100%）。
 * @param {object[]} chain 根 → 自身
 */
function resolveBackground(chain) {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const style = chain[i]?.style ?? {};
    const image = typeof style.backgroundImage === 'string' ? style.backgroundImage : '';
    if (image && image !== 'none') {
      return { kind: /gradient/i.test(image) ? 'BG_GRADIENT' : 'BG_IMAGE' };
    }
    const color = parseColor(style.backgroundColor);
    if (!color) return { kind: 'UNRESOLVED' };
    if (color.a === 0) continue;
    if (color.a < 1) return { kind: 'ALPHA' };
    return { kind: 'solid', color };
  }
  return { kind: 'solid', color: { r: 255, g: 255, b: 255, a: 1 } };
}

function buildEvidence(style, fg, bg) {
  return {
    fg: toHex(fg),
    bg: bg?.color ? toHex(bg.color) : null,
    fontSize: style?.fontSize ?? null,
    fontWeight: style?.fontWeight ?? null,
  };
}

/**
 * @param {Array<{node:object, locator:string, parents:object[]}>} entries locator.indexSnapshot 的输出
 * @param {object} config rules.json 里 rules['1.4.3'] 这一段
 * @returns {object[]} 命中（只含违规与待人工；通过的不上报，pass 行归标注表）
 */
export function evaluate(entries, config) {
  const thresholds = config.thresholds;
  const severity = config.severity;
  const maxSteps = config.suggest?.maxSteps;
  const hits = [];

  for (const entry of entries) {
    const node = entry.node;
    const text = normalizeText(node?.text);
    if (!text) continue;

    const style = node.style ?? {};
    if (!isRendered(style)) continue;

    const fg = parseColor(style.color);
    if (!fg) continue;

    const chain = [...entry.parents, node];
    const bg = resolveBackground(chain);
    const large = isLargeText(toFontMetrics(style, thresholds), thresholds);
    const threshold = large ? thresholds.largeTextRatio : thresholds.normalTextRatio;
    const expected = formatThreshold(threshold);

    if (fg.a < 1) {
      hits.push({
        ruleId,
        zone: 'manual',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: UNDECIDABLE,
        expected,
        evidence: buildEvidence(style, fg, bg),
        suggestions: [],
        manualReason: 'ALPHA',
        note: MANUAL_REASONS.ALPHA,
      });
      continue;
    }

    if (bg.kind !== 'solid') {
      hits.push({
        ruleId,
        zone: 'manual',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: UNDECIDABLE,
        expected,
        evidence: buildEvidence(style, fg, bg),
        suggestions: [],
        manualReason: bg.kind,
        note: MANUAL_REASONS[bg.kind],
      });
      continue;
    }

    const ratio = contrastRatio(fg, bg.color);
    if (!Number.isFinite(ratio)) {
      hits.push({
        ruleId,
        zone: 'manual',
        severity: null,
        locator: entry.locator,
        path: entry.path,
        measured: UNDECIDABLE,
        expected,
        evidence: buildEvidence(style, fg, bg),
        suggestions: [],
        manualReason: 'UNRESOLVED',
        note: MANUAL_REASONS.UNRESOLVED,
      });
      continue;
    }
    if (meetsThreshold(ratio, threshold, thresholds.ratioTolerance)) continue;

    const suggestion = suggestDarker(fg, bg.color, threshold, maxSteps);
    hits.push({
      ruleId,
      zone: 'violation',
      severity,
      locator: entry.locator,
      path: entry.path,
      measured: formatRatio(ratio),
      expected,
      evidence: buildEvidence(style, fg, bg),
      suggestions: suggestion ? [suggestion] : [],
    });
  }

  return hits;
}
