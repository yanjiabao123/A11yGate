"""生成 A11yGate 答辩 PPT（16:9，13 页，全可编辑文本与表格）。"""

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.util import Inches, Pt
from pathlib import Path

NAVY = RGBColor(0x12, 0x30, 0x4A)
INK = RGBColor(0x1A, 0x1C, 0x1F)
GREY = RGBColor(0x5A, 0x61, 0x69)
LIGHT = RGBColor(0xF2, 0xF5, 0xF8)
ACCENT = RGBColor(0x2F, 0x6F, 0x4F)
DANGER = RGBColor(0xC0, 0x39, 0x2B)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "evidence" / "shots"
OUT = ROOT / "docs" / "无敌暴龙战士_项目介绍PPT.pptx"

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
BLANK = prs.slide_layouts[6]


def slide():
    return prs.slides.add_slide(BLANK)


def textbox(page, left, top, width, height, text, size=18, bold=False, color=INK, align=PP_ALIGN.LEFT, spacing=1.25):
    box = page.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = True
    lines = text.split("\n")
    for index, line in enumerate(lines):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.alignment = align
        paragraph.line_spacing = spacing
        run = paragraph.add_run()
        run.text = line
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color
        run.font.name = "Microsoft YaHei"
    return box


def rect(page, left, top, width, height, fill, line=None):
    from pptx.enum.shapes import MSO_SHAPE

    shape = page.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    shape.fill.solid()
    shape.fill.fore_color.rgb = fill
    if line is None:
        shape.line.fill.background()
    else:
        shape.line.color.rgb = line
    shape.shadow.inherit = False
    return shape


def header(page, kicker, title):
    rect(page, 0, 0, 13.333, 1.15, NAVY)
    textbox(page, 0.55, 0.12, 11.9, 0.35, kicker, size=12, color=RGBColor(0xB8, 0xC6, 0xD4))
    textbox(page, 0.55, 0.38, 11.9, 0.6, title, size=26, bold=True, color=WHITE)


def table(page, rows, left, top, width, col_widths, head_size=12, body_size=11, row_height=0.34):
    from pptx.util import Emu

    shape = page.shapes.add_table(len(rows), len(rows[0]), Inches(left), Inches(top), Inches(width), Inches(row_height * len(rows)))
    tbl = shape.table
    total = sum(col_widths)
    for index, width_ratio in enumerate(col_widths):
        tbl.columns[index].width = Emu(int(Inches(width) * width_ratio / total))
    for r, row in enumerate(rows):
        tbl.rows[r].height = Inches(row_height)
        for c, value in enumerate(row):
            cell = tbl.cell(r, c)
            cell.text = ""
            frame = cell.text_frame
            frame.word_wrap = True
            paragraph = frame.paragraphs[0]
            run = paragraph.add_run()
            run.text = str(value)
            run.font.name = "Microsoft YaHei"
            run.font.size = Pt(head_size if r == 0 else body_size)
            run.font.bold = r == 0
            run.font.color.rgb = WHITE if r == 0 else INK
            cell.fill.solid()
            cell.fill.fore_color.rgb = NAVY if r == 0 else (WHITE if r % 2 else LIGHT)
            cell.margin_left = Inches(0.06)
            cell.margin_right = Inches(0.06)
            cell.margin_top = Inches(0.02)
            cell.margin_bottom = Inches(0.02)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
    return tbl


def bullets(page, left, top, width, height, items, size=15, color=INK, spacing=1.45):
    box = page.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = True
    for index, item in enumerate(items):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.line_spacing = spacing
        run = paragraph.add_run()
        run.text = f"· {item}"
        run.font.size = Pt(size)
        run.font.color.rgb = color
        run.font.name = "Microsoft YaHei"
    return box


# 1 封面
page = slide()
rect(page, 0, 0, 13.333, 7.5, NAVY)
textbox(page, 0.9, 2.0, 11.5, 0.4, "人工智能工程实践 · 大作业答辩", size=15, color=RGBColor(0xB8, 0xC6, 0xD4))
textbox(page, 0.9, 2.5, 11.5, 1.0, "A11yGate", size=54, bold=True, color=WHITE)
textbox(page, 0.9, 3.5, 11.5, 0.6, "AI 生成页面的可访问性验收台", size=26, color=WHITE)
textbox(page, 0.9, 4.35, 11.5, 0.5, "十条 WCAG 2.1 AA 准则 · 三区结果 · 补丁裁决", size=17, color=RGBColor(0x9F, 0xC5, 0xB0))
textbox(
    page,
    0.9,
    5.6,
    11.5,
    1.2,
    "小组：无敌暴龙战士　｜　贾宏亮（组长·开发）　闫嘉宝（产品）　刘书涵（设计）　李浩森（测试）　夏中实（质量）\n2026-12-06　｜　离线可跑 · 无外部服务 · 常规页审计 110–150 ms",
    size=13,
    color=RGBColor(0xC8, 0xD3, 0xDD),
)

# 2 问题
page = slide()
header(page, "问题", "AI 一秒钟生成页面，但没人保证对比度够")
textbox(page, 0.6, 1.55, 12.1, 1.0, "生成侧不缺工具，缺的是一道过不去的关口。", size=22, bold=True, color=ACCENT)
bullets(
    page,
    0.65,
    2.5,
    12.0,
    3.4,
    [
        "这段灰字是 4.48:1，写在屏幕上人手看不出，低于 4.5 就是不合格 —— 要算出来。",
        "模型给的修复补丁看着对，可能顺手删掉了一个 aria-label，把 3.3.2 弄出来 —— 要重跑才知道。",
        "背景是图片、渐变、半透明时，谁也算不实 —— 要说清判不了，不能猜一个值。",
        "十道题里九道在“造东西”，没有一道问“造出来的东西合不合格”。",
    ],
    size=17,
)
rect(page, 0.65, 5.95, 12.0, 0.9, LIGHT)
textbox(
    page,
    0.85,
    6.12,
    11.6,
    0.6,
    "本组的回答：检测是前置，裁决才是本体 —— 目标消失、新引入为零、其余不变，三条全过才签字。",
    size=15,
    bold=True,
    color=NAVY,
)

# 3 位置
page = slide()
header(page, "选题定位", "我们不做又一个检测器，我们做签字那一端")
rows = [
    ["对照", "它做什么", "本题的差别"],
    ["axe / Lighthouse", "报完就结束，修复由人做，做没做对没人验", "把闭环补上：补丁在副本上重跑，三条判据决定接受或拒绝"],
    ["钢材缺陷检测", "模型从像素里找异常，要标注集与训练", "规则从 DOM 里判合规，要准则口径与正反用例；前者看 mAP，后者看召回与误报"],
    ["网页运行代码", "执行用户代码，风险在沙箱与超时", "一行代码都不执行，只读结构与计算样式，风险在规则判错"],
]
table(page, rows, 0.6, 1.6, 12.1, [2.2, 4.2, 5.7], head_size=13, body_size=12, row_height=0.95)
textbox(page, 0.6, 5.6, 12.1, 1.2, "覆盖面我们承认是子集（十条 vs 几十条）。争的不是覆盖多少条，是 AI 改完以后谁来签字。", size=17, bold=True, color=ACCENT)

# 4 一句话
page = slide()
header(page, "一句话讲清产品", "选一个页面，六步出结论")
steps = [
    ("1 选页", "本地 .html\n或 127.0.0.1"),
    ("2 渲染", "冻结动画\n等字体就绪"),
    ("3 判定", "十条准则\n逐元素算"),
    ("4 三区", "违规 / 提示\n待人工"),
    ("5 定位", "滚到元素\n描 2 px 边"),
    ("6 裁决", "补丁重跑\n三条判据"),
]
for index, (title, body) in enumerate(steps):
    left = 0.55 + index * 2.08
    rect(page, left, 1.75, 1.9, 2.3, LIGHT, NAVY)
    textbox(page, left + 0.12, 1.9, 1.66, 0.5, title, size=16, bold=True, color=NAVY)
    textbox(page, left + 0.12, 2.5, 1.66, 1.3, body, size=13, color=GREY, spacing=1.4)
textbox(page, 0.6, 4.4, 12.1, 0.9, "结果模型一条命中长这样：准则号 · 定位符 · 实测值 · 期望值 · 证据 · 建议值", size=16, bold=True)
textbox(
    page,
    0.6,
    4.95,
    12.1,
    1.8,
    '1.4.3　body>main>div>article:nth-child(1)>p:nth-child(3)｜这条说明是补充信息\n实测 4.48 / 期望 4.5　建议 color #777777 → #767676（4.54:1）',
    size=14,
    color=NAVY,
    spacing=1.5,
)

# 5 三个机制
page = slide()
header(page, "三个核心机制", "算出来 · 重跑出来 · 明说判不了")
cards = [
    ("算出来", "四个边界值都钉在用例里", "4.48 违规 / 4.54 通过 / 3.03 大字通过 / 2.85 大字不过；建议色 #777777 → #767676 代回 4.54", ACCENT),
    ("重跑出来", "裁决不做剪枝，全量十条", "改一色同时落在 1.4.3 与 1.4.11，删一个 aria-label 同时落在 3.3.2 与 4.1.2，“受影响”集合圈不准", NAVY),
    ("明说判不了", "三种待人工各算一次，不合并", "背景是图 / 是渐变 / 前景或背景带 alpha：宁可少报，把不确定显式交给人", DANGER),
]
for index, (title, sub, body, color) in enumerate(cards):
    top = 1.65 + index * 1.85
    rect(page, 0.6, top, 0.16, 1.6, color)
    textbox(page, 0.95, top, 3.0, 0.5, title, size=22, bold=True, color=color)
    textbox(page, 0.95, top + 0.55, 3.3, 0.45, sub, size=14, bold=True, color=INK)
    textbox(page, 4.35, top + 0.12, 8.3, 1.4, body, size=15, color=GREY, spacing=1.45)

# 6 十条准则
page = slide()
header(page, "口径", "十条准则、三档、三区（阈值只在 rules.json 里）")
rows = [
    ["准则", "判什么", "违规条件", "档"],
    ["1.1.1", "非文本内容", "文档流内且无任何替代文本", "高"],
    ["1.3.1", "标题层级", "相邻下降 ≥2 级；标题为空", "中"],
    ["1.4.3", "文本对比度", "正常 <4.5；大字 <3.0", "高"],
    ["1.4.11", "非文本对比度", "边框 / 图标 <3.0", "高"],
    ["2.1.1", "键盘可达", "可点击但不可聚焦且无键盘处理", "高"],
    ["2.4.1", "绕过区块", "无跳过入口且可聚焦 >20", "中"],
    ["2.4.4", "链接目的", "歧义文本且无名称补充", "低"],
    ["3.3.1", "错误识别", "仅颜色变化", "中"],
    ["3.3.2", "标签与说明", "无名称；只有 placeholder", "高"],
    ["4.1.2", "名称角色值", "无 role / 无名；aria 取值非法", "高"],
]
table(page, rows, 0.6, 1.55, 8.2, [1.1, 2.4, 4.5, 0.7], head_size=12, body_size=11, row_height=0.42)
rect(page, 9.15, 1.55, 3.55, 4.6, LIGHT)
textbox(page, 9.35, 1.7, 3.15, 0.4, "三区不交叉", size=15, bold=True, color=NAVY)
textbox(page, 9.35, 2.15, 3.15, 3.8, "违规：进总数、进召回分母\n提示：单列，不进违规总数\n待人工：单列，不进任何分母\n\n违规 = 三档之和\n三区之和 = 总条目", size=13, color=GREY, spacing=1.6)

# 7 裁决
page = slide()
header(page, "本体", "裁决：三条判据、四个拒绝码、58–107 ms")
rect(page, 0.6, 1.6, 6.0, 3.9, LIGHT)
textbox(page, 0.85, 1.75, 5.5, 0.4, "三条同时满足才接受", size=17, bold=True, color=ACCENT)
textbox(
    page,
    0.85,
    2.25,
    5.5,
    3.0,
    "① 目标违规全部消失\n② 新引入违规 = 0\n③ 其余违规集合与基线完全相等\n\n只允许改属性值与样式声明：\n增删节点、换标签、改嵌套一律拒\n（会动定位符，裁决基线失效）",
    size=15,
    color=INK,
    spacing=1.6,
)
rows = [
    ["拒绝码", "含义"],
    ["TARGET_REMAINS", "目标没消失"],
    ["NEW_VIOLATION", "引入了新违规"],
    ["SET_CHANGED", "其余集合变了"],
    ["STRUCTURE_CHANGED", "动了结构或用了不允许的属性"],
]
table(page, rows, 6.95, 1.6, 5.75, [2.4, 3.35], head_size=13, body_size=12, row_height=0.55)
textbox(page, 0.6, 5.75, 12.1, 1.1, "7 版补丁：3 接受（p01–p03）、4 拒绝（四个拒绝码各一条）；被拒不写任何文件。", size=16, bold=True, color=NAVY)

# 8 架构
page = slide()
header(page, "设计与决策", "六块各有接口，三个口子换来可测性")
rows = [
    ["模块", "职责", "关键决策"],
    ["ports（采集 / 时钟 / 请求）", "真 Playwright 与假快照两套实现", "D-05：规则用例不启浏览器，30 条 141 ms"],
    ["collect + snapshot", "四类错误码、只读复算、定位符", "D-06：结构路径 + 文本 12 字指纹，幂等"],
    ["rules（十条 + contrast）", "纯函数，阈值只从配置读", "D-01：不接 axe，自研才拿得到中间量"],
    ["verdict（定级 / 去重 / 裁决 / 裁定）", "三档、两层合并、三条判据", "D-07：裁决全量重跑，不做剪枝"],
    ["report（JSON / MD / 回归）", "同源导出 + 修复·新增·残留", "报告数字与结果模型同源，不是抄的"],
    ["ui + server", "三栏、描边、四态、六接口", "D-09：描边在父文档，iframe 撑到整页高"],
]
table(page, rows, 0.6, 1.55, 12.1, [3.0, 4.4, 4.7], head_size=12, body_size=11, row_height=0.62)
textbox(page, 0.6, 6.0, 12.1, 1.0, "一次性能改动：快照改为回传 JSON 字符串（对象克隆 2.6 s → 30 ms），4 MB 页从 3.5 s 降到 0.65 s。", size=14, bold=True, color=DANGER)

# 9 数据与指标
page = slide()
header(page, "证据", "两层指标分开报，不许用一个数盖两种证据")
rows = [
    ["层", "样本", "召回", "误报"],
    ["规则自证层", "12 故障页 / 32 条违规标注", "32/32 = 100%", "0/36 = 0%"],
    ["泛化层", "3 仿真实页 / 26 条违规标注", "26/26 = 100%", "0/29 = 0%"],
    ["合规页", "3 页（误报基线）", "—", "报出 0 条"],
    ["裁决", "7 版补丁", "正确 7/7", "—"],
    ["待人工率", "仿真实页合计", "2/31 = 6.5%", "上限 30%"],
]
table(page, rows, 0.6, 1.55, 8.4, [2.2, 3.3, 1.8, 1.6], head_size=12, body_size=12, row_height=0.6)
rect(page, 9.3, 1.55, 3.4, 4.1, LIGHT)
textbox(page, 9.5, 1.7, 3.0, 0.4, "数字要带的局限", size=15, bold=True, color=DANGER)
textbox(
    page,
    9.5,
    2.15,
    3.0,
    3.3,
    "① 匹配按「页 × 准则 × 区」条数配对\n② 标签由造页清单与埋点设计给出\n③ 泛化层用仿真实页，属弱证据\n④ 另做一轮独立口径复核（AI 双人 + 仲裁）：召回 25/25，5 条误报核过全是计数口径差",
    size=12,
    color=GREY,
    spacing=1.5,
)
textbox(page, 0.6, 5.85, 12.1, 0.9, "单页审计分档判：常规页 110–150 ms（上限 800）；P12 边界页开发机 652–710 ms、组员机器 1 298–1 815 ms（上限 2 s）；逐页实测见 evidence/perf.json。", size=15, bold=True, color=NAVY)

# 10 界面
page = slide()
header(page, "界面", "三栏 + 描边 + 四类空错态，高亮不写被测文档")
page.shapes.add_picture(str(SHOTS / "03b-fit-50.png"), Inches(0.55), Inches(1.45), width=Inches(6.55))
page.shapes.add_picture(str(SHOTS / "07-verdict-reject.png"), Inches(7.25), Inches(1.45), width=Inches(5.6))
textbox(page, 0.55, 5.55, 6.55, 1.4, "左：数据集与补丁入口　中：页面画布与描边（50% 缩放，边框仍 2 px）\n右：三区清单与详情", size=13, color=GREY, spacing=1.4)
textbox(page, 7.25, 5.55, 5.6, 1.4, "裁决面板：三条判据逐条打勾/打叉，拒绝原因逐条指向准则号与定位符，点一条就定位到元素。", size=13, color=GREY, spacing=1.4)

# 11 测试与门禁
page = slide()
header(page, "质量", "六道门禁，一条命令跑完，退出码直接进流水线")
rows = [
    ["门禁", "跑什么", "判据", "实测"],
    ["逻辑层", "30 条 node:test", "全绿 ≤10 s", "141 ms"],
    ["P1", "12 页计数 + 幂等 + 注册表 + 去重", "33 项", "33/33"],
    ["P2", "三栏 + 描边 + 四态 + 高亮不写文档", "15 项", "15/15"],
    ["P3", "7 版补丁 + 导出 + 回归", "28 项", "28/28"],
    ["P4", "数据集 + 合规页 + 待人工率 + 耗时", "13 项", "13/13"],
    ["P5", "文档六件 + 映射表 19 行 + 自检", "13 项", "13/13"],
]
table(page, rows, 0.6, 1.55, 12.1, [1.4, 5.6, 2.4, 2.7], head_size=12, body_size=12, row_height=0.55)
textbox(page, 0.6, 5.6, 12.1, 1.2, "自检（R-19）：用 A11yGate 审自己的界面，第一轮报出 10 条高危 —— 逐条改完才是 0 高危 0 中危 0 提示 0 待人工。", size=15, bold=True, color=ACCENT)

# 12 分工与阶段
page = slide()
header(page, "过程", "五条线并行，六个阶段滚动交付")
rows = [
    ["角色", "成员", "本期负责", "交付件"],
    ["产品", "闫嘉宝", "口径、三区与裁决判据、需求卡、追溯", "SRS、映射表"],
    ["设计", "刘书涵", "三栏布局、描边、详情面板、四态", "设计文档、UI 卡"],
    ["开发", "贾宏亮", "采集、定位、十条规则、裁决器、导出", "代码、契约卡"],
    ["测试", "李浩森", "18 页数据集、7 版补丁、两层指标", "测试计划、证据包"],
    ["质量", "夏中实", "非功能逐条核对、离线与只读、门禁", "门禁报告"],
]
table(page, rows, 0.6, 1.55, 7.6, [1.1, 1.4, 3.3, 1.8], head_size=12, body_size=11, row_height=0.62)
rows2 = [
    ["阶段", "内容"],
    ["P0", "骨架 + 1 条规则"],
    ["P1", "十条规则 + 定级去重"],
    ["P2", "三栏 + 描边 + 四态"],
    ["P3", "裁决 + 导出 + 回归"],
    ["P4", "数据集 + 两层指标"],
    ["P5", "文档六件 + 自检 + PPT"],
]
table(page, rows2, 8.6, 1.55, 4.1, [1.1, 3.0], head_size=12, body_size=11, row_height=0.5)

# 13 收尾
page = slide()
header(page, "收尾", "我们做完了什么，还差什么")
textbox(page, 0.6, 1.55, 6.0, 0.4, "已经交付", size=18, bold=True, color=ACCENT)
bullets(
    page,
    0.6,
    2.05,
    6.0,
    3.9,
    [
        "19 条需求全部落地，映射表 19 行 100% 指到文件",
        "十条规则 10/10，三区与三档口径冻结",
        "7 版补丁裁决，四个拒绝码各验一条",
        "18 页数据集 + 100 行标注 + 两层指标",
        "6 道门禁 + 一条命令跑完，退出码可用",
        "自检：自己的界面 0 高危 0 中危",
    ],
    size=14,
)
textbox(page, 6.9, 1.55, 6.0, 0.4, "还差什么（写进 Non-goals）", size=18, bold=True, color=DANGER)
bullets(
    page,
    6.9,
    2.05,
    6.0,
    3.9,
    [
        "真实页快照：本期用 3 个仿真实页替代，需联网另存后盲标",
        "标注非盲标：自证层由造页清单给出",
        "批量与 8 并发未做（按 Should 处理）",
        "iframe 只审一层，不穿透 shadow DOM",
        "只审初始渲染态，不审 hover / 展开态",
    ],
    size=14,
)
rect(page, 0.6, 6.05, 12.1, 0.95, NAVY)
textbox(
    page,
    0.85,
    6.22,
    11.6,
    0.6,
    "比的不是覆盖多少条，是 AI 改完以后谁来签字。",
    size=20,
    bold=True,
    color=WHITE,
)

OUT.parent.mkdir(parents=True, exist_ok=True)
prs.save(OUT)
print(f"saved: {OUT}  slides={len(prs.slides.__iter__.__self__._sldIdLst)}")
