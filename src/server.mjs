/**
 * 界面服务（R-A11Y-15 的宿主）：静态页 + 四个接口。
 *
 *   GET  /                三栏界面
 *   GET  /api/pages       数据集清单（故障 / 合规 / 真实）
 *   POST /api/audit       审计一页 → 结果模型（含每条命中的版面盒子）
 *   POST /api/patch       裁决一版补丁 → 裁决模型
 *   POST /api/export      导出 JSON / Markdown / 回归对比（回内容，前端存盘）
 *   POST /api/upload      导入一份本地 .html 到临时目录再审计（原文件不读不写）
 *   GET  /raw?target=…    把被测页交给 iframe 渲染（同源，才能描边）
 *
 * 并发口径：一个浏览器实例，请求排队（enqueue）。演示场景一次只审一页，
 * 排队比并发池简单，也不会把单页耗时的实测搅乱。
 */

import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative, resolve } from 'node:path';

import { auditTarget, SCHEMA } from './audit.mjs';
import { createSystemClock } from './ports/clock.mjs';
import { createNetworkGuard } from './ports/network-guard.mjs';
import { createPlaywrightPort } from './ports/browser-port.mjs';
import { loadRulesConfig } from './rules/index.mjs';
import { adjudicatePatch, loadPatch } from './verdict/patch.mjs';
import { renderMarkdown } from './report/markdown.mjs';
import { compareReports, formatRegression } from './report/regress.mjs';

const ROOT = resolve(join(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '..'));
const UI_DIR = join(ROOT, 'src', 'ui');
const DATA_DIR = join(ROOT, 'data');
const PATCH_DIR = join(ROOT, 'data', 'patches');
const PORT = Number(process.env.PORT || 3200);

const config = loadRulesConfig();
const clock = createSystemClock();
const guard = createNetworkGuard();
const port = createPlaywrightPort({ config, guard });

// 请求排队：同一时刻只跑一次浏览器操作。
let chain = Promise.resolve();
function enqueue(task) {
  const next = chain.then(task, task);
  chain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req, limitBytes = 8 * 1024 * 1024) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        rejectPromise(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolvePromise(Buffer.concat(chunks)));
    req.on('error', rejectPromise);
  });
}

/** 只允许审计工作区内的文件，避免界面变成任意文件读取器。 */
function insideWorkdir(target) {
  const abs = resolve(target);
  const rel = relative(ROOT, abs);
  return rel && !rel.startsWith('..') && !rel.includes(':');
}

function listPages() {
  const groups = [
    { key: 'fault', label: '故障页（规则自证）', dir: 'fault' },
    { key: 'clean', label: '合规页（误报基线）', dir: 'clean' },
    { key: 'real', label: '真实页快照（泛化证据）', dir: 'real' },
  ];
  const out = [];
  for (const group of groups) {
    const dir = join(DATA_DIR, 'pages', group.dir);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.html'))
      .sort();
    out.push({
      key: group.key,
      label: group.label,
      pages: files.map((name) => ({
        id: name.replace(/\.html$/i, ''),
        path: `data/pages/${group.dir}/${name}`,
        size: statSync(join(dir, name)).size,
      })),
    });
  }
  const patches = existsSync(PATCH_DIR)
    ? readdirSync(PATCH_DIR)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => {
          const raw = JSON.parse(readFileSync(join(PATCH_DIR, name), 'utf8'));
          return { id: name.replace(/\.json$/, ''), page: raw.page ?? null, kind: raw.kind ?? null };
        })
    : [];
  return { groups: out, patches };
}

async function handleAudit(body) {
  const target = String(body.target ?? '').trim();
  if (!target) return { status: 400, payload: { ok: false, error: { code: 'NO_TARGET', message: '缺少 target' } } };
  if (!/^https?:\/\//i.test(target) && !insideWorkdir(target)) {
    return { status: 400, payload: { ok: false, error: { code: 'OUT_OF_SCOPE', message: '只审计工作区内的页面' } } };
  }
  const result = await auditTarget({ target, port, clock, guard, config, withBoxes: true, phase: 'P2' });
  if (!result.ok) return { status: 200, payload: { ok: false, error: result.error } };
  let regression = null;
  if (body.baseline) {
    regression = compareReports(body.baseline, result);
    result.regression = regression;
    result.regressionText = formatRegression(regression);
  }
  return { status: 200, payload: { ok: true, report: result } };
}

async function handlePatch(body) {
  const target = String(body.target ?? '').trim();
  const patchId = String(body.patchId ?? '').trim();
  const patchFile = join(PATCH_DIR, `${patchId}.json`);
  if (!existsSync(patchFile)) {
    return { status: 400, payload: { ok: false, error: { code: 'NO_PATCH', message: `找不到补丁 ${patchId}` } } };
  }
  const result = await adjudicatePatch({
    target,
    patch: loadPatch(patchFile),
    port,
    clock,
    guard,
    config,
  });
  return { status: result.ok ? 200 : 500, payload: result };
}

function handleExport(body) {
  const report = body.report;
  if (!report || report.schema !== SCHEMA) {
    return { status: 400, payload: { ok: false, error: { code: 'NO_REPORT', message: '没有可导出的结果' } } };
  }
  const stem = basename(String(report.page?.target ?? 'page'), extname(String(report.page?.target ?? 'page')));
  const regression = body.baseline ? compareReports(body.baseline, report) : null;
  return {
    status: 200,
    payload: {
      ok: true,
      json: { name: `${stem}.report.json`, content: `${JSON.stringify(report, null, 2)}\n` },
      markdown: { name: `${stem}.report.md`, content: renderMarkdown(report, { regression }) },
    },
  };
}

async function handleUpload(req) {
  const name = decodeURIComponent(String(req.headers['x-filename'] ?? 'imported.html'));
  const bytes = await readBody(req);
  const dir = mkdtempSync(join(tmpdir(), 'a11ygate-import-'));
  const filePath = join(dir, basename(name) || 'imported.html');
  writeFileSync(filePath, bytes);
  const result = await auditTarget({ target: filePath, port, clock, guard, config, withBoxes: true, phase: 'P2' });
  if (result.ok) result.page.imported = true;
  return { status: 200, payload: result };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  try {
    if (req.method === 'GET' && url.pathname === '/api/pages') {
      return send(res, 200, JSON.stringify(listPages()));
    }

    if (req.method === 'GET' && url.pathname === '/raw') {
      const target = url.searchParams.get('target') ?? '';
      if (!target || !insideWorkdir(target)) return send(res, 403, 'forbidden', 'text/plain; charset=utf-8');
      const filePath = resolve(target);
      if (!existsSync(filePath)) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      return send(res, 200, readFileSync(filePath), MIME[extname(filePath)] ?? 'text/html; charset=utf-8');
    }

    if (req.method === 'POST' && url.pathname === '/api/upload') {
      const outcome = await enqueue(() => handleUpload(req));
      return send(res, outcome.status, JSON.stringify(outcome.payload));
    }

    if (req.method === 'POST') {
      const raw = await readBody(req);
      let body = {};
      try {
        body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
      } catch {
        return send(res, 400, JSON.stringify({ ok: false, error: { code: 'BAD_JSON', message: '请求体不是 JSON' } }));
      }

      if (url.pathname === '/api/audit') {
        const outcome = await enqueue(() => handleAudit(body));
        return send(res, outcome.status, JSON.stringify(outcome.payload));
      }
      if (url.pathname === '/api/patch') {
        const outcome = await enqueue(() => handlePatch(body));
        return send(res, outcome.status, JSON.stringify(outcome.payload));
      }
      if (url.pathname === '/api/export') {
        const outcome = handleExport(body);
        return send(res, outcome.status, JSON.stringify(outcome.payload));
      }
      return send(res, 404, JSON.stringify({ ok: false, error: { code: 'NO_ROUTE', message: url.pathname } }));
    }

    // 静态资源
    const rel = url.pathname === '/' ? '/index.html' : url.pathname;
    const filePath = join(UI_DIR, rel.replace(/^\/+/, ''));
    if (!filePath.startsWith(UI_DIR)) return send(res, 403, 'forbidden', 'text/plain; charset=utf-8');
    if (!existsSync(filePath)) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
    return send(res, 200, readFileSync(filePath), MIME[extname(filePath)] ?? 'application/octet-stream');
  } catch (error) {
    return send(res, 500, JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: String(error?.message ?? error) } }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`A11yGate 界面：http://127.0.0.1:${PORT}\n`);
});

async function shutdown() {
  await port.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
