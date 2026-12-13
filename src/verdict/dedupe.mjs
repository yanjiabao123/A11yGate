/**
 * 去重（R-A11Y-14）：两层，各自有明确理由。
 *
 * 第一层 同元素同规则：同一个元素被同一条规则命中多次（例如控件边框与图标都不达标），
 * 只留 1 条，证据里记 hitCount。这一层对应 R-14 的原话"同元素同规则只保留 1 条"。
 *
 * 第二层 同组件同缺陷：同一套重复组件（结构路径去掉序号后相同）上的同一条规则、
 * 同一处实测值与证据，合并成 1 条，定位符取首次出现，occurrences 记各处定位符，
 * hitCount 记总次数。对应 R-14 判法里的"重复元素计数 = 1"与 P11 的"去重后 1 条、命中次数 5"。
 *
 * 第二层只作用于违规区：提示是逐条建议、待人工要逐条交人判断，都不能折叠。
 */

const KEY_SEP = '\u0000';

function componentPath(path) {
  return String(path ?? '').replace(/:nth-child\(\d+\)/g, '');
}

function signature(hit) {
  return [hit.measured, hit.expected, JSON.stringify(hit.evidence ?? {})].join(KEY_SEP);
}

function cloneHit(hit) {
  return {
    ...hit,
    evidence: { ...(hit.evidence ?? {}) },
    suggestions: [...(hit.suggestions ?? [])],
    occurrences: [hit.locator],
    hitCount: 1,
  };
}

/**
 * @param {object[]} hits 规则原始命中（每条带 path）
 * @returns {{hits: object[], stats: {before:number, sameElement:number, sameComponent:number, after:number}}}
 */
export function dedupeHits(hits) {
  const stats = { before: hits.length, sameElement: 0, sameComponent: 0, after: 0 };

  const byElement = new Map();
  for (const hit of hits) {
    const key = `${hit.ruleId}${KEY_SEP}${hit.locator}`;
    const existing = byElement.get(key);
    if (existing) {
      existing.hitCount += 1;
      stats.sameElement += 1;
      continue;
    }
    byElement.set(key, cloneHit(hit));
  }

  const byComponent = new Map();
  const kept = [];
  for (const hit of byElement.values()) {
    if (hit.zone !== 'violation') {
      kept.push(hit);
      continue;
    }
    const key = `${hit.ruleId}${KEY_SEP}${componentPath(hit.path)}${KEY_SEP}${signature(hit)}`;
    const existing = byComponent.get(key);
    if (!existing) {
      byComponent.set(key, hit);
      kept.push(hit);
      continue;
    }
    existing.hitCount += hit.hitCount;
    for (const locator of hit.occurrences) {
      if (!existing.occurrences.includes(locator)) existing.occurrences.push(locator);
    }
    stats.sameComponent += 1;
  }

  for (const hit of kept) {
    delete hit.path;
    hit.evidence.hitCount = hit.hitCount;
    if (hit.hitCount > 1) hit.evidence.occurrences = [...hit.occurrences];
    delete hit.occurrences;
  }

  stats.after = kept.length;
  return { hits: kept, stats };
}
