/**
 * 审计流水线（R-A11Y-01~16 的装配层）。
 *
 * 一个函数一条链：采集 → 定位符 → 十条规则 → 版面盒子 → 去重 → 结果模型。
 * CLI、HTTP 服务、补丁裁决器都调这里，保证"同一个页面，谁跑都是同一份结果"。
 * 本模块不关端口：端口的生命周期由调用方管（裁决要在同一页上先跑基线再跑副本）。
 */

import { collectPage, ERROR_MESSAGES } from './collect/collector.mjs';
import { indexSnapshot } from './snapshot/locator.mjs';
import { createEngine, describeRegistry } from './rules/index.mjs';
import { dedupeHits } from './verdict/dedupe.mjs';
import { emptySeverityCounts, SEVERITY_ORDER } from './verdict/severity.mjs';

export const SCHEMA = 'a11ygate.result/1';
export const ZONES = ['violation', 'hint', 'manual'];
const REQUIRED_FIELDS = ['ruleId', 'locator', 'measured', 'expected'];

/**
 * 给命中挂版面盒子（R-A11Y-15 描边用）。假快照端口没有活 DOM，直接跳过，不伪造坐标。
 * 同一 path 只问一次；盒子按 path 回填到每条命中上。
 */
export async function attachBoxes(port, hits) {
  if (!port?.canLocate || hits.length === 0) return;
  const paths = [...new Set(hits.map((hit) => hit.path).filter(Boolean))];
  let boxes = [];
  try {
    boxes = await port.locatePaths(paths);
  } catch {
    return;
  }
  const byPath = new Map(boxes.map((box) => [box.path, box]));
  for (const hit of hits) {
    const box = byPath.get(hit.path);
    if (box) hit.box = { x: box.x, y: box.y, width: box.width, height: box.height, found: box.found };
  }
}

/** 结果模型装配：三区互斥、四字段齐全、三档求和自校验。 */
export function assemble({ collected, index, hits, config, port, dedupeStats, phase = 'P1' }) {
  const zones = { violation: [], hint: [], manual: [] };
  for (const hit of hits) {
    if (!ZONES.includes(hit.zone)) throw new Error(`未知分区：${hit.zone}`);
    zones[hit.zone].push(hit);
  }

  const bySeverity = emptySeverityCounts();
  for (const hit of zones.violation) {
    if (!SEVERITY_ORDER.includes(hit.severity)) throw new Error(`违规缺档次：${hit.ruleId}`);
    bySeverity[hit.severity] += 1;
  }

  const missingFields = [];
  for (const hit of hits) {
    const missing = REQUIRED_FIELDS.filter(
      (field) => hit[field] === undefined || hit[field] === null || hit[field] === '',
    );
    if (missing.length) missingFields.push({ locator: hit.locator, missing });
  }

  return {
    schema: SCHEMA,
    phase,
    ok: true,
    page: {
      target: collected.meta.target,
      url: collected.meta.url,
      title: collected.meta.title,
      lang: collected.meta.lang,
      byteSize: collected.meta.byteSize,
      elementCount: collected.meta.elementCount,
      documentHeight: collected.snapshot?.documentHeight ?? null,
      documentWidth: collected.snapshot?.documentWidth ?? null,
    },
    meta: {
      browser: port.kind,
      coldStartMs: collected.meta.coldStartMs ?? null,
      auditMs: collected.meta.auditMs,
      registry: describeRegistry(config),
      fileSha256Before: collected.meta.fileSha256Before,
      fileSha256After: collected.meta.fileSha256After,
      fileUnchanged: collected.meta.fileUnchanged,
      snapshotHash: collected.meta.snapshotHash ?? null,
      sizeLimitBytes: collected.meta.sizeLimitBytes,
      sizeLimitExceeded: collected.meta.sizeLimitExceeded,
      requests: collected.requests,
      locatorDuplicates: index.duplicates,
      dedupe: dedupeStats ?? null,
      fieldCompleteness: missingFields.length === 0,
    },
    counts: {
      violation: zones.violation.length,
      hint: zones.hint.length,
      manual: zones.manual.length,
      total: hits.length,
      bySeverity,
    },
    zones,
    missingFields,
  };
}

/**
 * 跑一次完整审计。
 * @returns {Promise<object>} 成功时是结果模型（ok:true）；失败时 { ok:false, error:{code,message,detail} }
 */
export async function auditTarget({ target, port, clock, guard, config, withBoxes = true, phase = 'P1' }) {
  let collected;
  try {
    collected = await collectPage({ target, port, clock, guard, config });
  } catch (error) {
    collected = {
      ok: false,
      code: 'PAGE_LOAD_FAILED',
      message: ERROR_MESSAGES.PAGE_LOAD_FAILED,
      detail: String(error?.message ?? error),
    };
  }

  if (!collected.ok) {
    return {
      schema: SCHEMA,
      phase,
      ok: false,
      error: { code: collected.code, message: collected.message, detail: collected.detail ?? '' },
    };
  }

  const index = indexSnapshot(collected.snapshot.root);
  const engine = createEngine(config);
  const rawHits = engine.evaluate(index.entries);
  if (withBoxes) await attachBoxes(port, rawHits);
  const { hits, stats } = dedupeHits(rawHits);
  return assemble({ collected, index, hits, config, port, dedupeStats: stats, phase });
}

/**
 * 用一份已有快照跑十条规则（裁决器的副本审计、离线回放都走这条，不再二次渲染）。
 * meta 由调用方给（通常是基线那份的拷贝），只影响报告页眉，不影响判定。
 */
export function auditSnapshot({ snapshot, config, port, meta, requests, withBoxes = false }) {
  const index = indexSnapshot(snapshot.root);
  const engine = createEngine(config);
  const rawHits = engine.evaluate(index.entries);
  const { hits, stats } = dedupeHits(rawHits);
  return assemble({
    collected: { snapshot, meta, requests },
    index,
    hits,
    config,
    port,
    dedupeStats: stats,
    withBoxes,
  });
}

/**
 * 把一次审计压成"违规集合"，供裁决与回归对比逐条比对。
 * 键 = 准则号 + 定位符；值里带三档与实测值，便于报告写"实测 4.48"。
 */
export function violationSet(result) {
  const map = new Map();
  for (const hit of result?.zones?.violation ?? []) {
    map.set(`${hit.ruleId}|${hit.locator}`, {
      ruleId: hit.ruleId,
      locator: hit.locator,
      severity: hit.severity,
      measured: hit.measured,
      expected: hit.expected,
      box: hit.box ?? null,
    });
  }
  return map;
}
