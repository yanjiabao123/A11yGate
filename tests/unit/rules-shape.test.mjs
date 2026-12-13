/**
 * 规则层形状契约（R-A11Y-04~13 的横切断言）。
 *
 * 为什么要这一个文件：规则可以写对，但少写一个字段就能让界面拿不到盒子、
 * 让裁决找不到目标 —— 这类缺陷在单条规则的用例里看不出来，只有全量扫一遍才露。
 * 本文件用一份手搓快照（不启浏览器）把十条规则一次跑过，逐条断言：
 *   四字段齐全（ruleId / locator / measured / expected）、有 path（界面与裁决都靠它）、
 *   区与档次合法、三区计数自洽。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { indexSnapshot } from '../../src/snapshot/locator.mjs';
import { createEngine, loadRulesConfig } from '../../src/rules/index.mjs';
import { dedupeHits } from '../../src/verdict/dedupe.mjs';

const WHITE = {
  display: 'block',
  visibility: 'visible',
  opacity: '1',
  color: 'rgb(51, 51, 51)',
  backgroundColor: 'rgba(0, 0, 0, 0)',
  backgroundImage: 'none',
  fontSize: '16px',
  fontWeight: '400',
  borderTopWidth: '0px',
  borderTopStyle: 'none',
  borderTopColor: 'rgba(0, 0, 0, 0)',
};

const node = (tag, extra = {}) => ({
  tag,
  text: '',
  attrs: {},
  style: { ...WHITE, ...(extra.style ?? {}) },
  children: [],
  ...extra,
});

const textNode = (tag, text, extra = {}) => node(tag, { text, ...extra });

/** 一份把十条规则都踩到的快照（根是 html）。 */
function fixture() {
  const nav = node('nav', { attrs: { 'aria-label': '主导航' } });
  for (let i = 1; i <= 21; i += 1) {
    nav.children.push(textNode('a', `栏目 ${i}`, { attrs: { href: `#c${i}` } }));
  }

  const main = node('main');
  main.children.push(textNode('h1', '标题一'));
  main.children.push(textNode('h3', '标题三（跳级）'));

  main.children.push(
    textNode('p', '这段灰字只有四点四八', {
      style: { color: 'rgb(119, 119, 119)' },
    }),
  );

  main.children.push(node('img', { attrs: { src: 'cover.png' }, style: { display: 'block' } }));

  main.children.push(
    node('input', {
      attrs: { type: 'text', id: 'phone', placeholder: '手机号', class: 'field error' },
      style: { borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'rgb(204, 204, 204)' },
    }),
  );

  main.children.push(
    node('div', { attrs: { role: 'button', onclick: 'go()' }, style: { display: 'block' } }),
  );

  main.children.push(
    textNode('a', '更多', { attrs: { href: '#more' } }),
  );

  return node('html', {
    attrs: { lang: 'zh-CN' },
    children: [node('head'), node('body', { children: [node('header', { children: [nav] }), main] })],
  });
}

const config = loadRulesConfig();

test('十条规则都注册且都能跑', () => {
  const engine = createEngine(config);
  assert.equal(engine.ruleIds.length, 10);
  const index = indexSnapshot(fixture());
  const hits = engine.evaluate(index.entries);
  assert.ok(hits.length >= 10, `至少要出十条命中，实际 ${hits.length}`);
});

test('每条命中四字段齐全，且带 path', () => {
  const engine = createEngine(config);
  const index = indexSnapshot(fixture());
  const hits = engine.evaluate(index.entries);
  for (const hit of hits) {
    assert.ok(hit.ruleId, `缺 ruleId：${JSON.stringify(hit).slice(0, 120)}`);
    assert.ok(hit.locator, `缺 locator：${hit.ruleId}`);
    assert.ok(hit.measured !== undefined && hit.measured !== null && hit.measured !== '', `缺 measured：${hit.ruleId}`);
    assert.ok(hit.expected !== undefined && hit.expected !== null && hit.expected !== '', `缺 expected：${hit.ruleId}`);
    assert.ok(typeof hit.path === 'string' && hit.path.length > 0, `${hit.ruleId} 缺 path —— 界面描边与裁决都会因此失效`);
  }
});

test('区只有三种，违规必须有档次，提示与待人工不带档次', () => {
  const engine = createEngine(config);
  const index = indexSnapshot(fixture());
  const hits = engine.evaluate(index.entries);
  for (const hit of hits) {
    assert.ok(['violation', 'hint', 'manual'].includes(hit.zone), `未知分区 ${hit.zone}`);
    if (hit.zone === 'violation') {
      assert.ok(['high', 'mid', 'low'].includes(hit.severity), `${hit.ruleId} 违规缺档次`);
    } else {
      assert.equal(hit.severity, null, `${hit.ruleId} 的 ${hit.zone} 不该带档次`);
    }
  }
});

test('十条准则各自都能被这份快照踩到', () => {
  const engine = createEngine(config);
  const index = indexSnapshot(fixture());
  const hits = engine.evaluate(index.entries);
  const seen = new Set(hits.map((hit) => hit.ruleId));
  const expected = ['1.1.1', '1.3.1', '1.4.3', '1.4.11', '2.1.1', '2.4.1', '2.4.4', '3.3.1', '3.3.2', '4.1.2'];
  const missing = expected.filter((id) => !seen.has(id));
  assert.deepEqual(missing, [], `这些准则没被踩到：${missing.join(' ')}`);
});

test('去重后仍满足三区计数自洽', () => {
  const engine = createEngine(config);
  const index = indexSnapshot(fixture());
  const { hits } = dedupeHits(engine.evaluate(index.entries));
  const zones = { violation: 0, hint: 0, manual: 0 };
  for (const hit of hits) zones[hit.zone] += 1;
  assert.equal(zones.violation + zones.hint + zones.manual, hits.length);
  assert.ok(zones.violation >= 1);
});

test('定位符幂等：同一快照跑两次集合完全相等', () => {
  const first = indexSnapshot(fixture()).entries.map((entry) => entry.locator);
  const second = indexSnapshot(fixture()).entries.map((entry) => entry.locator);
  assert.deepEqual(first, second);
  assert.equal(new Set(first).size, first.length, '定位符必须唯一');
});
