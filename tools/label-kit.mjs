#!/usr/bin/env node
/**
 * 盲标作业包生成器：把"要标什么、怎么填、按哪张表判"一次发到位。
 *
 * 用法：node tools/label-kit.mjs
 * 产出（都在 data/labels/blind/）：
 *   README-标注说明.md   给标注人的一页说明（纪律 + 格式 + 时间预算）
 *   口径卡.md            十条准则的判据简表（可打印）
 *   A.csv / B.csv        两个标注人的空表（只有表头，不预填任何答案）
 *   范例.csv             三行范例，标明"这是范例，交卷前删掉"
 *
 * 纪律：这两个空表里不许出现任何"标准答案"。生成器只写表头与空行，
 * 不读 data/labels/labels.csv，也不跑审计 —— 盲标的"盲"从这一步就要守住。
 *
 * 写法约定：本文件全部用数组 + join 拼长文本，不用嵌套模板字符串，
 * 免得反引号与外层模板互相吃掉（上一版就是这么挂的）。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'labels', 'blind');

const HEADER = 'page,rule_id,element_desc,expected_zone,expected_severity,note';

const PAGES = [
  ['R01', '仿真实页 · 课程资源中心', 'data/pages/real/R01.html'],
  ['R02', '仿真实页 · 校园新闻', 'data/pages/real/R02.html'],
  ['R03', '仿真实页 · 教务系统', 'data/pages/real/R03.html'],
  ['W01', '真实页 · info.cern.ch（1991 年第一个网站）', 'data/pages/web/W01.html'],
  ['W02', '真实页 · iana.org 首页', 'data/pages/web/W02.html'],
  ['W03', '真实页 · iana.org/help/example-domains', 'data/pages/web/W03.html'],
];

const RULES = [
  ['1.1.1', '非文本内容', 'img / area / input[type=image] 在正文流内且没有任何替代文本 → 违规（高）；alt="" 且没标装饰 → 提示'],
  ['1.3.1', '标题层级', '相邻两级下降 ≥2 级（h1→h3）→ 违规（中）；标题内容为空 → 违规（中）；首个标题不是 h1 → 提示'],
  ['1.4.3', '文本对比度', '正常文本 <4.5:1 → 违规（高）；大字（≥24px 或 ≥18.66px 粗体）<3.0:1 → 违规（高）；背景是图 / 渐变 / 半透明 → 待人工'],
  ['1.4.11', '非文本对比度', '控件边框、图标与相邻底色 <3.0:1 → 违规（高）；边框 none / transparent → 待人工'],
  ['2.1.1', '键盘可达', '能点（onclick / role=button）但 Tab 到不了且没有键盘事件 → 违规（高）；tabindex>0 → 提示'],
  ['2.4.1', '绕过区块', '页首没有跳到主内容的链接，且可聚焦元素 >20 → 违规（中）；有 nav 没有 main → 提示'],
  ['2.4.4', '链接目的', '链接或按钮名称是「点击这里 / 这里 / 更多 / 详情 / 链接」且没有 aria-label 补充 → 违规（低）'],
  ['3.3.1', '错误识别', '错误态只改了颜色，没有文字、没有图标、没有 aria-describedby → 违规（中）；有文字但没关联 → 提示'],
  ['3.3.2', '标签与说明', '输入框没有任何可及名称 → 违规（高）；只有 placeholder → 违规（高）'],
  ['4.1.2', '名称角色值', '自定义按钮没有 role 或没有名称 → 违规（高）；aria-* 取值非法（如 aria-expanded="yes"）→ 违规（高）'],
];

mkdirSync(OUT, { recursive: true });

const pageRows = PAGES.map(([id, name, path]) => '| ' + id + ' | ' + name + ' | `' + path + '` |').join('\n');
const ruleRows = RULES.map(([id, name, rule]) => '| ' + id + ' | ' + name + ' | ' + rule + ' |').join('\n');

const readmeLines = [
  '# 盲标作业说明（请先读这一页）',
  '',
  '你手上这份活只有一件事：**打开页面，按十条准则判断哪里不合格，填进 CSV。**',
  '',
  '## 一、先立三条规矩',
  '',
  '1. **不许跑工具**：不要执行 `node src/cli.mjs`、不要开 `http://127.0.0.1:3200` 界面、不要看 `data/labels/labels.csv`。看过工具输出再标，标出来的数就是工具的自画像，等于没标。',
  '2. **只写你看见的**：判断不了的（背景是图片 / 渐变 / 半透明）就写 `manual`，不要猜一个颜色去算。',
  '3. **独立完成**：两个人各标各的，标完再对表；中途不要讨论某一页的结论。',
  '',
  '## 二、要标的六页',
  '',
  '| 页 | 说明 | 文件 |',
  '| --- | --- | --- |',
  pageRows,
  '',
  '打开方式：直接双击文件用浏览器打开（都是离线快照，不联网）。',
  '',
  '## 三、填表格式',
  '',
  '表头固定六列（`A.csv` / `B.csv` 里已经写好，别改列名、别加列）：',
  '',
  '`page,rule_id,element_desc,expected_zone,expected_severity,note`',
  '',
  '| 列 | 怎么填 |',
  '| --- | --- |',
  '| page | 页号，只写 `R01` / `W02` 这种 |',
  '| rule_id | 十条之一，如 `1.4.3`；判断"这一页这里没问题"的那行写 `-` |',
  '| element_desc | 用你自己的话描述那个元素，如"页头右侧的放大镜图标按钮"。**不要写定位符**，那是工具生成的，你没有 |',
  '| expected_zone | 写 `violation` / `hint` / `manual` / `pass`，写中文「违规 / 提示 / 待人工 / 通过」也认 |',
  '| expected_severity | 只有 violation 要填：`high` / `mid` / `low`（或「高 / 中 / 低」）；其余留空 |',
  '| note | 一句话理由，如"#777777 压白底不足 4.5" |',
  '',
  '范例见同目录 `范例.csv`（交卷前把范例那三行删掉）。',
  '',
  '## 四、标多少',
  '',
  '- **先把该页所有高危找完**（1.1.1 / 1.4.3 / 1.4.11 / 2.1.1 / 3.3.2 / 4.1.2）；',
  '- 再按页面从上到下的顺序，补前 5 条中低危（1.3.1 / 2.4.1 / 3.3.1 / 2.4.4）；',
  '- 每页另外挑 3 个你觉得明显合规的元素，写 `rule_id` 为 `-`、`expected_zone` 为 `pass`、`element_desc` 写是哪个元素。这三行是给误报留分母的，别省。',
  '',
  '## 五、时间预算',
  '',
  '| 页 | 元素数 | 预计 |',
  '| --- | --- | --- |',
  '| R01–R03 | 50–90 | 每页 15–20 分钟 |',
  '| W01 | 54 | 10 分钟 |',
  '| W02 / W03 | 110–120 | 每页 25–30 分钟 |',
  '',
  '一个人六页约 **2 小时**；两个人各 2 小时，加起来一下午能收工。',
  '',
  '## 六、交卷',
  '',
  '把 `A.csv` / `B.csv` 原样发回（文件名别改），由产品跑：',
  '',
  '```powershell',
  'node tools/label-score.mjs --a data/labels/blind/A.csv --b data/labels/blind/B.csv --out data/labels/blind',
  '```',
  '',
  '它会输出：两人一致的部分、分歧清单（`arbitration.csv`，由产品逐条裁定）、以及"盲标口径下的召回与误报"。',
  '',
  '裁定完再把仲裁表喂回去：',
  '',
  '```powershell',
  'node tools/label-score.mjs --a data/labels/blind/A.csv --b data/labels/blind/B.csv --out data/labels/blind --arbitration data/labels/blind/arbitration.csv',
  '```',
  '',
].join('\n');

const cardLines = [
  '# 十条判据卡（可打印，标注时放在手边）',
  '',
  '| 准则 | 名称 | 判据 |',
  '| --- | --- | --- |',
  ruleRows,
  '',
  '## 三区怎么分',
  '',
  '- **违规**：上面写"→ 违规"的都算，必须带档次（高 / 中 / 低）。',
  '- **提示**：写"→ 提示"的算，不填档次。',
  '- **待人工**：判不了（背景图 / 渐变 / 半透明 / 边框透明），不填档次。',
  '- **pass**：你确认这里没问题，`rule_id` 写 `-`。',
  '',
  '## 两句话记住阈值',
  '',
  '正常文本 4.5:1；大字（≥24px，或 ≥18.66px 且加粗）3.0:1；非文本（边框、图标）3.0:1。',
  '',
].join('\n');

const exampleLines = [
  HEADER,
  'R01,1.4.3,卡片右下角的灰色日期,违规,high,#777777 压白底不足 4.5',
  'R01,-,页头导航的三个链接,pass,,名称清楚、颜色对比足够',
  'W03,1.4.3,页面底部 Last revised 那一行,manual,,文字压在半透明底上，取不到实色',
  '',
].join('\n');

writeFileSync(join(OUT, 'README-标注说明.md'), readmeLines, 'utf8');
writeFileSync(join(OUT, '口径卡.md'), cardLines, 'utf8');
writeFileSync(join(OUT, '范例.csv'), exampleLines, 'utf8');
for (const who of ['A', 'B']) writeFileSync(join(OUT, who + '.csv'), HEADER + '\n', 'utf8');

process.stdout.write(
  '盲标作业包已生成：' + OUT + '\n  README-标注说明.md / 口径卡.md / A.csv / B.csv / 范例.csv\n  六页：' + PAGES.map(([id]) => id).join(' ') + '\n',
);
