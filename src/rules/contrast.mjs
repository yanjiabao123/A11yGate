/**
 * 对比度纯函数（WCAG 2.1 相对亮度与对比度公式）。
 *
 * 这里只有公式常数（0.2126 / 0.7152 / 0.0722 / 0.03928 / 12.92 / 1.055 / 2.4 / 0.05），
 * 没有判定阈值。判定阈值（正常文本比值、大字比值、两个字号分界、粗体字重、容差）
 * 一律由 rules.json 经 thresholds 传入，对应红线 3 与 R-A11Y-03。
 */

const HEX3 = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
const HEX6 = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;
const RGB_FN = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)(%?)\s*)?\)$/;

const NAMED = {
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
};

function clampChannel(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(255, Math.max(0, Math.round(value)));
}

/**
 * 解析十六进制、rgb()/rgba() 与少量具名色。取不到返回 null（调用方据此进待人工）。
 * @param {string} input
 * @returns {{r:number,g:number,b:number,a:number}|null}
 */
export function parseColor(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  if (Object.hasOwn(NAMED, raw)) return { ...NAMED[raw] };

  let m = HEX3.exec(raw);
  if (m) {
    return {
      r: parseInt(m[1] + m[1], 16),
      g: parseInt(m[2] + m[2], 16),
      b: parseInt(m[3] + m[3], 16),
      a: 1,
    };
  }

  m = HEX6.exec(raw);
  if (m) {
    return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16), a: 1 };
  }

  m = RGB_FN.exec(raw);
  if (m) {
    const alphaText = m[4];
    let a = 1;
    if (alphaText !== undefined) {
      const n = Number(alphaText);
      a = m[5] === '%' ? n / 100 : n;
      if (!Number.isFinite(a)) return null;
      a = Math.min(1, Math.max(0, a));
    }
    return {
      r: clampChannel(Number(m[1])),
      g: clampChannel(Number(m[2])),
      b: clampChannel(Number(m[3])),
      a,
    };
  }

  return null;
}

/** @param {{r:number,g:number,b:number}} color */
export function toHex(color) {
  if (!color) return null;
  const part = (v) => clampChannel(v).toString(16).padStart(2, '0');
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

function srgbToLinear(channel8) {
  const c = channel8 / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** @param {{r:number,g:number,b:number}} color */
export function relativeLuminance(color) {
  if (!color) return null;
  return (
    0.2126 * srgbToLinear(color.r) +
    0.7152 * srgbToLinear(color.g) +
    0.0722 * srgbToLinear(color.b)
  );
}

/**
 * 对比度原始比值（不四舍五入）。前景背景不透明时才有意义。
 * @returns {number|null}
 */
export function contrastRatio(foreground, background) {
  const lf = relativeLuminance(foreground);
  const lb = relativeLuminance(background);
  if (lf === null || lb === null) return null;
  const lighter = Math.max(lf, lb);
  const darker = Math.min(lf, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/** 比值保留两位小数（结果模型里 measured / ratio 的写法）。 */
export function roundRatio(ratio) {
  if (!Number.isFinite(ratio)) return null;
  return Math.round(ratio * 100) / 100;
}

/** 比值展示：统一两位小数。展示样例放在 rules.json 的 meta.contrastExamples，源码里不写具体数值。 */
export function formatRatio(ratio) {
  const rounded = roundRatio(ratio);
  if (rounded === null) return null;
  return rounded.toFixed(2);
}

/**
 * 阈值展示写法：整数补一位小数，与 spec 里大字阈值的写法保持一致；小数原样输出。
 */
export function formatThreshold(threshold) {
  if (!Number.isFinite(threshold)) return null;
  return Number.isInteger(threshold) ? threshold.toFixed(1) : String(threshold);
}

/**
 * 从快照的计算样式里取字号与字重的数值形式。
 * 浏览器给的是 px 字符串与数字字重，也可能给 CSS 关键字：bold / bolder 视为粗体，
 * 其数值取 thresholds.boldFontWeight（粗体的判定线本来就在配置里，不另立常数）；
 * normal / lighter 不是粗体，字重留 null。
 * @param {{fontSize?:string|number, fontWeight?:string|number}} style
 * @param {object} thresholds
 */
export function toFontMetrics(style, thresholds) {
  const sizeRaw = style?.fontSize;
  const weightRaw = style?.fontWeight;
  const size = typeof sizeRaw === 'number' ? sizeRaw : Number.parseFloat(String(sizeRaw ?? ''));
  let weight =
    typeof weightRaw === 'number' ? weightRaw : Number.parseInt(String(weightRaw ?? ''), 10);
  if (!Number.isFinite(weight)) {
    const keyword = String(weightRaw ?? '').trim().toLowerCase();
    if (keyword === 'bold' || keyword === 'bolder') weight = thresholds.boldFontWeight;
    else weight = Number.NaN;
  }
  return {
    fontSizePx: Number.isFinite(size) ? size : null,
    fontWeight: Number.isFinite(weight) ? weight : null,
  };
}

/**
 * 大字判定：字号过 thresholds.largeTextPx，或字号过 largeTextBoldPx 且字重过 boldFontWeight。
 * 三个数都由配置提供。
 * @param {{fontSizePx:number|null,fontWeight:number|null}} style
 * @param {object} thresholds
 */
export function isLargeText(style, thresholds) {
  const size = style?.fontSizePx;
  const weight = style?.fontWeight;
  if (!Number.isFinite(size)) return false;
  if (size >= thresholds.largeTextPx) return true;
  return size >= thresholds.largeTextBoldPx && Number.isFinite(weight) && weight >= thresholds.boldFontWeight;
}

/**
 * 是否达到阈值。容差 ±0.01：比值落在阈值下方不足一个容差时算达标，
 * 用来吸收浮点误差；超出容差的差距一律照判。
 * @param {number} ratio
 * @param {number} threshold
 * @param {number} tolerance
 */
export function meetsThreshold(ratio, threshold, tolerance) {
  return ratio > threshold - tolerance;
}

/**
 * 建议色：同色相下调亮度，取第一个达标的十六进制值。
 * 做法是按等量减通道值逐步压暗（各通道同减同一数，色相与通道差保持不变；
 * 灰色则逐级变深，#777777 第一步即 #767676，与 spec 第四节给的例子一致）。
 * 代回后的比值必须严格 ≥ 阈值才算可用（不用容差放宽建议色）。
 *
 * @param {{r:number,g:number,b:number}} foreground
 * @param {{r:number,g:number,b:number}} background
 * @param {number} threshold
 * @param {number} maxSteps
 * @returns {{property:string,from:string,to:string,ratio:string}|null}
 */
export function suggestDarker(foreground, background, threshold, maxSteps = 255) {
  if (!foreground || !background) return null;
  const steps = Number.isFinite(maxSteps) ? Math.max(0, Math.trunc(maxSteps)) : 0;
  for (let step = 1; step <= steps; step += 1) {
    const candidate = {
      r: Math.max(0, foreground.r - step),
      g: Math.max(0, foreground.g - step),
      b: Math.max(0, foreground.b - step),
    };
    const ratio = contrastRatio(candidate, background);
    if (ratio !== null && ratio >= threshold) {
      return {
        property: 'color',
        from: toHex(foreground),
        to: toHex(candidate),
        ratio: formatRatio(ratio),
      };
    }
    if (candidate.r === 0 && candidate.g === 0 && candidate.b === 0) break;
  }
  return null;
}
