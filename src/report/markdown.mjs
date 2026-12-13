/**
 * 导出 Markdown 报告（R-A11Y-16）。
 *
 * 与 JSON 报告同源：都读同一份结果模型，所以"字段完整率 100%"是结构保证，不是人工核对。
 * 版式固定四段：概览 / 非功能 / 三区清单 / 回归对比（给了基线才有第四段）。
 */

const SEVERITY_LABEL = { high: '高危', mid: '中危', low: '低危' };
const ZONE_LABEL = { violation: '违规', hint: '提示', manual: '待人工' };

function escapeCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function countTable(result) {
  const { counts } = result;
  const lines = [
    '| 分区 | 条数 | 说明 |',
    '| --- | --- | --- |',
    `| 违规 | ${counts.violation} | 高危 ${counts.bySeverity.high} / 中危 ${counts.bySeverity.mid} / 低危 ${counts.bySeverity.low} |`,
    `| 提示 | ${counts.hint} | 建议项，不计入违规总数 |`,
    `| 待人工 | ${counts.manual} | 条件不足，不计入任何分母 |`,
    `| 合计 | ${counts.total} | 三区之和，校验 ${counts.total === counts.violation + counts.hint + counts.manual ? '通过' : '不通过'} |`,
  ];
  return lines.join('\n');
}

function violationTable(items) {
  if (!items.length) return '本区 0 条。';
  const lines = ['| # | 准则 | 级别 | 实测 | 期望 | 定位符 |', '| --- | --- | --- | --- | --- | --- |'];
  items.forEach((hit, index) => {
    lines.push(
      `| ${index + 1} | ${hit.ruleId} | ${SEVERITY_LABEL[hit.severity] ?? ''} | ${escapeCell(hit.measured)} | ${escapeCell(hit.expected)} | ${escapeCell(hit.locator)} |`,
    );
  });
  return lines.join('\n');
}

function detailList(items, kind) {
  const blocks = [];
  items.forEach((hit, index) => {
    const lines = [];
    lines.push(`**${index + 1}. ${hit.ruleId} ${ZONE_LABEL[kind]}${hit.note ? `｜${hit.note}` : ''}**`);
    lines.push('');
    lines.push(`- 定位符：\`${hit.locator}\``);
    if (hit.measured !== undefined) lines.push(`- 实测 / 期望：${hit.measured} / ${hit.expected}`);
    if (hit.manualReason) lines.push(`- 待人工原因：${hit.manualReason}`);
    const evidence = Object.entries(hit.evidence ?? {})
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .slice(0, 6)
      .map(([key, value]) => `${key}=${value}`)
      .join('，');
    if (evidence) lines.push(`- 证据：${evidence}`);
    for (const suggestion of hit.suggestions ?? []) {
      lines.push(
        `- 建议：${suggestion.property} \`${suggestion.from}\` → \`${suggestion.to}\`（${suggestion.ratio}:1）`,
      );
    }
    if (hit.evidence?.hitCount > 1) lines.push(`- 同一缺陷命中 ${hit.evidence.hitCount} 处`);
    blocks.push(lines.join('\n'));
  });
  return blocks.join('\n\n');
}

function regressionSection(regression) {
  if (!regression) return '';
  const { counts, fixed, added, remain } = regression;
  const lines = [
    '## 四、回归对比',
    '',
    `修复 ${counts.fixed} / 新增 ${counts.added} / 残留 ${counts.remain}；本次违规 ${counts.current} 条，基线违规 ${counts.baseline} 条。`,
    '',
  ];
  const list = (title, rows) => {
    lines.push(`### ${title}（${rows.length}）`, '');
    if (!rows.length) {
      lines.push('无。', '');
      return;
    }
    for (const row of rows) lines.push(`- ${row.ruleId}　\`${row.locator}\``);
    lines.push('');
  };
  list('已修复', fixed);
  list('新增', added);
  list('残留', remain);
  return lines.join('\n');
}

/**
 * @param {object} result 结果模型（audit.assemble 的产物）
 * @param {object} [options]
 * @param {object} [options.regression] report/regress.mjs 的输出
 */
export function renderMarkdown(result, options = {}) {
  const { page, meta, counts, zones } = result;
  const lines = [];
  lines.push(`# A11yGate 审计报告 · ${page.title || '（无标题）'}`);
  lines.push('');
  lines.push('## 一、概览');
  lines.push('');
  lines.push('| 项 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| 目标 | \`${page.target}\` |`);
  lines.push(`| 标题 | ${escapeCell(page.title) || '（无）'} |`);
  lines.push(`| lang | ${page.lang || '未声明'} |`);
  lines.push(`| 体积 / 元素数 | ${page.byteSize} 字节 / ${page.elementCount} 个元素 |`);
  lines.push(`| 规则收口 | ${meta.registry.activeCount}/${meta.registry.plannedCount} 条已注册 |`);
  lines.push(`| 审计耗时 | ${meta.auditMs} ms（不含浏览器启动 ${meta.coldStartMs ?? '-'} ms） |`);
  lines.push('');
  lines.push(countTable(result));
  lines.push('');
  lines.push('## 二、非功能核对');
  lines.push('');
  lines.push('| 项 | 结果 |');
  lines.push('| --- | --- |');
  lines.push(`| 只读 | 审计前后 sha256 ${meta.fileUnchanged ? '相等' : '不相等（缺陷）'} |`);
  lines.push(`| 离线 | 外部请求 ${meta.requests.external} 次，允许 request 总数 ${meta.requests.total} |`);
  lines.push(`| 定位符唯一 | 重复 ${meta.locatorDuplicates.length} 条 |`);
  lines.push(`| 四字段齐全 | ${meta.fieldCompleteness ? '是' : '否'} |`);
  if (meta.dedupe) {
    lines.push(
      `| 去重 | 原始 ${meta.dedupe.before} → 保留 ${meta.dedupe.after}（同元素 ${meta.dedupe.sameElement} / 同组件 ${meta.dedupe.sameComponent}） |`,
    );
  }
  lines.push('');
  lines.push('## 三、三区清单');
  lines.push('');
  lines.push(`### 违规（${counts.violation}）`);
  lines.push('');
  lines.push(violationTable(zones.violation));
  lines.push('');
  if (zones.violation.length) {
    lines.push(detailList(zones.violation, 'violation'));
    lines.push('');
  }
  lines.push(`### 提示（${counts.hint}）`);
  lines.push('');
  lines.push(violationTable(zones.hint));
  lines.push('');
  if (zones.hint.length) {
    lines.push(detailList(zones.hint, 'hint'));
    lines.push('');
  }
  lines.push(`### 待人工（${counts.manual}）`);
  lines.push('');
  lines.push(violationTable(zones.manual));
  lines.push('');
  if (zones.manual.length) {
    lines.push(detailList(zones.manual, 'manual'));
    lines.push('');
  }
  const regression = regressionSection(options.regression);
  if (regression) lines.push(regression);
  lines.push('---');
  lines.push('');
  lines.push(
    `报告由 A11yGate 生成，schema \`${result.schema}\`，规则口径见 \`spec/选题说明-v1.3.md\` 第三节。数字一律来自本次运行，未经手工修图。`,
  );
  return `${lines.join('\n')}\n`;
}
