/**
 * 三档定级（R-A11Y-14）。
 *
 * 档次只由规则决定，与 DOM 位置、命中顺序无关：
 *   高危 → 1.1.1、1.4.3、1.4.11、2.1.1、3.3.2、4.1.2
 *   中危 → 1.3.1、2.4.1、3.3.1
 *   低危 → 2.4.4
 * 这张表是 spec 的规范映射；rules.json 里每条规则的 severity 必须与它一致，
 * 否则启动时直接抛错，避免"改配置把高危降成低危"这种静默漂移。
 */

export const SEVERITY_TABLE = {
  '1.1.1': 'high',
  '1.3.1': 'mid',
  '1.4.3': 'high',
  '1.4.11': 'high',
  '2.1.1': 'high',
  '2.4.1': 'mid',
  '2.4.4': 'low',
  '3.3.1': 'mid',
  '3.3.2': 'high',
  '4.1.2': 'high',
};

export const SEVERITY_ORDER = ['high', 'mid', 'low'];

export const SEVERITY_LABEL = { high: '高危', mid: '中危', low: '低危' };

export function assertSeverityTable(config) {
  const problems = [];
  for (const [ruleId, expected] of Object.entries(SEVERITY_TABLE)) {
    const actual = config.rules?.[ruleId]?.severity;
    if (!actual) problems.push(`${ruleId} 缺 severity`);
    else if (actual !== expected) problems.push(`${ruleId} 应为 ${expected}，配置是 ${actual}`);
  }
  if (problems.length) throw new Error(`rules.json 档次与规范表不一致：${problems.join('；')}`);
}

/** 空三档计数桶（顺序固定，便于报告逐格对）。 */
export function emptySeverityCounts() {
  const counts = {};
  for (const level of SEVERITY_ORDER) counts[level] = 0;
  return counts;
}
