#!/usr/bin/env node
/**
 * 标注表生成器（data/labels/labels.csv）。
 *
 * 为什么要脚本：104 行手写必错行。设计口径写在下面的 DESIGN 里，一页一条，
 * 生成后与工具跑出来的三区逐格比对（tools/metrics.mjs），不一致就进误报台账。
 *
 * 标注纪律（与 spec 第六节一致）：
 *   1. 先标该页全部高危，再按 DOM 序取前若干条中低危；
 *   2. 每页另抽若干明显合法的元素标 pass，给误报留分母；
 *   3. 非穷尽：分母是标注子集，不是全页违规全集；
 *   4. 自证层（P 页）的标签由造页清单给出 —— 样本是按规则反推构造的，不构成盲标；
 *      泛化层（R 页）的标签由埋点设计给出，同样不是盲标，报告里必须写明。
 *
 * 用法：node tools/gen-labels.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'labels', 'labels.csv');

/** 一行一条标注：page, rule, zone, severity, note, passCount。 */
const DESIGN = [
  // ---- 故障页 12（规则自证层）----
  ['P01', '1.1.1', 'violation', 'high', '横幅图与卡片图各一张缺 alt', 2],
  ['P01', '1.4.3', 'violation', 'high', '卡片说明 #777777 16px 实测 4.48', 1],
  ['P01', '4.1.2', 'violation', 'high', 'div[role=button] 无名称', 1],
  ['P01', '-', 'pass', '-', '页头导航链接与正文段落', 1],

  ['P02', '2.4.1', 'violation', 'mid', '可聚焦超阈值且页首无跳过入口', 1],
  ['P02', '2.4.4', 'violation', 'low', '两处裸"更多"', 2],
  ['P02', '1.3.1', 'violation', 'mid', '两处标题跳级', 2],
  ['P02', '1.3.1', 'hint', '-', '首个标题不是 h1', 1],
  ['P02', '-', 'pass', '-', '页脚说明文字', 1],

  ['P03', '3.3.2', 'violation', 'high', '手机号与邮箱 placeholder-only', 2],
  ['P03', '3.3.1', 'violation', 'mid', '验证码红框无文字', 1],
  ['P03', '4.1.2', 'violation', 'high', 'aria-expanded="yes" 取值非法', 1],
  ['P03', '-', 'pass', '-', '带 label 的姓名与密码输入框', 1],

  ['P04', '1.4.3', 'violation', 'high', '四条灰字 #777/#808080/#8a8a8a/#999', 4],
  ['P04', '1.4.11', 'violation', 'high', '筛选框边框 #cccccc 实测 1.61', 1],
  ['P04', '-', 'pass', '-', '正文 #333 与页头白字', 1],

  ['P05', '1.4.3', 'violation', 'high', '#999 24px 2.85、#979797 18.66px 700', 2],
  ['P05', '1.3.1', 'violation', 'mid', '标题内容为空', 1],
  ['P05', '1.3.1', 'hint', '-', '首个标题是 h2', 1],
  ['P05', '-', 'pass', '-', '#949494 24px 恰好 3.03 过线', 2],

  ['P06', '1.4.11', 'violation', 'high', '两个图标与底 2.2:1', 2],
  ['P06', '2.1.1', 'violation', 'high', 'tabindex=-1 且无键盘处理', 1],
  ['P06', '-', 'pass', '-', '带 aria-label 的图标按钮', 1],

  ['P07', '1.4.3', 'manual', '-', '三张 hero 文字压背景图', 3],
  ['P07', '-', 'pass', '-', '正文与页脚', 1],

  ['P08', '1.4.3', 'violation', 'high', '实色块灰字实测 4.17', 1],
  ['P08', '1.4.3', 'manual', '-', '渐变横幅上两段文字', 2],
  ['P08', '-', 'pass', '-', '页头与页脚', 1],

  ['P09', '1.3.1', 'violation', 'mid', 'h1 直接到 h4', 1],
  ['P09', '2.4.4', 'violation', 'low', '图片链接可及名称只有"更多"', 1],
  ['P09', '1.1.1', 'hint', '-', '装饰点 alt="" 无 role', 1],
  ['P09', '-', 'pass', '-', '第三条清单的文字链接', 1],

  ['P10', '3.3.1', 'violation', 'mid', '手机号与城市仅红框', 2],
  ['P10', '3.3.2', 'violation', 'high', '验证码输入框无名称', 1],
  ['P10', '3.3.1', 'hint', '-', '邮箱有错误文字但未关联', 1],
  ['P10', '-', 'pass', '-', '带 label 的姓名与邮箱', 1],

  ['P11', '1.4.3', 'violation', 'high', '五张卡同一灰字去重后 1 条', 1],
  ['P11', '1.1.1', 'violation', 'high', '缩略图缺 alt', 1],
  ['P11', '-', 'pass', '-', '卡片正文', 1],

  ['P12', '-', 'pass', '-', '巨型页无埋点，只验体积与耗时', 1],

  // ---- 合规页 3（误报基线）----
  ['C01', '-', 'pass', '-', '标准文章页，全页合规', 3],
  ['C02', '-', 'pass', '-', '标准表单页，错误态有文字且已关联', 3],
  ['C03', '-', 'pass', '-', '标准导航页，有 skip link 与 main', 3],

  // ---- 仿真实页 3（泛化层，替代真实页快照）----
  ['R01', '1.1.1', 'violation', 'high', '卡片图与页脚徽标缺 alt', 2],
  ['R01', '1.3.1', 'violation', 'mid', 'h2 直接到 h4', 1],
  ['R01', '1.4.3', 'violation', 'high', '卡片元信息 #777777', 1],
  ['R01', '2.4.4', 'violation', 'low', '裸"这里"', 1],
  ['R01', '3.3.2', 'violation', 'high', '搜索框只有 placeholder', 1],
  ['R01', '4.1.2', 'violation', 'high', '两个图标按钮无名称 / aria-pressed 非法', 2],
  ['R01', '-', 'pass', '-', '表格与正文文字', 2],

  ['R02', '1.1.1', 'violation', 'high', '正文配图与侧栏配图缺 alt', 2],
  ['R02', '1.3.1', 'violation', 'mid', '正文首题是 h3', 1],
  ['R02', '1.4.3', 'violation', 'high', '正文引文与侧栏说明偏浅', 2],
  ['R02', '2.4.4', 'violation', 'low', '两处"更多"、两处"详情"', 4],
  ['R02', '4.1.2', 'violation', 'high', '侧栏图标按钮无名称', 1],
  ['R02', '2.4.1', 'hint', '-', '有 nav 无 main landmark', 1],
  ['R02', '1.4.3', 'manual', '-', '渐变横幅上两段文字', 2],
  ['R02', '-', 'pass', '-', '评论与页脚', 2],

  ['R03', '1.1.1', 'violation', 'high', '重修说明配图缺 alt', 1],
  ['R03', '1.4.11', 'violation', 'high', '学号与学年控件边框 #cccccc', 2],
  ['R03', '2.4.4', 'violation', 'low', '裸"点击这里"', 1],
  ['R03', '3.3.1', 'violation', 'mid', 'token 输入框 aria-invalid 无文字', 1],
  ['R03', '3.3.2', 'violation', 'high', 'token 输入框无名称', 1],
  ['R03', '4.1.2', 'violation', 'high', 'aria-expanded="yes" 与无名图标按钮', 2],
  ['R03', '1.3.1', 'hint', '-', 'DOM 首个标题是侧栏 h2', 1],
  ['R03', '2.1.1', 'hint', '-', 'tabindex="2"', 1],
  ['R03', '-', 'pass', '-', '成绩表格与页脚', 2],
];

const rows = [
  ['page', 'rule_id', 'expected_zone', 'expected_severity', 'note', 'annotator', 'arbitrated'],
];

for (const [page, rule, zone, severity, note, count] of DESIGN) {
  for (let i = 0; i < count; i += 1) {
    const label = count > 1 ? `${note}（${i + 1}/${count}）` : note;
    rows.push([page, rule, zone, severity, label, '闫嘉宝', 'Y']);
  }
}

const csv = rows
  .map((row) => row.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replace(/"/g, '""')}"` : cell)).join(','))
  .join('\n');

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${csv}\n`, 'utf8');

const tally = { violation: 0, hint: 0, manual: 0, pass: 0 };
for (const row of rows.slice(1)) tally[row[2]] += 1;

process.stdout.write(
  `labels.csv 已生成：${OUT}\n  共 ${rows.length - 1} 行：违规 ${tally.violation} / 提示 ${tally.hint} / 待人工 ${tally.manual} / pass ${tally.pass}\n`,
);
