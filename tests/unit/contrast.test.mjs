/**
 * 1.4.3 对比度边界用例（P0 门禁：4.48 / 4.54 / 3.03 / 2.85 四个边界）。
 *
 * 全部走假快照 + 纯函数，不启浏览器：三条断言链分别是
 *   1) rules.json 的阈值 → 2) contrast.mjs 的公式 → 3) r03_1_4_3.mjs 的判定。
 * 期望值取自 spec 第五节判定示例，不从实现反抄。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createEngine, loadRulesConfig } from '../../src/rules/index.mjs';
import { contrastRatio, formatRatio, parseColor } from '../../src/rules/contrast.mjs';
import { indexSnapshot } from '../../src/snapshot/locator.mjs';

const config = loadRulesConfig();
const engine = createEngine(config);

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

function style(overrides = {}) {
  return {
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    color: '#1a1a1a',
    backgroundColor: TRANSPARENT,
    backgroundImage: 'none',
    fontSize: '16px',
    fontWeight: '400',
    ...overrides,
  };
}

/** html > body > p 的最小树，p 上放一段自己的文本。 */
function tree({
  text = '边界样本',
  color = '#777777',
  fontSize = '16px',
  fontWeight = '400',
  bodyBackground = '#ffffff',
  bodyImage = 'none',
  paragraphBackground = TRANSPARENT,
} = {}) {
  return {
    tag: 'html',
    text: '',
    attrs: {},
    style: style({ backgroundColor: '#ffffff' }),
    children: [
      {
        tag: 'body',
        text: '',
        attrs: {},
        style: style({ backgroundColor: bodyBackground, backgroundImage: bodyImage }),
        children: [
          {
            tag: 'p',
            text,
            attrs: {},
            style: style({ color, fontSize, fontWeight, backgroundColor: paragraphBackground }),
            children: [],
          },
        ],
      },
    ],
  };
}

function audit(options = {}, cfg = config) {
  const { entries } = indexSnapshot(tree(options));
  return createEngine(cfg).evaluate(entries);
}

function ratioOf(foreground, background = '#ffffff') {
  return formatRatio(contrastRatio(parseColor(foreground), parseColor(background)));
}

test('边界 4.48：#777777 16px 正常文本判违规，四字段齐全', () => {
  const hits = audit({ color: '#777777', fontSize: '16px', fontWeight: '400' });
  assert.equal(hits.length, 1);

  const [hit] = hits;
  assert.equal(hit.ruleId, '1.4.3');
  assert.equal(hit.zone, 'violation');
  assert.equal(hit.severity, 'high');
  assert.equal(hit.measured, '4.48');
  assert.equal(hit.expected, '4.5');
  assert.equal(hit.locator, 'body>p:nth-child(1)｜边界样本');
  assert.equal(hit.evidence.fg, '#777777');
  assert.equal(hit.evidence.bg, '#ffffff');
});

test('边界 4.54：#767676 不判违规，原始比值 4.54', () => {
  const hits = audit({ color: '#767676' });
  assert.equal(hits.length, 0);
  assert.equal(ratioOf('#767676'), '4.54');
});

test('边界 3.03：#949494 24px 大字过线，不判违规', () => {
  const hits = audit({ color: '#949494', fontSize: '24px', fontWeight: '400' });
  assert.equal(hits.length, 0);
  assert.equal(ratioOf('#949494'), '3.03');
});

test('边界 2.85：#999999 24px 大字判违规，期望值走大字档 3.0', () => {
  const hits = audit({ color: '#999999', fontSize: '24px', fontWeight: '400' });
  assert.equal(hits.length, 1);

  const [hit] = hits;
  assert.equal(hit.zone, 'violation');
  assert.equal(hit.measured, '2.85');
  assert.equal(hit.expected, '3.0');
  assert.equal(ratioOf('#999999'), '2.85');
});

test('大字与字重分支：同一颜色 18.66px 时，700 走大字档不报、400 走正常档报', () => {
  const bold = audit({ color: '#949494', fontSize: '18.66px', fontWeight: '700' });
  assert.equal(bold.length, 0);

  const regular = audit({ color: '#949494', fontSize: '18.66px', fontWeight: '400' });
  assert.equal(regular.length, 1);
  assert.equal(regular[0].expected, '4.5');
  assert.equal(regular[0].measured, '3.03');
});

test('同一颜色分落两档：#8a8a8a 16px 报违规，24px 不报', () => {
  const normal = audit({ color: '#8a8a8a', fontSize: '16px' });
  assert.equal(normal.length, 1);
  assert.equal(normal[0].measured, '3.45');

  const large = audit({ color: '#8a8a8a', fontSize: '24px' });
  assert.equal(large.length, 0);
});

test('建议色：#777777 下调到 #767676，代回比值 4.54 且严格达标', () => {
  const hits = audit({ color: '#777777' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].suggestions.length, 1);

  const [suggestion] = hits[0].suggestions;
  assert.equal(suggestion.property, 'color');
  assert.equal(suggestion.from, '#777777');
  assert.equal(suggestion.to, '#767676');
  assert.equal(suggestion.ratio, '4.54');

  const replaced = contrastRatio(parseColor(suggestion.to), parseColor('#ffffff'));
  assert.ok(replaced >= config.rules['1.4.3'].thresholds.normalTextRatio);
});

test('待人工：背景是渐变时落 manual，四个字段仍齐且不计违规', () => {
  const hits = audit({ color: '#777777', bodyImage: 'linear-gradient(#ffffff, #eeeeee)' });
  assert.equal(hits.length, 1);

  const [hit] = hits;
  assert.equal(hit.zone, 'manual');
  assert.equal(hit.severity, null);
  assert.equal(hit.manualReason, 'BG_GRADIENT');
  assert.equal(hit.measured, '不可判定');
  assert.equal(hit.expected, '4.5');
  assert.ok(hit.locator.includes('｜'));
});

test('配置化：只改 rules.json 的 normalTextRatio，同一颜色不再违规', () => {
  const relaxed = JSON.parse(JSON.stringify(config));
  relaxed.rules['1.4.3'].thresholds.normalTextRatio = 3.0;

  const strict = audit({ color: '#777777' }, config);
  assert.equal(strict.length, 1);

  const loose = audit({ color: '#777777' }, relaxed);
  assert.equal(loose.length, 0);
});
