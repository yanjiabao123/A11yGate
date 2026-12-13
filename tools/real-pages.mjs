#!/usr/bin/env node
/**
 * 真实页抽查（存在性证据，不是指标层）。
 *
 * data/pages/web/ 里是三份线上页面的离线快照：抓取时把同源样式表内联进 <style>，
 * 之后审计全程离线（外部请求必须为 0）。这三页**不进召回/误报分母** ——
 * 它们没有盲标，只用来回答一个问题：工具在没见过的真页面上跑不跑得动、报不报得出东西。
 *
 * 用法：node tools/real-pages.mjs      → evidence/real-pages.json
 */

import { readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditTarget } from '../src/audit.mjs';
import { loadRulesConfig } from '../src/rules/index.mjs';
import { createSystemClock } from '../src/ports/clock.mjs';
import { createNetworkGuard } from '../src/ports/network-guard.mjs';
import { createPlaywrightPort } from '../src/ports/browser-port.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'pages', 'web');

const SOURCES = {
  W01: 'http://info.cern.ch/hypertext/WWW/TheProject.html（1991 年第一个网站，纯 HTML 无 CSS）',
  W02: 'https://www.iana.org/（IANA 首页，同源样式表已内联）',
  W03: 'https://www.iana.org/help/example-domains（IANA 帮助页，同源样式表已内联）',
};

const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });

const pages = [];

try {
  const files = readdirSync(DIR)
    .filter((name) => name.toLowerCase().endsWith('.html'))
    .sort();

  for (const file of files) {
    const id = file.replace(/\.html$/i, '');
    const result = await auditTarget({
      target: `data/pages/web/${file}`,
      port,
      clock,
      guard,
      config,
      withBoxes: false,
      phase: 'P4',
    });
    if (!result.ok) {
      pages.push({ id, ok: false, error: result.error });
      continue;
    }
    pages.push({
      id,
      ok: true,
      source: SOURCES[id] ?? '未登记来源',
      title: result.page.title,
      bytes: result.page.byteSize,
      elements: result.page.elementCount,
      auditMs: result.meta.auditMs,
      counts: result.counts,
      externalRequests: result.meta.requests.external,
      fileUnchanged: result.meta.fileUnchanged,
      findings: result.zones.violation.map((hit) => ({
        ruleId: hit.ruleId,
        severity: hit.severity,
        measured: hit.measured,
        expected: hit.expected,
        locator: hit.locator,
      })),
      hints: result.zones.hint.map((hit) => ({ ruleId: hit.ruleId, locator: hit.locator })),
      manual: result.zones.manual.map((hit) => ({ ruleId: hit.ruleId, reason: hit.manualReason })),
    });
  }
} finally {
  await port.close();
}

const total = pages.reduce(
  (sum, page) => {
    if (!page.ok) return sum;
    sum.violation += page.counts.violation;
    sum.hint += page.counts.hint;
    sum.manual += page.counts.manual;
    sum.items += page.counts.total;
    return sum;
  },
  { violation: 0, hint: 0, manual: 0, items: 0 },
);

const payload = {
  generatedAt: new Date().toISOString(),
  note:
    '真实页抽查：三份线上页面的离线快照，只证明工具在没见过的真页面上跑得动、报得出东西；' +
    '没有盲标，因此不进召回/误报分母，也不参与待人工率上限判定。',
  totals: total,
  manualRate: total.items ? total.manual / total.items : null,
  pages,
};

writeFileSync(join(ROOT, 'evidence', 'real-pages.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

const lines = ['真实页抽查（不进指标分母）'];
for (const page of pages) {
  if (!page.ok) {
    lines.push(`  ${page.id}  审计失败 ${page.error.code}`);
    continue;
  }
  lines.push(
    `  ${page.id}  ${page.elements} 元素 / ${Math.round(page.bytes / 1024)} KB / ${page.auditMs} ms　违规 ${page.counts.violation} · 提示 ${page.counts.hint} · 待人工 ${page.counts.manual}　外部请求 ${page.externalRequests}`,
  );
}
lines.push(`  合计：违规 ${total.violation} · 提示 ${total.hint} · 待人工 ${total.manual}（待人工率 ${(payload.manualRate * 100).toFixed(1)}%）`);
process.stdout.write(`${lines.join('\n')}\n`);
