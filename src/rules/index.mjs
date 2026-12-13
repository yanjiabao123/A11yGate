/**
 * 规则注册表：十条准则各一个文件，顺序同 KICKOFF 第四节判定表。
 *
 * 红线 4：全量收口时正好 10 条。describeRegistry 报 active / planned / missing 三个数，
 * 人读模式据此打"本期结果不代表全量十条结论"（分期期间），收口后 complete=true。
 */

import { readFileSync } from 'node:fs';

import { assertSeverityTable } from '../verdict/severity.mjs';
import * as r01_1_1_1 from './r01_1_1_1.mjs';
import * as r02_1_3_1 from './r02_1_3_1.mjs';
import * as r03_1_4_3 from './r03_1_4_3.mjs';
import * as r04_1_4_11 from './r04_1_4_11.mjs';
import * as r05_2_1_1 from './r05_2_1_1.mjs';
import * as r06_2_4_1 from './r06_2_4_1.mjs';
import * as r07_2_4_4 from './r07_2_4_4.mjs';
import * as r08_3_3_1 from './r08_3_3_1.mjs';
import * as r09_3_3_2 from './r09_3_3_2.mjs';
import * as r10_4_1_2 from './r10_4_1_2.mjs';

export const PLANNED_RULE_IDS = [
  '1.1.1',
  '1.3.1',
  '1.4.3',
  '1.4.11',
  '2.1.1',
  '2.4.1',
  '2.4.4',
  '3.3.1',
  '3.3.2',
  '4.1.2',
];

const REGISTRY = [
  r01_1_1_1,
  r02_1_3_1,
  r03_1_4_3,
  r04_1_4_11,
  r05_2_1_1,
  r06_2_4_1,
  r07_2_4_4,
  r08_3_3_1,
  r09_3_3_2,
  r10_4_1_2,
];

export function loadRulesConfig(path = new URL('../../rules.json', import.meta.url)) {
  const config = JSON.parse(readFileSync(path, 'utf8'));
  for (const mod of REGISTRY) {
    const ruleConfig = config.rules?.[mod.ruleId];
    if (!ruleConfig) throw new Error(`rules.json 缺少规则 ${mod.ruleId} 的配置`);
  }
  assertSeverityTable(config);
  return config;
}

/**
 * 建引擎。规则开关只认 rules.json 的 enabled（R-A11Y-03：改配置零改代码）。
 */
export function createEngine(config) {
  const active = REGISTRY.filter((mod) => config.rules?.[mod.ruleId]?.enabled !== false);
  return {
    ruleIds: active.map((mod) => mod.ruleId),
    evaluate(entries) {
      const hits = [];
      for (const mod of active) {
        hits.push(...mod.evaluate(entries, config.rules[mod.ruleId]));
      }
      return hits;
    },
  };
}

/** 注册进度自报，供 CLI 的 meta 与门禁脚本读。 */
export function describeRegistry(config) {
  const activeIds = REGISTRY.map((mod) => mod.ruleId).filter(
    (id) => config.rules?.[id]?.enabled !== false,
  );
  return {
    active: activeIds,
    activeCount: activeIds.length,
    plannedCount: PLANNED_RULE_IDS.length,
    complete: activeIds.length === PLANNED_RULE_IDS.length,
    missing: PLANNED_RULE_IDS.filter((id) => !activeIds.includes(id)),
  };
}
