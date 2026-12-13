#!/usr/bin/env node
/**
 * 界面取证：把四类空错态与三栏结果各截一张，存进 evidence/shots/。
 *
 * 用法（先起服务）：node src/server.mjs  →  另开一个终端 node tools/capture-shots.mjs [基址]
 * 纪律：本脚本只点界面、只读截图，不改 data/ 与 src/。截图文件名带状态，便于直接引用。
 */

import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../src/ports/browser-port.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] ?? 'http://127.0.0.1:3200';
const OUT = join(ROOT, 'evidence', 'shots');

mkdirSync(OUT, { recursive: true });

const { browser } = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

const shot = async (name) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  process.stdout.write(`shot ${name}.png\n`);
};

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForSelector('.page-item', { timeout: 15000 });
await shot('01-state-empty');

// 加载中：点完立刻截，趁"正在启动浏览器"还在
await page.click('.page-item[data-target="data/pages/fault/P04.html"]');
await shot('02-state-loading');

await page.waitForSelector('#stage:not([hidden])', { timeout: 120000 });
await page.waitForTimeout(600);
await shot('03-violations');

// 缩到 50% 看整页：描边仍是 2 px，坐标按比例换算
await page.click('[data-zoom="0.5"]');
await page.waitForTimeout(500);
await shot('03b-fit-50');
await page.click('[data-zoom="1"]');
await page.waitForTimeout(400);

// 点第一条违规：页面滚到元素并描边
await page.click('.hit');
await page.waitForTimeout(700);
await shot('04-highlight-violation');

// 待人工区
await page.click('.tab[data-zone="manual"]');
await page.waitForTimeout(400);
await shot('05-zone-manual');

// 提示区（换一页：P02 有一条提示）
await page.fill('#target-input', 'data/pages/fault/P02.html');
await page.click('#target-form button[type="submit"]');
await page.waitForSelector('#stage:not([hidden])', { timeout: 120000 });
await page.waitForTimeout(500);
await page.click('.tab[data-zone="hint"]');
await page.waitForTimeout(400);
await shot('06-zone-hint');

// 裁决：p04 应当被拒，原因指向 3.3.2
await page.fill('#target-input', 'data/pages/fault/P03.html');
await page.click('#target-form button[type="submit"]');
await page.waitForSelector('#stage:not([hidden])', { timeout: 120000 });
await page.selectOption('#patch-select', 'p04');
await page.click('#btn-patch');
await page.waitForFunction(() => {
  const box = document.getElementById('verdict');
  return box && !box.hidden && box.textContent.includes('裁决');
}, { timeout: 120000 });
await page.waitForTimeout(400);
await shot('07-verdict-reject');

// 加载失败：给一个不存在的路径
await page.fill('#target-input', 'data/pages/fault/P99.html');
await page.click('#target-form button[type="submit"]');
await page.waitForSelector('#state-error:not([hidden])', { timeout: 60000 });
await page.waitForTimeout(300);
await shot('08-state-error');

// 无结果态：P12 是 0 违规 0 提示 0 待人工
await page.fill('#target-input', 'data/pages/fault/P12.html');
await page.click('#target-form button[type="submit"]');
await page.waitForSelector('#state-clean:not([hidden])', { timeout: 180000 });
await page.waitForTimeout(300);
await shot('09-state-clean');

await browser.close();
process.stdout.write(`截图落在 ${OUT}\n`);
