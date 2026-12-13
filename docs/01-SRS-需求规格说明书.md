# 需求规格说明书（SRS）· A11yGate

版本：v1.0（对 spec/选题说明-v1.3.md）　日期：2026-12-06　口径来源：`spec/选题说明-v1.3.md` 第三节，逐条不改阈值

工具定位：给一个本地页面（本地 `.html`，或 `127.0.0.1` 上的页面），在浏览器里渲染后按十条 WCAG 2.1 AA 准则逐元素判定，结果分三区（违规 / 提示 / 待人工）；对候选修复补丁做裁决——目标消失、新引入为零、其余不变，三条全过才接受。

范围冻结：本 SRS 只覆盖 R-A11Y-01~19 与九条非功能约束。WCAG 全量 50 条准则不在范围内。

---

## 一、功能需求（Must，19 条）

| 编号 | 需求 | 触发 | 动作 | 阈值 / 判法 | 实现落点 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| R-A11Y-01 | 页面接入与体积约束 | 选本地 `.html` 或填回环地址 | 校验可读、读入字节、返回回执（标题 / 字节数 / 元素数 / lang） | ≤4 MB 接受；超过记 `sizeLimitExceeded` 并报实际大小；四类失败各给码：`PAGE_LOAD_FAILED` / `PAGE_TIMEOUT`(>5s) / `PAGE_EMPTY`(0 字节或 0 元素) / `PAGE_ENCODING`(非 UTF-8) | `src/collect/collector.mjs` | `tests/contract/collector.test.mjs` |
| R-A11Y-02 | 渲染快照与元素定位 | 接入成功后 | 等字体就绪、冻结动画、建 DOM 快照、逐元素生成定位符（结构路径 + 全角竖线 + 文本前 12 字指纹） | 同页两次定位符集合完全相等；快照元素数 ≥1；单页快照 ≤1.5 s | `src/snapshot/locator.mjs`、`src/ports/browser-port.mjs` | `tests/unit/rules-shape.test.mjs`（幂等 + 唯一） |
| R-A11Y-03 | 规则注册与配置化 | 进程启动 | 从 `rules.json` 读开关、阈值、档次并注册 | 改阈值只改配置、代码零改动；规则函数体内无阈值字面量；注册正好 10 条 | `src/rules/index.mjs`、`rules.json` | `tests/unit/contrast.test.mjs`（配置化用例）、`tools/verify-p1.mjs`（扫字面量） |
| R-A11Y-04 | 1.1.1 非文本内容 | 遇 `img` / `area` / `input[type=image]` | 依次查 alt → aria-label → aria-labelledby → title | 文档流内无任何替代文本 → 违规（高）；`alt=""` 且无 `role=presentation`/`aria-hidden` → 提示；标了装饰 → 不报 | `src/rules/r01_1_1_1.mjs` | P01/P09/P11 + labels.csv |
| R-A11Y-05 | 1.3.1 标题层级 | 遇 h1~h6 | 按文档序取标题序列 | 相邻下降 ≥2 级 → 违规（中）；标题内容为空 → 违规（中）；首个标题不是 h1 → 提示 | `src/rules/r02_1_3_1.mjs` | P02/P05/P09 |
| R-A11Y-06 | 1.4.3 文本对比度 | 元素含可见文本 | 取前景与最近实色背景，算相对亮度比；违规时给同色相下调的建议值 | 正常 <4.5 → 违规（高）；大字（≥24px，或 ≥18.66px 且 ≥700）<3.0 → 违规（高）；背景图 / 渐变 / 前景或背景带 alpha 三种各算一次待人工 | `src/rules/r03_1_4_3.mjs`、`src/rules/contrast.mjs` | 4 个边界值 + P04/P05/P07/P08 |
| R-A11Y-07 | 1.4.11 非文本对比度 | 遇控件边框、图标按钮、SVG 图形 | 取边界色与**相邻**背景算比值 | <3.0 → 违规（高）；边框 none/transparent → 待人工；装饰不报 | `src/rules/r04_1_4_11.mjs` | P04 / P06 / R03 |
| R-A11Y-08 | 2.1.1 键盘可达 | 元素带 click / `role=button` / 原生 button | 判可聚焦性与键盘处理 | 可点击但不可聚焦且无键盘处理 → 违规（高）；`tabindex>0` → 提示；`disabled` 不算可点击 | `src/rules/r05_2_1_1.mjs` | P06 / R03 |
| R-A11Y-09 | 2.4.1 绕过区块 | 页面含 nav 或可聚焦 >20 | 查 skip link 与 main landmark | 无跳转入口且可聚焦 >20 → 违规（中）；有 nav 无 main → 提示 | `src/rules/r06_2_4_1.mjs` | P02 / R02 |
| R-A11Y-10 | 2.4.4 链接目的 | 遇 `a` / `button` | 查可及名称是否属歧义集，有无名称补充 | 歧义集（点击这里/这里/更多/详情/链接）且无补充 → 违规（低） | `src/rules/r07_2_4_4.mjs` | P02 / P09 / R02 / R03 |
| R-A11Y-11 | 3.3.1 错误识别 | 错误态控件（`aria-invalid` / class 含 error） | 查提示是否只靠颜色 | 仅颜色变化 → 违规（中）；有文字但未 `aria-describedby` → 提示 | `src/rules/r08_3_3_1.mjs` | P03 / P10 / R03 |
| R-A11Y-12 | 3.3.2 标签与说明 | 遇 input / textarea / select | 查 label[for] / 包裹 label / aria-label / aria-labelledby / title | 无任何可及名称 → 违规（高）；只有 placeholder → 违规（高） | `src/rules/r09_3_3_2.mjs` | P03 / R01 / R03 |
| R-A11Y-13 | 4.1.2 名称角色值 | 自定义控件或任意 `aria-*` | 校验 role、可及名称、aria 枚举 | 自定义按钮无 role 或无名 → 违规（高）；aria 取值非法 → 违规（高）；取值合法但语义不符 → 提示 | `src/rules/r10_4_1_2.mjs` | P01 / P03 / R01 / R03 |
| R-A11Y-14 | 分级与去重 | 命中产生后 | 三区 + 三档；同元素同规则合并 | 档次只由规则决定（高：1.1.1/1.4.3/1.4.11/2.1.1/3.3.2/4.1.2；中：1.3.1/2.4.1/3.3.1；低：2.4.4）；同元素同规则 1 条；同组件同缺陷再并 1 条并记命中次数 | `src/verdict/severity.mjs`、`src/verdict/dedupe.mjs` | P11 去重页 + `tools/verify-p1.mjs` |
| R-A11Y-15 | 结果呈现与定位 | 审计完成 | 三栏界面：数据集 / 画布 + 描边 / 三区清单与详情 | 三区条数之和 = 总数且互不交叉；点条目滚到元素并描 2 px；高亮层不写入被测文档；四类空错态各有文案 | `src/ui/*`、`src/server.mjs` | `tools/verify-p2.mjs` + `evidence/shots/` |
| R-A11Y-16 | 报告导出与回归对比 | 导出或带基线重跑 | 出 JSON 与 Markdown；与上一份比 | JSON 字段完整率 100%；"修复 + 残留 = 基线"且"新增 + 残留 = 本次" | `src/report/json.mjs`、`src/report/markdown.mjs`、`src/report/regress.mjs` | `tests/unit/verdict.test.mjs`、`tools/verify-p3.mjs` |
| R-A11Y-17 | 候选补丁的规则裁决 | 送入候选补丁 | 在渲染副本上应用补丁，十条规则全量重跑，比对前后集合 | 三条同时满足才接受：目标全消失、新引入 = 0、其余集合完全相等；只允许改属性值与样式声明；被拒不写任何文件 | `src/verdict/patch.mjs`、`src/ports/browser-port.mjs` | `data/patches/p01~p07.json` + `tools/verify-p3.mjs` |
| R-A11Y-18 | 人工裁定（最小版） | 读 `decisions.json` | 把待人工条目改判为违规或通过，打 `adjudicated` 标记 | 三区模型不变、计数重算自洽；定位符对不上记过期不改数；文件损坏整体回退 | `src/verdict/decisions.mjs` | `data/decisions/decisions.json` + `tests/unit/verdict.test.mjs` |
| R-A11Y-19 | 工具自检 | 门禁 | 用 A11yGate 审自己的 `src/ui/index.html` | 0 高危 0 中危 | `tools/verify-p5.mjs` | `evidence/self-audit.json` |

## 二、非功能约束（9 条）

| 指标 | 阈值 | 实测 | 落点 |
| --- | --- | --- | --- |
| 单页审计耗时 | 常规页 ≤800 ms、边界页（元素数 ≥10 000）≤2 s，均不含浏览器启动（分档理由见 spec/变更申请-02.md） | 常规页 110–150 ms；P12 边界页开发机 652–710 ms、组员机器 1 298–1 815 ms | `evidence/perf.json` |
| 一次裁决耗时 | ≤1.6 s（基线 + 副本） | 开发机 58–107 ms | `evidence/perf.json` |
| 冷启动 | ≤10 s 到可审计 | 约 3.4 s | `src/ports/browser-port.mjs` |
| 离线 | 外部请求 = 0 | 0（只允许 file:// 与回环） | `src/ports/network-guard.mjs` |
| 只读 | 被测文件与 DOM 快照哈希前后相等 | 均相等 | `src/collect/collector.mjs` |
| 幂等 | 同页两次违规集合相等 | 12 页逐页验过 | `tools/verify-p1.mjs` |
| 可解释 | 每条命中四字段齐全 | 100%（`meta.fieldCompleteness`） | `src/audit.mjs` |
| 待人工率 | ≤30% | 仿真实页 2/31 = 6.5% | `tools/metrics.mjs` |
| 异常不白屏 | 四类错误码 + 人话文案 | 四类都验过 | `src/ui/app.js`、`tests/contract/collector.test.mjs` |

## 三、错误码与拒绝码

- 页面四码：`PAGE_LOAD_FAILED`（路径不对或没有读权限）、`PAGE_TIMEOUT`（5 秒内没渲染完）、`PAGE_EMPTY`（文件是空的）、`PAGE_ENCODING`（编码不是 UTF-8）。
- 裁决四码：`TARGET_REMAINS`（目标没消失）、`NEW_VIOLATION`（新引入）、`SET_CHANGED`（其余集合变了）、`STRUCTURE_CHANGED`（动了结构或用了不允许的属性）。
- 裁定三态：`adjudicated`（已裁定）、`STALE`（定位符对不上）、`DECISIONS_INVALID`（文件损坏整体回退）。

## 四、Non-goals（写清不做，避免范围膨胀）

1. 不覆盖 WCAG 2.1 全量 50 条，只做十条；其余不判。
2. 不做背景图 / 渐变 / 伪元素取样，一律进待人工，按 R-A11Y-06 三种原因分别登记、互不合并。
3. 不审交互态（hover / focus / 展开后 / 弹窗内），只审初始渲染态。
4. 不穿透 shadow DOM；iframe 只审第一层（外层文档）。
5. 不写回被测原文件：补丁只在渲染出来的副本上应用，原文件字节不动。
6. 不做移动端、不做原生 App、不做批量并发（并发与目录批量按 Should 处理，本期不做）。
