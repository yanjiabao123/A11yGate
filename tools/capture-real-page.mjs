#!/usr/bin/env node
/**
 * 真实页一次性抓取（造数据用，不是运行期链路）。
 *
 * 目的：把线上页面渲染后的 DOM + 全部可读样式落成一份自包含 .html，
 * 之后审计全程离线（运行期外部请求必须为 0，这条红线不受本脚本影响）。
 *
 * 做法：
 *   1. Playwright 打开页面，等 load + 字体就绪；
 *   2. 遍历 document.styleSheets，把能读到的规则拼成一段 <style> 注入（外链 CSS 落进来）；
 *      读不到（跨域无 CORS）的表跳过并记数，不假装抓全了；
 *   3. 删掉 <script>，把 <img> 的 src 留下来（离线会裂图，但 alt 判定只看属性）；
 *   4. 写盘并打出字节数、样式表统计、元素数。
 *
 * 用法：node tools/capture-real-page.mjs <URL> <输出文件>
 * 纪律：只在造数据阶段联网跑一次；抓完的页面进 data/pages/web/，不进 metrics 的标注分母。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { launchBrowser } from '../src/ports/browser-port.mjs';

const url = process.argv[2];
const out = process.argv[3];
if (!url || !out) {
  process.stderr.write('用法：node tools/capture-real-page.mjs <URL> <输出文件>\n');
  process.exit(2);
}

const { browser } = await launchBrowser();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
});
const page = await context.newPage();

try {
  await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  await page.waitForTimeout(1500);

  const stats = await page.evaluate(() => {
    const chunks = [];
    let sheets = 0;
    let unreadable = 0;
    for (const sheet of Array.from(document.styleSheets)) {
      sheets += 1;
      let rules = null;
      try {
        rules = sheet.cssRules;
      } catch {
        unreadable += 1;
        continue;
      }
      if (!rules) continue;
      for (const rule of Array.from(rules)) chunks.push(rule.cssText);
    }
    const injected = document.createElement('style');
    injected.setAttribute('data-captured', 'inlined');
    injected.textContent = chunks.join('\n');
    document.head.appendChild(injected);

    for (const script of Array.from(document.querySelectorAll('script'))) script.remove();
    for (const link of Array.from(document.querySelectorAll('link[rel="stylesheet"]'))) link.remove();

    return {
      sheets,
      unreadable,
      rules: chunks.length,
      elements: document.querySelectorAll('*').length,
      title: document.title,
    };
  });

  const html = await page.content();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, 'utf8');

  process.stdout.write(
    `抓取完成：${url}\n  标题：${stats.title}\n  样式表 ${stats.sheets} 个（读不到 ${stats.unreadable} 个）· 内联规则 ${stats.rules} 条\n  元素 ${stats.elements} 个 · 落盘 ${html.length} 字符 → ${out}\n`,
  );
} finally {
  await browser.close();
}
