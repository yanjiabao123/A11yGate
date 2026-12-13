/**
 * 接入层契约（R-A11Y-01 / 02）：四类错误码、体积边界、只读复算、快照哈希。
 *
 * 这一层的判定全在 collector 里，和浏览器无关 —— 端口用假快照替掉，
 * 所以在 CI 上跑不需要 Chromium，也不需要联网。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collectPage } from '../../src/collect/collector.mjs';
import { createSystemClock } from '../../src/ports/clock.mjs';
import { createNetworkGuard } from '../../src/ports/network-guard.mjs';
import { createSnapshotPort } from '../../src/ports/browser-port.mjs';
import { loadRulesConfig } from '../../src/rules/index.mjs';

const dir = mkdtempSync(join(tmpdir(), 'a11y-collector-'));

const snapshot = {
  url: 'file:///fake.html',
  title: '假快照',
  lang: 'zh-CN',
  elementCount: 3,
  documentHeight: 600,
  documentWidth: 1280,
  root: { tag: 'html', text: '', attrs: {}, style: {}, children: [] },
};

const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createSnapshotPort(snapshot);

function makeFile(name, bytes) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
}

test('路径不存在 → PAGE_LOAD_FAILED', async () => {
  const result = await collectPage({ target: join(dir, 'nope.html'), port, clock, guard, config });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PAGE_LOAD_FAILED');
  assert.ok(result.message.length > 0, '错误码必须配一句人话');
});

test('0 字节 → PAGE_EMPTY', async () => {
  const path = makeFile('empty.html', '');
  const result = await collectPage({ target: path, port, clock, guard, config });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PAGE_EMPTY');
});

test('非 UTF-8 → PAGE_ENCODING', async () => {
  const path = makeFile('gbk.html', Buffer.from([0xd6, 0xd0, 0xce, 0xc4])); // GBK 的「中文」，不是合法 UTF-8
  const result = await collectPage({ target: path, port, clock, guard, config });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PAGE_ENCODING');
});

test('超过体积上限 → 记 sizeLimitExceeded，不静默放过', async () => {
  const path = makeFile('big.html', `<html><body>${'x'.repeat(200)}</body></html>`);
  const tight = { ...config, audit: { ...config.audit, htmlMaxBytes: 64 } };
  const result = await collectPage({ target: path, port, clock, guard, config: tight });
  assert.equal(result.ok, true);
  assert.equal(result.meta.sizeLimitExceeded, true);
  assert.equal(result.meta.sizeLimitBytes, 64);
});

test('非回环地址直接拒，不进浏览器', async () => {
  const result = await collectPage({
    target: 'https://example.com/index.html',
    port,
    clock,
    guard,
    config,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PAGE_LOAD_FAILED');
});

test('正常一页：只读复算相等，快照哈希落进 meta', async () => {
  const path = makeFile('ok.html', '<html lang="zh-CN"><body><p>正文</p></body></html>');
  const result = await collectPage({ target: path, port, clock, guard, config });
  assert.equal(result.ok, true);
  assert.equal(result.meta.fileUnchanged, true);
  assert.equal(result.meta.fileSha256Before, result.meta.fileSha256After);
  assert.match(result.meta.snapshotHash, /^[0-9a-f]{64}$/);
  assert.equal(result.meta.elementCount, 3);
});
