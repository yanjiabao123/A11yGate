/**
 * 1.3.1 信息与关系·标题层级（R-A11Y-05）。
 *
 * 按文档序取标题序列：
 *   相邻两级下降 ≥ maxLevelDrop（如 h1 直接到 h3）→ 违规（中危）；
 *   标题内容为空 → 违规（中危）；
 *   首个标题不是 h1 → 提示。
 * 下降级数阈值由 thresholds.maxLevelDrop 提供。
 */

import { descendantText } from './shared.mjs';

export const ruleId = '1.3.1';
export const title = '信息与关系（标题层级）';
export const requirementId = 'R-A11Y-05';

const HEADING = /^h([1-6])$/;
const TEXT_SLICE = 16;

export function evaluate(entries, config) {
  const hits = [];
  const maxDrop = config.thresholds.maxLevelDrop;
  const headings = entries.filter((entry) => HEADING.test(entry.node.tag));

  headings.forEach((entry, index) => {
    const node = entry.node;
    const level = Number(HEADING.exec(node.tag)[1]);
    const text = descendantText(node);
    const evidence = { tag: node.tag, level, text: text.slice(0, TEXT_SLICE) };

    if (text === '') {
      hits.push({
        ruleId,
        zone: 'violation',
        severity: config.severity,
        locator: entry.locator,
        path: entry.path,
        measured: '标题内容为空',
        expected: '标题有文本',
        evidence,
        suggestions: [],
      });
    }

    if (index === 0) {
      if (level !== 1) {
        hits.push({
          ruleId,
          zone: 'hint',
          severity: null,
          locator: entry.locator,
          path: entry.path,
          measured: `首个标题是 ${node.tag}`,
          expected: '首个标题是 h1',
          evidence,
          suggestions: [],
        });
      }
      return;
    }

    const prev = headings[index - 1];
    const prevLevel = Number(HEADING.exec(prev.node.tag)[1]);
    const drop = level - prevLevel;
    if (drop >= maxDrop) {
      hits.push({
        ruleId,
        zone: 'violation',
        severity: config.severity,
        locator: entry.locator,
        path: entry.path,
        measured: `h${prevLevel}→h${level}`,
        expected: `相邻下降 ≤${maxDrop - 1} 级`,
        evidence: {
          ...evidence,
          prevLevel,
          prevText: descendantText(prev.node).slice(0, TEXT_SLICE),
          drop,
        },
        suggestions: [],
      });
    }
  });

  return hits;
}
