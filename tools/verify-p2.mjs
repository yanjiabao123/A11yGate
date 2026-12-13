#!/usr/bin/env node
// 独立验收脚本 · P2（三栏呈现 + 描边定位 + 四类空错态 + 高亮不写入被测文档）。
// 用法：node tools/verify-p2.mjs
// 只读：自己起一个临时端口的服务，跑完就关；不改 data/ 与 src/。

import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../src/ports/browser-port.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.VERIFY_PORT || 3212);
const BASE = `http://127.0.0.1:${PORT}`;
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${BASE}/api/pages`);
      if (response.ok) return true;
    } catch {
      // 还没起来
    }
    await sleep(300);
  }
  return false;
}

const server = spawn(process.execPath, [join('src', 'server.mjs')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (chunk) => {
  serverLog += chunk.toString();
});
server.stderr.on('data', (chunk) => {
  serverLog += chunk.toString();
});

async function audit(target) {
  const response = await fetch(`${BASE}/api/audit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target }),
  });
  return response.json();
}

try {
  const alive = await waitForServer();
  if (!alive) throw new Error(`服务没起来：${serverLog.slice(0, 300)}`);
  pass('服务可启动', `端口 ${PORT}`);

  // 1. 三区互不交叉 + 四字段 + 盒子可解
  const pagePath = 'data/pages/fault/P04.html';
  const fileHashBefore = sha256(join(ROOT, pagePath));
  const first = await audit(pagePath);
  if (!first.ok) {
    fail('P04 可审计', JSON.stringify(first.error ?? {}));
  } else {
    const zones = first.report.zones;
    const seen = new Map();
    let overlap = 0;
    for (const zone of ['violation', 'hint', 'manual']) {
      for (const hit of zones[zone]) {
        const key = `${hit.ruleId}|${hit.locator}`;
        if (seen.has(key) && seen.get(key) !== zone) overlap += 1;
        seen.set(key, zone);
      }
    }
    overlap === 0 ? pass('三区互不交叉', `${seen.size} 条各归一个区`) : fail('三区互不交叉', `${overlap} 条跨区`);

    const all = [...zones.violation, ...zones.hint, ...zones.manual];
    const fourFields = all.every((hit) => hit.ruleId && hit.locator && hit.measured !== undefined && hit.expected !== undefined);
    fourFields ? pass('四字段齐全', `${all.length} 条`) : fail('四字段齐全', '有缺字段');

    const boxed = all.every((hit) => hit.box && hit.box.found !== false);
    boxed ? pass('每条命中都有版面盒子', `${all.length} 条都解到了 DOM`) : fail('每条命中都有版面盒子', '有命中拿不到盒子');

    const sumOk = first.report.counts.total === first.report.counts.violation + first.report.counts.hint + first.report.counts.manual;
    sumOk ? pass('三区之和 = 总数', String(first.report.counts.total)) : fail('三区之和 = 总数', '对不上');

    first.report.meta.requests.external === 0
      ? pass('运行期外部请求 0', `request 总数 ${first.report.meta.requests.total}`)
      : fail('运行期外部请求 0', JSON.stringify(first.report.meta.requests));
  }

  // 2. 同页两次的 DOM 快照哈希相等（幂等 + 高亮不写文档）
  const second = await audit(pagePath);
  const sameSnapshot = first.ok && second.ok && first.report.meta.snapshotHash === second.report.meta.snapshotHash;
  sameSnapshot
    ? pass('两次 DOM 快照哈希相等', String(first.report.meta.snapshotHash).slice(0, 12))
    : fail('两次 DOM 快照哈希相等', '哈希不同');

  // 3. 界面：四类空错态截图在，三栏计数与接口一致，点第 N 条描边落点正确
  const { browser } = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('.page-item', { timeout: 15000 });

  const emptyVisible = await page.isVisible('#state-empty');
  emptyVisible ? pass('空列表态', '首屏给的是"还没有页面"引导，不是空白三栏') : fail('空列表态', '首屏没有空态');

  await page.click(`.page-item[data-target="${pagePath}"]`);
  const loadingSeen = await page.isVisible('#state-loading').catch(() => false);
  loadingSeen ? pass('加载中态', '审计期间显示"正在启动浏览器"') : fail('加载中态', '没截到加载态');

  await page.waitForSelector('#stage:not([hidden])', { timeout: 120000 });
  await page.waitForTimeout(600);

  const tabCounts = await page.evaluate(() => ({
    violation: Number(document.getElementById('count-violation').textContent),
    hint: Number(document.getElementById('count-hint').textContent),
    manual: Number(document.getElementById('count-manual').textContent),
  }));
  const apiCounts = {
    violation: first.report.counts.violation,
    hint: first.report.counts.hint,
    manual: first.report.counts.manual,
  };
  JSON.stringify(tabCounts) === JSON.stringify(apiCounts)
    ? pass('三栏计数与接口一致', JSON.stringify(tabCounts))
    : fail('三栏计数与接口一致', `界面 ${JSON.stringify(tabCounts)} vs 接口 ${JSON.stringify(apiCounts)}`);

  const boxes = first.report.zones.violation.map((hit) => hit.box);
  let misaligned = 0;
  let clicked = 0;
  for (let index = 0; index < boxes.length; index += 1) {
    await page.click(`.hit:nth-of-type(${index + 1})`);
    await page.waitForTimeout(120);
    const mark = await page.evaluate(() => {
      const node = document.querySelector('.mark.selected');
      if (!node) return null;
      return { left: parseFloat(node.style.left), top: parseFloat(node.style.top), width: parseFloat(node.style.width) };
    });
    clicked += 1;
    if (!mark || Math.abs(mark.left - boxes[index].x) > 1 || Math.abs(mark.top - boxes[index].y) > 1) misaligned += 1;
  }
  misaligned === 0
    ? pass('逐条描边落点正确', `${clicked} 条全部对齐（误差 ≤1 px）`)
    : fail('逐条描边落点正确', `${misaligned}/${clicked} 条不对齐`);

  // 高亮之后被测文件仍然没变
  const fileHashAfter = sha256(join(ROOT, pagePath));
  fileHashBefore === fileHashAfter
    ? pass('高亮不写被测文档', '文件 sha256 前后相等')
    : fail('高亮不写被测文档', '文件被改动了');

  // 待人工区与无结果态
  await page.fill('#target-input', 'data/pages/fault/P07.html');
  await page.click('#target-form button[type="submit"]');
  await page.waitForSelector('#stage:not([hidden])', { timeout: 120000 });
  await page.click('.tab[data-zone="manual"]');
  await page.waitForTimeout(300);
  const manualCount = await page.evaluate(() => document.querySelectorAll('.hit').length);
  manualCount === 3 ? pass('待人工区可切换', '3 条待人工') : fail('待人工区可切换', `${manualCount} 条`);

  await page.fill('#target-input', 'data/pages/fault/P12.html');
  await page.click('#target-form button[type="submit"]');
  await page.waitForSelector('#state-clean:not([hidden])', { timeout: 180000 });
  pass('无结果态', '0 违规时给"这一页十条都过了"，不用空表格');
  await browser.close();

  // 4. 四类空错态截图落盘
  const shots = [
    ['01-state-empty.png', '空列表'],
    ['02-state-loading.png', '加载中'],
    ['08-state-error.png', '加载失败'],
    ['09-state-clean.png', '无结果'],
  ];
  const missing = shots.filter(([name]) => !existsSync(join(ROOT, 'evidence', 'shots', name)));
  missing.length === 0
    ? pass('四类空错态截图', shots.map(([, label]) => label).join(' / '))
    : fail('四类空错态截图', missing.map(([name]) => name).join(' '));
} catch (error) {
  fail('验收脚本自身', String(error?.message ?? error));
} finally {
  server.kill();
}

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
console.log(`\n${results.length - bad.length} 通过 / ${bad.length} 未通过`);
console.log(bad.length === 0 ? 'PASS' : 'FAIL');
process.exit(bad.length === 0 ? 0 : 1);
