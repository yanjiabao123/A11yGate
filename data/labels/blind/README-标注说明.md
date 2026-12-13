# 盲标作业说明（请先读这一页）

你手上这份活只有一件事：**打开页面，按十条准则判断哪里不合格，填进 CSV。**

## 一、先立三条规矩

1. **不许跑工具**：不要执行 `node src/cli.mjs`、不要开 `http://127.0.0.1:3200` 界面、不要看 `data/labels/labels.csv`。看过工具输出再标，标出来的数就是工具的自画像，等于没标。
2. **只写你看见的**：判断不了的（背景是图片 / 渐变 / 半透明）就写 `manual`，不要猜一个颜色去算。
3. **独立完成**：两个人各标各的，标完再对表；中途不要讨论某一页的结论。

## 二、要标的六页

| 页 | 说明 | 文件 |
| --- | --- | --- |
| R01 | 仿真实页 · 课程资源中心 | `data/pages/real/R01.html` |
| R02 | 仿真实页 · 校园新闻 | `data/pages/real/R02.html` |
| R03 | 仿真实页 · 教务系统 | `data/pages/real/R03.html` |
| W01 | 真实页 · info.cern.ch（1991 年第一个网站） | `data/pages/web/W01.html` |
| W02 | 真实页 · iana.org 首页 | `data/pages/web/W02.html` |
| W03 | 真实页 · iana.org/help/example-domains | `data/pages/web/W03.html` |

打开方式：直接双击文件用浏览器打开（都是离线快照，不联网）。

## 三、填表格式

表头固定六列（`A.csv` / `B.csv` 里已经写好，别改列名、别加列）：

`page,rule_id,element_desc,expected_zone,expected_severity,note`

| 列 | 怎么填 |
| --- | --- |
| page | 页号，只写 `R01` / `W02` 这种 |
| rule_id | 十条之一，如 `1.4.3`；判断"这一页这里没问题"的那行写 `-` |
| element_desc | 用你自己的话描述那个元素，如"页头右侧的放大镜图标按钮"。**不要写定位符**，那是工具生成的，你没有 |
| expected_zone | 写 `violation` / `hint` / `manual` / `pass`，写中文「违规 / 提示 / 待人工 / 通过」也认 |
| expected_severity | 只有 violation 要填：`high` / `mid` / `low`（或「高 / 中 / 低」）；其余留空 |
| note | 一句话理由，如"#777777 压白底不足 4.5" |

范例见同目录 `范例.csv`（交卷前把范例那三行删掉）。

## 四、标多少

- **先把该页所有高危找完**（1.1.1 / 1.4.3 / 1.4.11 / 2.1.1 / 3.3.2 / 4.1.2）；
- 再按页面从上到下的顺序，补前 5 条中低危（1.3.1 / 2.4.1 / 3.3.1 / 2.4.4）；
- 每页另外挑 3 个你觉得明显合规的元素，写 `rule_id` 为 `-`、`expected_zone` 为 `pass`、`element_desc` 写是哪个元素。这三行是给误报留分母的，别省。

## 五、时间预算

| 页 | 元素数 | 预计 |
| --- | --- | --- |
| R01–R03 | 50–90 | 每页 15–20 分钟 |
| W01 | 54 | 10 分钟 |
| W02 / W03 | 110–120 | 每页 25–30 分钟 |

一个人六页约 **2 小时**；两个人各 2 小时，加起来一下午能收工。

## 六、交卷

把 `A.csv` / `B.csv` 原样发回（文件名别改），由产品跑：

```powershell
node tools/label-score.mjs --a data/labels/blind/A.csv --b data/labels/blind/B.csv --out data/labels/blind
```

它会输出：两人一致的部分、分歧清单（`arbitration.csv`，由产品逐条裁定）、以及"盲标口径下的召回与误报"。

裁定完再把仲裁表喂回去：

```powershell
node tools/label-score.mjs --a data/labels/blind/A.csv --b data/labels/blind/B.csv --out data/labels/blind --arbitration data/labels/blind/arbitration.csv
```
