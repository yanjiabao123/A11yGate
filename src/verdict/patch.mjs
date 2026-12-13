/**
 * 候选补丁的规则裁决（R-A11Y-17）。
 *
 * 判据三条，全部满足才接受：
 *   1. 目标违规全部消失（TARGET_REMAINS：没消失，或定位符在副本上找不到）；
 *   2. 新引入违规 = 0（NEW_VIOLATION：副本上出现了基线里没有的「准则号 + 定位符」）；
 *   3. 其余违规集合与基线完全相等（SET_CHANGED：没被补丁指向的那几条，有的消失了）。
 *
 * 为什么全量重跑、不做"受影响规则"剪枝：改一个颜色会同时落在 1.4.3 与 1.4.11，删一个
 * aria-label 会同时落在 3.3.2 与 4.1.2，"受影响"这个集合在补丁应用前圈不准。全量重跑
 * 常规页一百多毫秒，换的是判据不含歧义。
 *
 * 只允许改属性值与样式声明；增删节点、换标签、改嵌套一律拒（STRUCTURE_CHANGED），
 * 理由是那会动定位符、裁决基线失效。被拒的补丁不写入任何文件：整个补丁只活在
 * 一份 render 出来的活 DOM 上（ports/browser-port.mjs 的 capturePatched）。
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { auditSnapshot, auditTarget, violationSet } from '../audit.mjs';

export const REJECT_CODES = {
  TARGET_REMAINS: '目标违规没消失',
  NEW_VIOLATION: '引入了新违规',
  SET_CHANGED: '其余违规集合变了',
  STRUCTURE_CHANGED: '补丁动了 DOM 结构',
};

/** 允许的样式声明（只改值，不改结构）。 */
const STYLE_PROPS = new Set([
  'color',
  'background-color',
  'border-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'font-size',
  'font-weight',
  'text-decoration-color',
]);

/** 允许改的属性值（可及名称、角色、状态、标签关联）。 */
const ATTR_PROPS = new Set([
  'alt',
  'id',
  'title',
  'role',
  'tabindex',
  'lang',
  'placeholder',
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-expanded',
  'aria-hidden',
  'aria-invalid',
]);

/** 定位符 → 结构路径（去掉全角竖线后的文本指纹）。 */
export function pathOfLocator(locator) {
  return String(locator ?? '').split('｜')[0];
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(resolve(filePath))).digest('hex');
}

/**
 * 校验补丁形态。结构性操作与未知属性在这一步就判死，不下发到浏览器。
 * @returns {{ok:boolean, structural:object[], ops:object[], errors:string[]}}
 */
export function validatePatch(patch) {
  const structural = [];
  const ops = [];
  const errors = [];
  const list = Array.isArray(patch?.ops) ? patch.ops : null;
  if (!list) return { ok: false, structural, ops, errors: ['补丁缺少 ops 数组'] };

  list.forEach((op, index) => {
    if (!op || typeof op !== 'object') {
      errors.push(`第 ${index + 1} 条不是对象`);
      return;
    }
    if (op.type === 'restructure' || op.type === 'addNode' || op.type === 'removeNode') {
      structural.push(op);
      return;
    }
    const property = String(op.property ?? '').trim();
    const path = op.path ? String(op.path) : pathOfLocator(op.locator);
    if (!path) {
      errors.push(`第 ${index + 1} 条缺 path / locator`);
      return;
    }
    if (!STYLE_PROPS.has(property) && !ATTR_PROPS.has(property)) {
      structural.push({ ...op, reason: 'PROPERTY_NOT_ALLOWED' });
      return;
    }
    ops.push({
      ...op,
      path,
      property,
      kind: STYLE_PROPS.has(property) ? 'style' : 'attr',
    });
  });

  return { ok: structural.length === 0 && errors.length === 0 && ops.length > 0, structural, ops, errors };
}

export function loadPatch(filePath) {
  return JSON.parse(readFileSync(resolve(filePath), 'utf8'));
}

/**
 * 裁决一版补丁。
 * @param {object} options
 * @param {string} options.target 被测页路径（原文件一个字节都不动）
 * @param {object} options.patch  {page, ops:[...]}
 * @param {object} options.port   BrowserPort（必须 canPatch）
 * @param {object} options.clock  Clock
 * @param {object} options.guard  NetworkGuard
 * @param {object} options.config rules.json 解析结果
 */
export async function adjudicatePatch({ target, patch, port, clock, guard, config }) {
  const startedAt = clock.now();
  const validation = validatePatch(patch);

  if (!port?.canPatch) {
    return {
      schema: 'a11ygate.patch/1',
      ok: false,
      accepted: false,
      error: { code: 'PATCH_UNSUPPORTED', message: '当前采集端口没有活 DOM，应用不了补丁', detail: '' },
    };
  }

  const sha256Before = (() => {
    try {
      return sha256File(target);
    } catch {
      return null;
    }
  })();

  const baselineStarted = clock.now();
  const baseline = await auditTarget({ target, port, clock, guard, config, withBoxes: false, phase: 'P3' });
  const baselineMs = clock.now() - baselineStarted;
  if (!baseline.ok) {
    return { schema: 'a11ygate.patch/1', ok: false, accepted: false, error: baseline.error };
  }

  const base = violationSet(baseline);
  // 只有标了 target !== false 的操作才算「本次要修的目标」；其余是顺手改动，用来验 SET_CHANGED。
  const targets = new Set(validation.ops.filter((op) => op.target !== false).map((op) => op.path));
  const reasons = [];

  if (!validation.ok) {
    for (const op of validation.structural) {
      reasons.push({
        code: 'STRUCTURE_CHANGED',
        ruleId: null,
        locator: op.path ?? pathOfLocator(op.locator) ?? null,
        note:
          op.reason === 'PROPERTY_NOT_ALLOWED'
            ? `只允许改属性值与样式声明，「${op.property ?? op.type}」不是允许的操作`
            : '增删节点 / 换标签 / 改嵌套会动定位符，裁决基线失效',
      });
    }
    for (const error of validation.errors) {
      reasons.push({ code: 'STRUCTURE_CHANGED', ruleId: null, locator: null, note: error });
    }
    return {
      schema: 'a11ygate.patch/1',
      phase: 'P3',
      ok: true,
      accepted: false,
      patch: { page: patch?.page ?? null, ops: patch?.ops?.length ?? 0, appliedCount: 0 },
      reasons,
      baseline: { counts: baseline.counts, targets: [...targets] },
      patched: null,
      applied: [],
      meta: {
        baselineMs,
        patchedMs: 0,
        totalMs: clock.now() - startedAt,
        fileUnchanged: sha256Before === sha256File(target),
      },
    };
  }

  const patchedStarted = clock.now();
  let patchedSnapshot;
  let applied = [];
  try {
    patchedSnapshot = await port.capturePatched(baseline.page.url, validation.ops);
    applied = patchedSnapshot.applied ?? [];
  } catch (error) {
    return {
      schema: 'a11ygate.patch/1',
      ok: false,
      accepted: false,
      error: { code: 'PATCH_APPLY_FAILED', message: String(error?.message ?? error), detail: '' },
    };
  }

  const patched = auditSnapshot({
    snapshot: patchedSnapshot.snapshot,
    config,
    port,
    meta: {
      ...baseline.meta,
      target,
      url: baseline.page.url,
      title: baseline.page.title,
      lang: baseline.page.lang,
      byteSize: baseline.page.byteSize,
      elementCount: patchedSnapshot.snapshot.elementCount,
      coldStartMs: null,
      auditMs: 0,
    },
    requests: baseline.meta.requests,
  });
  const patchedMs = clock.now() - patchedStarted;

  const after = violationSet(patched);

  // 一、定位符没命中，等于目标没修
  for (const item of applied) {
    if (item.applied === false) {
      reasons.push({
        code: 'TARGET_REMAINS',
        ruleId: null,
        locator: item.locator ?? item.path,
        note: item.reason === 'LOCATOR_MISSING' ? '副本上找不到这个定位符' : '补丁没有实际生效',
      });
    }
  }

  // 二、目标违规必须消失（同一元素上任何准则的违规都算目标没清）
  for (const [key, value] of after) {
    if (!targets.has(pathOfLocator(value.locator))) continue;
    reasons.push({
      code: 'TARGET_REMAINS',
      ruleId: value.ruleId,
      locator: value.locator,
      note: `目标元素上仍有 ${value.ruleId} 违规，实测 ${value.measured}，期望 ${value.expected}`,
    });
  }

  // 三、新引入必须为零
  for (const [key, value] of after) {
    if (base.has(key)) continue;
    if (targets.has(pathOfLocator(value.locator))) continue; // 目标没清已经记过一次，不重复计
    reasons.push({
      code: 'NEW_VIOLATION',
      ruleId: value.ruleId,
      locator: value.locator,
      note: `新引入 ${value.ruleId}，实测 ${value.measured}，期望 ${value.expected}`,
    });
  }

  // 四、其余违规集合必须与基线完全相等
  for (const [key, value] of base) {
    if (targets.has(pathOfLocator(value.locator))) continue;
    if (after.has(key)) continue;
    reasons.push({
      code: 'SET_CHANGED',
      ruleId: value.ruleId,
      locator: value.locator,
      note: '这条不在补丁指向范围内，但副本上消失了',
    });
  }

  const sha256After = (() => {
    try {
      return sha256File(target);
    } catch {
      return null;
    }
  })();

  return {
    schema: 'a11ygate.patch/1',
    phase: 'P3',
    ok: true,
    accepted: reasons.length === 0,
    patch: { page: patch?.page ?? null, ops: validation.ops.length, appliedCount: applied.filter((a) => a.applied).length },
    reasons,
    applied: applied.map((item) => ({
      path: item.path,
      property: item.property,
      from: item.from ?? item.before ?? null,
      to: item.to ?? null,
      applied: item.applied,
    })),
    baseline: {
      counts: baseline.counts,
      targets: [...targets],
    },
    patched: { counts: patched.counts },
    meta: {
      baselineMs,
      patchedMs,
      totalMs: clock.now() - startedAt,
      adjudicationBudgetMs: config.audit?.adjudicationBudgetMs ?? null,
      fileUnchanged: sha256Before === sha256After,
      fileSha256Before: sha256Before,
      fileSha256After: sha256After,
    },
  };
}
