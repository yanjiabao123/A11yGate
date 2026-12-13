# A11yGate · AI 生成页面的可访问性验收台

离线可跑、判定可算、结论可拒。输入一个本地 `.html`（或 `127.0.0.1` 上的页面），在浏览器里渲染后按十条 WCAG 2.1 AA 准则逐元素判定，结果分**三区**（违规 / 提示 / 待人工）；对候选修复补丁做**裁决**：目标消失、新引入为零、其余不变，三条全过才接受。

> 这不是给"人写错的页面"挑错，也不是给 AI 生成的页面提个醒，而是给它设一道过不去的关口：检测是前置，**裁决才是本体**。

---

## 一、现在能跑出什么

| 维度 | 结果 |
| --- | --- |
| 规则 | 十条准则 10/10 收口，阈值全在 `rules.json` |
| 数据集 | 18 页（12 故障 + 3 合规 + 3 仿真实）+ 3 份真实页快照 + 7 版补丁 + 100 行标注 |
| 指标 | 自证层召回 32/32、泛化层 26/26、合规页 0 条、待人工率 6.5%、裁决 7/7 |
| 单页耗时 | 常规页 110–150 ms（上限 800 ms）；P12 边界页（3.9 MB / 21 414 元素）开发机 652–710 ms、组员机器 1 298–1 815 ms（边界页上限 2 s，见 spec/变更申请-02.md）；逐页实测见 evidence/perf.json |
| 一次性裁决 | 开发机 58–107 ms（上限 1.6 s） |
| 非功能 | 外部请求 0、只读哈希相等、同页两次幂等 |
| 自检 | 用工具审自己的界面：0 高危 0 中危 0 提示 0 待人工 |

---

浏览器不用单独装：启动时依次试 Playwright 自带 Chromium、系统 Edge、系统 Chrome，Windows 上有 Edge 就能跑，不需要先跑 `playwright install`。三个都起不来时门禁会明确报失败，不会假绿。

## 二、命令

```powershell
# 全量（逻辑层 + 六道门禁 + 自检），输出同时落 evidence/final.txt
.\run-tests.cmd            # Windows
./run-tests                # Git Bash / WSL

# 单页审计（人读 / 机器读）
node src/cli.mjs data/pages/fault/P04.html
node src/cli.mjs data/pages/fault/P04.html --json

# 导出 JSON + Markdown（同时落盘）
node src/cli.mjs data/pages/fault/P04.html --out evidence/exports

# 与上一份结果比（修复 / 新增 / 残留）
node src/cli.mjs data/pages/fault/P04.html --baseline evidence/exports/P04.report.json

# 裁决一版候选补丁（接受退出码 0，拒绝退出码 3）
node src/cli.mjs data/pages/fault/P03.html --patch data/patches/p04.json

# 人工裁定（R-18 最小版）
node src/cli.mjs data/pages/fault/P07.html --decisions data/decisions/decisions.json

# 界面（三栏 + 描边 + 四态）
node src/server.mjs         # 然后开 http://127.0.0.1:3200

# 重新出界面截图（需要先起服务）
node tools/capture-shots.mjs
```

---

## 三、目录

```
src/
  audit.mjs            审计流水线（CLI / 服务 / 裁决共用）
  cli.mjs              命令行入口（审计 / 导出 / 基线 / 裁决 / 裁定）
  server.mjs           界面服务与六个接口
  collect/collector.mjs  接入校验、四类错误码、只读复算、快照哈希
  snapshot/locator.mjs   结构路径 + 文本前 12 字指纹
  rules/               十条规则各一个文件 + contrast.mjs + shared.mjs
  verdict/             定级 / 去重 / 补丁裁决 / 人工裁定
  report/              Markdown 报告 + 回归对比
  ports/               采集口 / 假快照口 / 时钟 / 请求拦截
  ui/                  三栏界面（原生 JS，无构建）
data/
  pages/fault|clean|real  数据集
  patches/p01..p07.json   7 版补丁样本（3 正 4 反）
  labels/labels.csv       100 行标注
  decisions/decisions.json 人工裁定样本
tools/
  verify-p1..p5.mjs    独立门禁（产品侧维护，执行方不许改）
  metrics.mjs          两层指标 + 待人工率 + 裁决正确率
  gen-p12.mjs          P12 巨型页生成器
  gen-labels.mjs       标注表生成器
  capture-shots.mjs    界面四态取证
spec/                  选题说明 v1.3 / 修订回执 / 变更申请 / 数据集清单
docs/                  SRS / 设计 / 测试计划 / 测试记录 / 映射表 / 复盘 / 答辩脚本
evidence/              baseline.txt / final.txt / metrics.json / perf.json / self-audit.json / shots/
```

---

## 四、口径与限制（写在明处）

1. 只做 WCAG 2.1 AA 的**十条子集**，不覆盖全量 50 条；与 axe 比覆盖面是子集，差异在检测之后的裁决闭环。
2. 待人工单列、不算违规：背景图 / 渐变 / 半透明三种"算不出实色"的情况交给人工，不猜。
3. 只审**初始渲染态**：不审 hover / 展开 / 弹窗；不穿透 shadow DOM；iframe 只审第一层。
4. 补丁只允许改**属性值与样式声明**；增删节点、换标签、改嵌套一律拒（会动定位符，基线失效）。
5. 泛化层用的是 3 个**仿真实页**（标注由埋点设计给出，非盲标）；另有 3 份真实页离线快照（data/pages/web/）只作存在性抽查，不进召回分母。\n6. 颜色解析只认 hex / rgb() / rgba() / 三个具名色：真页若用 oklch() / color-mix()（IANA 首页就有 22 处）一律进待人工，不猜底色。
6. 批量并发未做（按 Should 处理），只支持单页；4 MB 以上的页面会被体积上限拦下。

---

## 五、门禁

| 门禁 | 命令 | 判据 |
| --- | --- | --- |
| 逻辑层 | `node --test` | 30 条全绿，≤10 s |
| P1 | `node tools/verify-p1.mjs` | 12 页计数 + 幂等、注册表 10/10、无阈值字面量 |
| P2 | `node tools/verify-p2.mjs` | 三区不交叉、描边落点、四态、高亮不写文档 |
| P3 | `node tools/verify-p3.mjs` | 7 版补丁结论、≤1.6 s、原文件不改、导出与回归 |
| P4 | `node tools/verify-p4.mjs` | 数据集齐备、合规页 0、待人工率、单页耗时分档（常规 ≤800 ms / 边界 ≤2 s） |
| P5 | `node tools/verify-p5.mjs` | 文档六件、映射表 19 行、自检 0 高危 0 中危 |

任何一道红，`.\run-tests.cmd` 的退出码就非 0，可以直接挂到流水线上。
