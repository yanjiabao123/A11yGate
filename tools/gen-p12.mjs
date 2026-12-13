#!/usr/bin/env node
/**
 * P12 巨型页生成器（清单第四节规矩 3：P12 用脚本生成，不手写）。
 *
 * 用途：验体积上限（4 MB 整接受、4 MB + 1 字节拒绝）与边界页 ≤2 s（分档判据见 spec/变更申请-02.md）。
 * 埋点：无。全页 0 违规 0 提示 0 待人工 —— 唯一被判的是"性能与体积"。
 *
 * 生成纪律：
 *   1. 标题从 h1 起，其后全是 h2，不制造层级下降；
 *   2. 正文一律 #333333 on #ffffff（比值约 12.6，远离阈值）；
 *   3. 不放 img / input / a / svg，避免误触 1.1.1、1.4.11、2.4.1、3.3.2、4.1.2；
 *   4. 目标字节数由参数给定，默认 3 900 000（4 MB 以内，留边界余量）。
 *
 * 用法：node tools/gen-p12.mjs [目标字节数] [输出路径]
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targetBytes = Number(process.argv[2] ?? 3_900_000);
const outPath = resolve(ROOT, process.argv[3] ?? 'data/pages/fault/P12.html');

const SECTIONS = 200;
const BLOCKS_PER_SECTION = 100;
const TEXT_BLOCKS = 5;

const head = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>课程资料总览 · 巨型页</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #ffffff;
    color: #1a1a1a;
    font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
    font-size: 16px;
    line-height: 1.6;
  }
  .site-header { padding: 16px 32px; background: #1f3b57; }
  .site-header .brand { color: #ffffff; font-size: 20px; font-weight: 700; }
  main { padding: 24px 32px; }
  h1 { margin: 0 0 12px; font-size: 26px; }
  h2 { margin: 24px 0 8px; font-size: 18px; color: #1a1a1a; }
  .row { padding: 2px 0; color: #333333; }
  .row .meta { color: #333333; }
  footer { padding: 20px 32px; background: #eef2f7; color: #3d4852; }
</style>
</head>
<body>
<header class="site-header"><span class="brand">示例站 · 资料总览</span></header>
<main>
<h1>全部课程资料</h1>
<p>本页用于验证两个非功能指标：体积上限与单页审计耗时。全页没有任何埋点。</p>
`;

const foot = `</main>
<footer><p>巨型页由 tools/gen-p12.mjs 生成，不手写，不提交外部资源。</p></footer>
</body>
</html>
`;

const parts = [head];
for (let s = 1; s <= SECTIONS; s += 1) {
  parts.push(`<section class="sec" id="sec-${s}">\n<h2>第 ${s} 组资料</h2>\n`);
  for (let b = 1; b <= BLOCKS_PER_SECTION; b += 1) {
    const id = `s${String(s).padStart(3, '0')}-b${String(b).padStart(3, '0')}`;
    if (b <= TEXT_BLOCKS) {
      parts.push(
        `<div class="row" id="${id}"><span class="meta">第 ${s} 组第 ${b} 条：资料编号 ${id}，正文颜色与背景对比充足，不构成任何违规。</span></div>\n`,
      );
    } else {
      parts.push(
        `<div class="row" id="${id}" data-group="${s}" data-index="${b}" data-kind="filler" data-note="填充节点，只为把元素数与体积推到上限">第 ${s} 组第 ${b} 条占位</div>\n`,
      );
    }
  }
  parts.push('</section>\n');
}
parts.push(foot);

let html = parts.join('');

// 补白按「字节」算，不按字符算：正文含中文，一个汉字 3 字节，按 length 补会超上限。
let bytes = Buffer.byteLength(html, 'utf8');
if (bytes < targetBytes) {
  const overhead = Buffer.byteLength('\n<!--  -->\n', 'utf8');
  const padLength = Math.max(0, targetBytes - bytes - overhead);
  html = html.replace('<footer><p>', `\n<!-- ${'p'.repeat(padLength)} -->\n<footer><p>`);
  bytes = Buffer.byteLength(html, 'utf8');
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, 'utf8');

bytes = Buffer.byteLength(html, 'utf8');
process.stdout.write(
  `P12 已生成：${outPath}\n  字节数 ${bytes}（上限 4194304，余量 ${4194304 - bytes}）\n  元素数约为 ${SECTIONS * (BLOCKS_PER_SECTION + 1) + 8}\n`,
);
