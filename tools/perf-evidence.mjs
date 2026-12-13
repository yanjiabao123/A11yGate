/**
 * 性能证据落盘：每次 metrics / verify-p4 跑完，把逐页实测写进 evidence/perf.json。
 *
 * 为什么单独一个文件：之前文档里引的 652–710 ms 出处写的是 metrics.json，
 * 但那个文件里根本没有性能字段，数字追不到源头（组员复跑时发现的）。
 * 从这次起，性能数字只认 perf.json：哪台机器、哪个浏览器、每页多少毫秒、
 * 按哪档判据判的，都在里面。换一台机器重跑，文件就换成那台机器的数，
 * 文档里引用时必须连机器一起说，不许只报一个好看的区间。
 *
 * 分档判据（spec/变更申请-02.md）：常规页 ≤800 ms；
 * 元素数达到 boundaryElementThreshold 的边界页（如 P12）≤2 s。
 * 阈值从 rules.json 的 audit.perf 读，不在这里写死。
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, platform, arch, release, totalmem } from 'node:os';

/** 一页该按哪档判：元素数到阈值算边界页，其余算常规页。 */
export function perfBudgetFor(elementCount, config) {
  const perf = config.audit.perf;
  const boundary = elementCount >= perf.boundaryElementThreshold;
  return {
    tier: boundary ? 'boundary' : 'regular',
    budgetMs: boundary ? perf.boundaryPageMs : perf.regularPageMs,
  };
}

/**
 * 把逐页实测写进 evidence/perf.json。
 * @param {string} root 项目根目录
 * @param {object} input
 * @param {string} input.source 哪条命令跑出来的，如 'tools/metrics.mjs'
 * @param {string|null} input.browserName 实际启动的浏览器（自带 Chromium / 系统 Edge / 系统 Chrome）
 * @param {Array<{page:string, auditMs:number, elementCount:number, byteSize:number}>} input.pages
 * @param {Array<{id:string, ms:number}>} [input.adjudications] 裁决耗时（metrics 有，verify-p4 没有）
 * @param {object} input.config rules.json 配置
 * @returns {object} 写出的对象
 */
export function writePerfEvidence(root, { source, browserName, pages, adjudications, config }) {
  const rows = pages.map((row) => {
    const { tier, budgetMs } = perfBudgetFor(row.elementCount, config);
    return {
      page: row.page,
      tier,
      elementCount: row.elementCount,
      byteSize: row.byteSize,
      auditMs: row.auditMs,
      budgetMs,
      withinBudget: row.auditMs <= budgetMs,
    };
  });
  const regular = rows.filter((row) => row.tier === 'regular');
  const boundary = rows.filter((row) => row.tier === 'boundary');
  const range = (list) =>
    list.length
      ? { minMs: Math.min(...list.map((row) => row.auditMs)), maxMs: Math.max(...list.map((row) => row.auditMs)) }
      : null;

  const evidence = {
    generatedAt: new Date().toISOString(),
    source,
    machine: {
      platform: platform(),
      osRelease: release(),
      arch: arch(),
      cpu: cpus()[0]?.model ?? 'unknown',
      cpuCount: cpus().length,
      totalMemGB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
      node: process.version,
      browser: browserName ?? 'unknown',
    },
    criterion: {
      regularPageMs: config.audit.perf.regularPageMs,
      boundaryPageMs: config.audit.perf.boundaryPageMs,
      boundaryElementThreshold: config.audit.perf.boundaryElementThreshold,
      note: '常规页与边界页分档判，理由见 spec/变更申请-02.md。auditMs 不含浏览器启动（预启动在计时外）。',
    },
    summary: {
      regular: range(regular),
      boundary: range(boundary),
      allWithinBudget: rows.every((row) => row.withinBudget),
    },
    pages: rows,
  };
  if (adjudications?.length) {
    evidence.adjudications = adjudications;
    evidence.summary.adjudication = {
      minMs: Math.min(...adjudications.map((item) => item.ms)),
      maxMs: Math.max(...adjudications.map((item) => item.ms)),
    };
  }

  mkdirSync(join(root, 'evidence'), { recursive: true });
  writeFileSync(join(root, 'evidence', 'perf.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  return evidence;
}
