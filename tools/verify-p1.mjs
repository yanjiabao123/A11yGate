#!/usr/bin/env node
// 独立验收脚本 · P1（由产品侧维护，执行方不许改）
// 用法：node tools/verify-p1.mjs
// 只读：不写 src/、不写 data/、不写 spec/，临时文件落在 os.tmpdir()

import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = (name, detail) => results.push({ ok: true, name, detail });
const fail = (name, detail) => results.push({ ok: false, name, detail });

function run(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function audit(pagePath) {
  const r = run(process.execPath, ['src/cli.mjs', pagePath, '--json']);
  const start = r.out.indexOf('{');
  if (start < 0) return null;
  try {
    return JSON.parse(r.out.slice(start));
  } catch {
    return null;
  }
}

// 1. 从清单解析每页预期三区计数
function expectedCounts() {
  const spec = readFileSync(join(ROOT, 'spec', '数据集与页面清单.md'), 'utf8');
  const map = new Map();
  for (const line of spec.split(/\r?\n/)) {
    const f = line.split('|').map((s) => s.trim());
    if (f.length < 9) continue;
    if (!/^P\d{2}$/.test(f[1])) continue;
    const num = (s) => Number((s.match(/^\d+/) ?? [''])[0]);
    const v = num(f[4]);
    const h = num(f[5]);
    const m = num(f[6]);
    if (Number.isFinite(v) && Number.isFinite(h) && Number.isFinite(m)) map.set(f[1], { v, h, m });
  }
  return map;
}

const exp = expectedCounts();
if (exp.size < 12) fail('清单可解析', `只解析出 ${exp.size} 页，期望 12 页`);
else pass('清单可解析', `${exp.size} 页`);

// 2. 逐页比对三区计数 + 幂等
const faultDir = join(ROOT, 'data', 'pages', 'fault');
const pages = existsSync(faultDir) ? readdirSync(faultDir).filter((f) => /^(P)?\d{2}\.html$/i.test(f)).sort() : [];
const seen = [];
for (const file of pages) {
  const id = 'P' + (file.match(/(\d{2})\.html$/i) ?? [,'00'])[1];
  const p = join('data', 'pages', 'fault', file);
  const a = audit(p);
  if (!a) {
    fail(`${id} 可审计`, 'CLI 无 JSON 输出');
    continue;
  }
  seen.push(id);
  const got = { v: a.counts?.violation, h: a.counts?.hint, m: a.counts?.manual };
  const want = exp.get(id);
  if (!want) {
    fail(`${id} 计数`, `清单里没有 ${id} 的预期行`);
  } else if (got.v === want.v && got.h === want.h && got.m === want.m) {
    pass(`${id} 计数`, `违规 ${got.v} / 提示 ${got.h} / 待人工 ${got.m}`);
  } else {
    fail(`${id} 计数`, `实际 ${got.v}/${got.h}/${got.m}，清单 ${want.v}/${want.h}/${want.m}`);
  }
  const b = audit(p);
  const same =
    b &&
    JSON.stringify(a.counts) === JSON.stringify(b.counts) &&
    JSON.stringify(a.zones?.violation?.map((z) => z.locator) ?? []) ===
      JSON.stringify(b.zones?.violation?.map((z) => z.locator) ?? []);
  same ? pass(`${id} 幂等`, '两次计数与定位符相同') : fail(`${id} 幂等`, '两次结果不一致');
}
const missing = [...exp.keys()].filter((k) => !seen.includes(k));
if (pages.length === 0) fail('故障页存在', 'data/pages/fault 下没有页面');
else if (missing.length) fail('故障页齐备', `缺 ${missing.join(' ')}`);
else pass('故障页齐备', `${pages.length} 页`);

// 3. 注册表收口
const probe = pages[0] ? audit(join('data', 'pages', 'fault', pages[0])) : null;
const reg = probe?.meta?.registry;
if (!reg) fail('注册表', 'meta.registry 缺失');
else if (reg.activeCount === 10 && reg.complete === true)
  pass('注册表 10/10', `active ${reg.activeCount} / planned ${reg.plannedCount}`);
else fail('注册表 10/10', `active ${reg.activeCount}/10，complete=${reg.complete}，缺 ${(reg.missing ?? []).join(' ')}`);

// 4. 规则目录无阈值字面量（先剥注释）
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
const rulesDir = join(ROOT, 'src', 'rules');
if (existsSync(rulesDir)) {
  const hits = [];
  for (const f of readdirSync(rulesDir).filter((n) => n.endsWith('.mjs'))) {
    const body = stripComments(readFileSync(join(rulesDir, f), 'utf8'));
    for (const [i, line] of body.split(/\r?\n/).entries()) {
      if (/\b(4\.5|3\.0|18\.66|24|700)\b/.test(line) && !/^\s*(import|export|const\s+\w+\s*=|let|await)/.test(line))
        hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 60)}`);
      else if (/\b(4\.5|3\.0|18\.66|24|700)\b/.test(line) && !line.includes('thresholds'))
        hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 60)}`);
    }
  }
  hits.length === 0
    ? pass('规则体内无阈值字面量', '剔除注释后命中 0 处')
    : fail('规则体内无阈值字面量', hits.slice(0, 5).join(' | '));
} else fail('规则目录', 'src/rules 不存在');

// 5. 规则用例不启浏览器
const testsDir = join(ROOT, 'tests');
let pw = [];
if (existsSync(testsDir)) {
  const walk = (d) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (n.name.endsWith('.mjs')) {
        const src = readFileSync(p, 'utf8');
        if (/playwright/i.test(src)) pw.push(p.replace(ROOT + '\\', ''));
      }
    }
  };
  walk(testsDir);
}
pw.length === 0 ? pass('逻辑层不依赖 playwright', '0 处') : fail('逻辑层不依赖 playwright', pw.join(' '));

// 6. 全量测试
const t = run(process.execPath, ['--test']);
const passN = Number((t.out.match(/^# pass (\d+)/m) ?? [])[1] ?? (t.out.match(/ℹ pass (\d+)/) ?? [])[1] ?? NaN);
const failN = Number((t.out.match(/^# fail (\d+)/m) ?? [])[1] ?? (t.out.match(/ℹ fail (\d+)/) ?? [])[1] ?? NaN);
const durMs = Number((t.out.match(/duration_ms ([\d.]+)/) ?? [])[1] ?? NaN);
if (t.code !== 0 || failN > 0) fail('node --test', `${passN} pass / ${failN} fail，退出码 ${t.code}`);
else pass('node --test', `${passN} pass / 0 fail / ${Math.round(durMs)} ms`);
if (Number.isFinite(durMs) && durMs > 10000) fail('测试时长 ≤10s', `${Math.round(durMs)} ms`);
else if (Number.isFinite(durMs)) pass('测试时长 ≤10s', `${Math.round(durMs)} ms`);

// 7. 去重（P11）
const p11 = join('data', 'pages', 'fault', 'P11.html');
if (existsSync(join(ROOT, p11))) {
  const a = audit(p11);
  const dups = a?.meta?.locatorDuplicates ?? [];
  const hit = (a?.zones?.violation ?? []).some((z) => Number(z.hitCount ?? z.evidence?.hitCount ?? 0) > 1);
  if (dups.length === 0 && hit) pass('P11 去重', '无重复定位符，且存在命中次数 >1 的条目');
  else fail('P11 去重', `重复定位符 ${dups.length} 条，命中次数字段 ${hit ? '有' : '无'}`);
} else fail('P11 去重', '缺 P11.html');

// 8. 顺序无关（P04 交换前两个 article）
const p04 = join(ROOT, 'data', 'pages', 'fault', 'P04.html');
if (existsSync(p04)) {
  const html = readFileSync(p04, 'utf8');
  const blocks = [...html.matchAll(/<article[\s\S]*?<\/article>/g)];
  if (blocks.length < 2) fail('P04 顺序无关', 'article 少于两个，无法做交换');
  else {
    const [a1, a2] = [blocks[0][0], blocks[1][0]];
    const swapped = html.replace(a1, '\u0000').replace(a2, a1).replace('\u0000', a2);
    const dir = mkdtempSync(join(tmpdir(), 'a11y-'));
    const tmp = join(dir, 'P04-swapped.html');
    writeFileSync(tmp, swapped, 'utf8');
    const base = audit(p04);
    const alt = audit(tmp);
    const same =
      base && alt && JSON.stringify(base.counts.bySeverity) === JSON.stringify(alt.counts.bySeverity);
    same
      ? pass('P04 顺序无关', `三档分布相同 ${JSON.stringify(base.counts.bySeverity)}`)
      : fail('P04 顺序无关', `交换后 ${JSON.stringify(alt?.counts?.bySeverity)} vs 原 ${JSON.stringify(base?.counts?.bySeverity)}`);
  }
} else fail('P04 顺序无关', '缺 P04.html');

// 汇总
const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
console.log(`\n${results.length - bad.length} 通过 / ${bad.length} 未通过`);
console.log(bad.length === 0 ? 'PASS' : 'FAIL');
process.exit(bad.length === 0 ? 0 : 1);
