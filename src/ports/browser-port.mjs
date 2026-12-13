/**
 * 采集接口（D-05 三个可测性口子之一）：真 Playwright 与假快照两套实现。
 *
 * 两套实现返回同一形状的快照，规则层只认这个形状，因此规则用例可以完全不启浏览器。
 * 快照节点形状：
 *   { tag, text, attrs, style, labels?, labelledByText?, describedByText?, nextText?, children }
 *   text      元素自身直接文本（不含子元素），折叠空白后截断
 *   attrs     基础属性 + 全部 aria-*（含 role / href / tabindex / class / onclick 等）
 *   style     版面与对比度要用的计算样式（含边框三项、svg 的 fill 与 stroke）
 *   labels    与控件关联的 label 文本（浏览器算好的 el.labels），仅表单控件有
 *   nextText  后两个元素兄弟里第一个带文本的，仅表单控件有，给 3.3.1 判"附近有没有错误文字"
 *
 * 三个口子之外，本文件还提供两个只在真实现上有的能力：
 *   locatePaths(paths)          把定位符解回 DOM，取版面盒子（R-A11Y-15 描边用）
 *   capturePatched(url, ops)    在内存副本上应用补丁再快照（R-A11Y-17 裁决用），不写任何文件
 *
 * 性能约定（常规页 ≤800 ms、边界页 ≤2 s，见 spec/变更申请-02.md）：captureInPage 直接回传 JSON 字符串。
 * Playwright 对对象做逐属性结构化克隆，9.6 MB 快照要 2.6 s；序列化成字符串只要 30 ms。
 */

/** 注入页面执行的序列化函数。必须自包含：Playwright 会把源码送进页面，取不到闭包变量。 */
function captureInPage() {
  const EXTRA = `${'alt role title href type placeholder for id name class tabindex disabled checked selected multiple src onclick onkeydown onkeyup onkeypress'}`
    .split(' ')
    .filter(Boolean);
  const WANTED = new Set(EXTRA);
  const SVG = new Set([
    'svg',
    'g',
    'path',
    'circle',
    'rect',
    'line',
    'polyline',
    'polygon',
    'ellipse',
    'use',
    'text',
  ]);
  const CONTROL_TAGS = new Set(['input', 'select', 'textarea']);
  const MAX_TEXT = 120;
  const MAX_DEPTH = 200;

  const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

  const ownText = (el) => {
    let out = '';
    for (const child of el.childNodes) {
      if (child.nodeType === 3) out += child.nodeValue;
    }
    return squash(out).slice(0, MAX_TEXT);
  };

  const textOfIds = (raw) => {
    const ids = squash(raw).split(' ').filter(Boolean);
    const parts = [];
    for (const id of ids) {
      const target = document.getElementById(id);
      if (!target) continue;
      const t = squash(target.textContent);
      if (t) parts.push(t);
    }
    return parts.join(' ').slice(0, MAX_TEXT);
  };

  const labelsOf = (el) => {
    if (!el.labels) return '';
    return Array.from(el.labels)
      .map((label) => squash(label.textContent))
      .filter(Boolean)
      .join('|')
      .slice(0, MAX_TEXT);
  };

  const nextTextOf = (el) => {
    let node = el.nextElementSibling;
    let steps = 0;
    while (node && steps < 2) {
      const text = squash(node.textContent);
      if (text) {
        return {
          text: text.slice(0, MAX_TEXT),
          cls: squash(node.getAttribute('class')),
          tag: node.tagName.toLowerCase(),
        };
      }
      node = node.nextElementSibling;
      steps += 1;
    }
    return null;
  };

  const build = (el, depth) => {
    const cs = getComputedStyle(el);
    const attrs = {};
    for (const attr of el.attributes) {
      if (attr.name.startsWith('aria-') || WANTED.has(attr.name)) attrs[attr.name] = attr.value;
    }
    const tag = el.tagName.toLowerCase();
    const style = {
      display: cs.display,
      visibility: cs.visibility,
      opacity: cs.opacity,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      backgroundImage: cs.backgroundImage,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      borderTopWidth: cs.borderTopWidth,
      borderTopStyle: cs.borderTopStyle,
      borderTopColor: cs.borderTopColor,
    };
    if (SVG.has(tag)) {
      style.fill = cs.fill;
      style.stroke = cs.stroke;
    }

    // 空字段一律不写：巨型页 2 万节点，四个恒空字符串就是 8 万次无谓序列化。
    const node = { tag, text: ownText(el), attrs, style, children: [] };
    if (CONTROL_TAGS.has(tag)) {
      const labels = labelsOf(el);
      if (labels) node.labels = labels;
      node.nextText = nextTextOf(el);
    }
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = textOfIds(labelledBy);
      if (text) node.labelledByText = text;
    }
    const describedBy = el.getAttribute('aria-describedby');
    if (describedBy) {
      const text = textOfIds(describedBy);
      if (text) node.describedByText = text;
    }

    let count = 1;
    if (depth < MAX_DEPTH) {
      for (const child of el.children) {
        const built = build(child, depth + 1);
        node.children.push(built.node);
        count += built.count;
      }
    }
    return { node, count };
  };

  const root = build(document.documentElement, 0);
  return JSON.stringify({
    url: location.href,
    title: document.title,
    lang: document.documentElement.getAttribute('lang') || '',
    elementCount: root.count,
    documentHeight: Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0,
    ),
    documentWidth: Math.max(
      document.documentElement.scrollWidth,
      document.body ? document.body.scrollWidth : 0,
    ),
    root: root.node,
  });
}

/**
 * 注入页面执行的定位符解析：把 `tag:nth-child(k)` 逐级解回 DOM。
 * 与 snapshot/locator.mjs 的写法一一对应：k 是"在该父元素全部元素子节点中的 1 基序号"，
 * 因此 children[k-1] 即目标；首段只写标签名，按标签在同级里找唯一一个。
 */
function resolvePathsInPage(paths) {
  const resolve = (path) => {
    const segments = String(path).split('>').filter(Boolean);
    let current = document.documentElement;
    for (let i = 0; i < segments.length; i += 1) {
      const match = /^([a-zA-Z0-9-]+)(?::nth-child\((\d+)\))?$/.exec(segments[i]);
      if (!match) return null;
      const tag = match[1].toLowerCase();
      const nth = match[2] ? Number(match[2]) : null;
      const children = Array.from(current.children);
      let next = null;
      if (nth !== null) {
        const candidate = children[nth - 1];
        if (candidate && candidate.tagName.toLowerCase() === tag) next = candidate;
      } else {
        next = children.find((child) => child.tagName.toLowerCase() === tag) ?? null;
      }
      if (!next) return null;
      current = next;
    }
    return current;
  };

  return paths.map((path) => {
    const el = resolve(path);
    if (!el) return { path, found: false };
    const rect = el.getBoundingClientRect();
    return {
      path,
      found: true,
      x: Math.round(rect.left + window.scrollX),
      y: Math.round(rect.top + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      tag: el.tagName.toLowerCase(),
    };
  });
}

/**
 * 注入页面执行的补丁应用（R-A11Y-17）：只在内存里的活 DOM 上改属性与样式声明。
 * 结构性操作（restructure / 增删节点 / 换标签）在这里不存在对应分支 —— 裁决器在 Node 侧就先拒。
 */
function applyPatchInPage(ops) {
  const resolve = (path) => {
    const segments = String(path).split('>').filter(Boolean);
    let current = document.documentElement;
    for (let i = 0; i < segments.length; i += 1) {
      const match = /^([a-zA-Z0-9-]+)(?::nth-child\((\d+)\))?$/.exec(segments[i]);
      if (!match) return null;
      const tag = match[1].toLowerCase();
      const nth = match[2] ? Number(match[2]) : null;
      const children = Array.from(current.children);
      let next = null;
      if (nth !== null) {
        const candidate = children[nth - 1];
        if (candidate && candidate.tagName.toLowerCase() === tag) next = candidate;
      } else {
        next = children.find((child) => child.tagName.toLowerCase() === tag) ?? null;
      }
      if (!next) return null;
      current = next;
    }
    return current;
  };

  const APPLIED = [];
  for (const op of ops) {
    const el = resolve(op.path);
    if (!el) {
      APPLIED.push({ ...op, applied: false, reason: 'LOCATOR_MISSING' });
      continue;
    }
    if (op.kind === 'attr' || (op.property && String(op.property).startsWith('aria-'))) {
      const before = el.getAttribute(op.property);
      if (op.to === null || op.to === undefined) el.removeAttribute(op.property);
      else el.setAttribute(op.property, String(op.to));
      APPLIED.push({ ...op, applied: true, before });
      continue;
    }
    if (op.property) {
      const before = getComputedStyle(el).getPropertyValue(op.property).trim();
      el.style.setProperty(op.property, String(op.to));
      APPLIED.push({ ...op, applied: true, before });
      continue;
    }
    APPLIED.push({ ...op, applied: false, reason: 'NO_PROPERTY' });
  }
  return APPLIED;
}

function cloneSnapshot(snapshot) {
  return JSON.parse(JSON.stringify(snapshot));
}

/**
 * 启动浏览器：Playwright 自带 Chromium → 系统 Edge → 系统 Chrome，依次回退。
 *
 * 为什么要回退：交付包不带浏览器二进制，组员机器上 ms-playwright 缓存可能是空的
 * （没跑过 playwright install），此时自带 Chromium 根本不存在，六道门禁会全红。
 * Windows 几乎都自带 Edge，多数人还装了 Chrome，两者都是 Chromium 内核，
 * 渲染与计算样式口径一致，可以直接顶替。回退顺序写死，不做猜测式探测。
 *
 * 全部失败时抛错并带上每一路的失败原因，调用方必须把"浏览器没起来"报成失败，
 * 不许当成"没有违规"之类的通过结论。
 *
 * @returns {Promise<{browser: object, browserName: string}>}
 */
export async function launchBrowser() {
  const { chromium } = await import('playwright');
  const { existsSync } = await import('node:fs');
  const attempts = [];

  // 1) Playwright 自带 Chromium：先确认二进制真的在，缺了就别等它抛一长串英文。
  let bundledPath = null;
  try {
    bundledPath = chromium.executablePath();
  } catch {
    bundledPath = null;
  }
  if (bundledPath && existsSync(bundledPath)) {
    try {
      const browser = await chromium.launch({ headless: true });
      return { browser, browserName: 'Playwright 自带 Chromium' };
    } catch (error) {
      attempts.push(`自带 Chromium：${firstLine(error)}`);
    }
  } else {
    attempts.push('自带 Chromium：未安装（ms-playwright 缓存为空）');
  }

  // 2) 系统 Edge、3) 系统 Chrome：先走 Playwright 的 channel 查找，
  //    Windows 上再补一轮常见安装路径，channel 找不到时用 executablePath 直启。
  const systemBrowsers = [
    {
      name: '系统 Edge',
      channel: 'msedge',
      windowsPaths: [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ],
    },
    {
      name: '系统 Chrome',
      channel: 'chrome',
      windowsPaths: [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        process.env.LOCALAPPDATA
          ? `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`
          : null,
      ],
    },
  ];

  for (const candidate of systemBrowsers) {
    try {
      const browser = await chromium.launch({ headless: true, channel: candidate.channel });
      return { browser, browserName: candidate.name };
    } catch (error) {
      attempts.push(`${candidate.name}（channel）：${firstLine(error)}`);
    }
    if (process.platform === 'win32') {
      const found = candidate.windowsPaths.filter(Boolean).find((path) => existsSync(path));
      if (found) {
        try {
          const browser = await chromium.launch({ headless: true, executablePath: found });
          return { browser, browserName: candidate.name };
        } catch (error) {
          attempts.push(`${candidate.name}（${found}）：${firstLine(error)}`);
        }
      }
    }
  }

  const error = new Error(
    `浏览器启动失败：自带 Chromium、系统 Edge、系统 Chrome 都起不来。${attempts.join('；')}。` +
      '装任意一个即可，或联网跑一次 npx playwright install chromium。',
  );
  error.code = 'BROWSER_LAUNCH_FAILED';
  throw error;
}

function firstLine(error) {
  return String(error?.message ?? error).split('\n')[0].slice(0, 160);
}

/**
 * 真实现：启动 Chromium，按固定视口渲染，冻结动画，等字体就绪，取计算样式。
 *
 * 生命周期：createPlaywrightPort() → warmup() → capture() → [locatePaths()/capturePatched()] → close()
 * capture 之后页面**保持打开**，因为描边要回页面取盒子、裁决要在同一页上改副本再跑一遍。
 * 调用方负责调用 close()，否则进程挂着不退出。
 *
 * @param {{config:object, guard:object}} options
 */
export function createPlaywrightPort({ config, guard }) {
  const audit = config.audit;
  let browser = null;
  let browserName = null;
  let context = null;
  let page = null;

  async function ensureBrowser() {
    if (browser) return browser;
    const launched = await launchBrowser();
    browser = launched.browser;
    browserName = launched.browserName;
    return browser;
  }

  async function ensurePage() {
    if (page && !page.isClosed()) return page;
    const instance = await ensureBrowser();
    if (!context) {
      context = await instance.newContext({
        viewport: { width: audit.viewport.width, height: audit.viewport.height },
        deviceScaleFactor: audit.viewport.deviceScaleFactor,
      });
    }
    page = await context.newPage();
    guard?.attach(page);
    return page;
  }

  async function render(url) {
    const target = await ensurePage();
    try {
      await target.goto(url, { waitUntil: 'load', timeout: audit.pageTimeoutMs });
      await target.addStyleTag({ content: audit.freezeAnimationCss });
      await Promise.race([
        target.evaluate(() => document.fonts.ready.then(() => true)),
        new Promise((resolve) => setTimeout(resolve, audit.fontReadyTimeoutMs)),
      ]);
    } catch (error) {
      const message = String(error?.message ?? error);
      const wrapped = new Error(message);
      wrapped.code = /timeout/i.test(message) ? 'PAGE_TIMEOUT' : 'PAGE_LOAD_FAILED';
      throw wrapped;
    }
    return target;
  }

  async function snapshotOf(target) {
    const raw = await target.evaluate(captureInPage);
    return typeof raw === 'string' ? JSON.parse(raw) : cloneSnapshot(raw);
  }

  return {
    kind: 'playwright',
    /** 实际启动的是哪一路浏览器（自带 Chromium / 系统 Edge / 系统 Chrome），性能证据要记。 */
    get browserName() {
      return browserName;
    },
    /** 真实现才有：能把定位符解回 DOM 取盒子。 */
    canLocate: true,
    /** 真实现才有：能在副本上应用补丁。 */
    canPatch: true,

    /** 预启动浏览器。放在计时之外，让"单页审计耗时"只含渲染与取样式（spec 第四节口径）。 */
    async warmup() {
      await ensurePage();
    },

    async capture(url) {
      const target = await render(url);
      return snapshotOf(target);
    },

    /** 取版面盒子（文档坐标），供界面描边；找不到的元素返回 found:false，不猜坐标。 */
    async locatePaths(paths) {
      if (!Array.isArray(paths) || paths.length === 0) return [];
      const target = await ensurePage();
      return target.evaluate(resolvePathsInPage, paths);
    },

    /**
     * 在内存副本上应用一批补丁操作并重取快照。原文件不碰。
     * @param {string} url
     * @param {Array<object>} ops 已由裁决器过滤掉结构性操作
     */
    async capturePatched(url, ops) {
      const target = await render(url);
      const applied = await target.evaluate(applyPatchInPage, ops);
      const snapshot = await snapshotOf(target);
      return { snapshot, applied };
    },

    async close() {
      const current = context;
      context = null;
      page = null;
      if (current) await current.close().catch(() => {});
      if (browser) {
        const instance = browser;
        browser = null;
        await instance.close().catch(() => {});
      }
    },
  };
}

/**
 * 假实现：读一份已存快照，返回克隆。规则用例与离线演示走这条，不启浏览器。
 * 描边与裁决需要活 DOM，假实现没有，调用方据此降级（不静默成功）。
 * @param {object} snapshot 与真实现同形状的快照
 */
export function createSnapshotPort(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.root) {
    throw new Error('假快照端口需要一份含 root 的快照对象');
  }
  return {
    kind: 'snapshot',
    canLocate: false,
    canPatch: false,
    async warmup() {},
    async capture() {
      return cloneSnapshot(snapshot);
    },
    async locatePaths() {
      throw new Error('假快照端口没有活 DOM，取不到版面盒子');
    },
    async capturePatched() {
      throw new Error('假快照端口没有活 DOM，应用不了补丁');
    },
    async close() {},
  };
}
