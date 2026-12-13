/**
 * 界面交互（R-A11Y-15）。原生 JS，无框架，无构建。
 *
 * 三件事分开写清楚：
 *   1. 四类空错态由 renderState() 一个函数管，互斥显示，不会出现"空白三栏"；
 *   2. 描边层在父文档里，绝不动被测文档 —— 被测页只被 /raw 读出来塞进 iframe，
 *      iframe 撑到整页高度，滚动交给外层容器，所以描边能跟着滚动走；
 *   3. 裁决结果单独一块，拒绝原因逐条可点，点一条就把页面滚到那个元素。
 */

const state = {
  report: null,
  baseline: null,
  zone: 'violation',
  selected: null,
  patches: [],
  patchResult: null,
  zoom: 1,
  frameWidth: 1280,
  frameHeight: 900,
};

const $ = (id) => document.getElementById(id);

const ZONE_LABEL = { violation: '违规', hint: '提示', manual: '待人工' };
const SEVERITY_LABEL = { high: '高危', mid: '中危', low: '低危' };
const ERROR_TEXT = {
  PAGE_LOAD_FAILED: '路径不对或没有读权限',
  PAGE_TIMEOUT: '5 秒内没渲染完',
  PAGE_EMPTY: '文件是空的',
  PAGE_ENCODING: '编码不是 UTF-8，存成 UTF-8 再来',
};

const keyOf = (hit) => `${hit.ruleId}|${hit.locator}`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---------------- 四类状态 ---------------- */

function showState(name) {
  $('state-empty').hidden = name !== 'empty';
  $('state-loading').hidden = name !== 'loading';
  $('state-error').hidden = name !== 'error';
  $('state-clean').hidden = name !== 'clean';
  $('stage').hidden = name !== 'stage';
}

/* ---------------- 数据集 ---------------- */

async function loadDataset() {
  try {
    const response = await fetch('/api/pages');
    const data = await response.json();
    state.patches = data.patches ?? [];
    renderPageList(data.groups ?? []);
    renderPatchSelect();
    $('dataset-hint').textContent = `${(data.groups ?? []).reduce((n, g) => n + g.pages.length, 0)} 页`;
  } catch (error) {
    $('dataset-hint').textContent = '清单读不出来';
  }
}

function renderPageList(groups) {
  const box = $('page-list');
  box.textContent = '';
  for (const group of groups) {
    if (!group.pages.length) continue;
    box.appendChild(el('div', 'page-group-title', group.label));
    for (const page of group.pages) {
      const item = el('button', 'page-item');
      item.type = 'button';
      item.dataset.target = page.path;
      item.appendChild(el('span', '', page.id));
      item.appendChild(el('span', 'size', `${Math.round(page.size / 1024)} KB`));
      item.addEventListener('click', () => {
        $('target-input').value = page.path;
        audit(page.path);
      });
      box.appendChild(item);
    }
  }
}

function renderPatchSelect() {
  const select = $('patch-select');
  select.textContent = '';
  for (const patch of state.patches) {
    const option = document.createElement('option');
    option.value = patch.id;
    option.textContent = `${patch.id} · ${patch.page ?? '?'} · ${patch.kind ?? ''}`;
    select.appendChild(option);
  }
  $('btn-patch').disabled = state.patches.length === 0;
}

function markActivePage(target) {
  for (const node of document.querySelectorAll('.page-item')) {
    node.classList.toggle('active', node.dataset.target === target);
  }
}

/* ---------------- 审计 ---------------- */

async function audit(target) {
  if (!target) return;
  markActivePage(target);
  $('canvas-title').textContent = target;
  $('canvas-meta').textContent = '审计中…';
  state.report = null;
  state.selected = null;
  state.patchResult = null;
  $('verdict').hidden = true;
  clearMarks();
  showState('loading');

  try {
    const response = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target, baseline: state.baseline ?? null }),
    });
    const data = await response.json();
    if (!data.ok) {
      showState('error');
      $('error-message').textContent = ERROR_TEXT[data.error?.code] ?? data.error?.message ?? '审计失败';
      $('error-code').textContent = data.error?.code ? `错误码：${data.error.code}` : '';
      $('canvas-meta').textContent = data.error?.code ?? '';
      return;
    }
    state.report = data.report;
    renderReport(data.report);
  } catch (error) {
    showState('error');
    $('error-message').textContent = '服务没响应，确认 node src/server.mjs 还在跑';
    $('error-code').textContent = String(error?.message ?? error);
  }
}

function renderReport(report) {
  const { counts, meta, page } = report;
  $('canvas-title').textContent = `${page.title || '（无标题）'}　${page.target}`;
  $('canvas-meta').textContent = `${page.elementCount} 元素 · 违规 ${counts.violation} / 提示 ${counts.hint} / 待人工 ${counts.manual} · ${meta.auditMs} ms`;

  $('count-violation').textContent = counts.violation;
  $('count-hint').textContent = counts.hint;
  $('count-manual').textContent = counts.manual;
  $('zone-summary').textContent =
    `违规 ${counts.violation}（高 ${counts.bySeverity.high} / 中 ${counts.bySeverity.mid} / 低 ${counts.bySeverity.low}）· ` +
    `只读 ${meta.fileUnchanged ? 'OK' : '异常'} · 外部请求 ${meta.requests.external}`;

  $('btn-export').disabled = false;
  $('btn-baseline').disabled = false;

  // 每次新结果都把视图退回违规区：否则上一页停在"提示"tab，新一页看起来像"本区 0 条"
  state.zone = 'violation';
  state.selected = null;
  for (const node of document.querySelectorAll('.tab')) {
    node.classList.toggle('active', node.dataset.zone === 'violation');
  }
  $('detail').textContent = '';
  $('detail').appendChild(el('p', 'muted', '点一条命中，页面会滚到元素并描 2 px 边，这里给出实测值、期望值与修复建议。'));

  if (counts.total === 0) {
    showState('clean');
    $('hit-list').textContent = '';
    return;
  }

  showState('stage');
  loadFrame(report);
  renderList();
  if (report.regression) renderRegression(report.regression);
}

function loadFrame(report) {
  const frame = $('page-frame');
  const inner = $('stage-inner');
  const width = report.page.documentWidth || 1280;
  const height = report.page.documentHeight || 900;
  state.frameWidth = width;
  state.frameHeight = height;
  inner.style.width = `${width}px`;
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.src = `/raw?target=${encodeURIComponent(report.page.target)}`;
  frame.onload = () => drawMarks();
  applyZoom();
}

/* ---------------- 三区清单 ---------------- */

function currentItems() {
  const zones = state.report?.zones ?? { violation: [], hint: [], manual: [] };
  return zones[state.zone] ?? [];
}

function renderList() {
  const list = $('hit-list');
  list.textContent = '';
  const items = currentItems();
  if (!items.length) {
    list.appendChild(el('li', 'hit', '本区 0 条。'));
    return;
  }
  items.forEach((hit) => {
    const key = keyOf(hit);
    const li = el('li', 'hit');
    li.dataset.key = key;
    const row1 = el('div', 'row1');
    row1.appendChild(el('span', 'rule', hit.ruleId));
    if (state.zone === 'violation') {
      row1.appendChild(el('span', `sev ${hit.severity}`, SEVERITY_LABEL[hit.severity] ?? ''));
    } else {
      row1.appendChild(el('span', `sev ${state.zone}`, ZONE_LABEL[state.zone]));
    }
    row1.appendChild(el('span', 'num', `实测 ${hit.measured} / 期望 ${hit.expected}`));
    li.appendChild(row1);
    li.appendChild(el('div', 'loc', hit.locator));
    if (hit.evidence?.hitCount > 1) {
      li.appendChild(el('div', 'loc', `同一缺陷 ${hit.evidence.hitCount} 处`));
    }
    li.addEventListener('click', () => selectHit(key));
    list.appendChild(li);
  });
}

function selectHit(key) {
  state.selected = key;
  for (const node of document.querySelectorAll('.hit')) {
    node.classList.toggle('active', node.dataset.key === key);
  }
  const hit = currentItems().find((item) => keyOf(item) === key);
  if (!hit) return;
  renderDetail(hit);
  drawMarks();
  const mark = document.querySelector('.mark.selected');
  if (mark && mark.scrollIntoView) mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function renderDetail(hit) {
  const box = $('detail');
  box.textContent = '';
  const title = el('h3', '', `${hit.ruleId} · ${ZONE_LABEL[state.zone]}${hit.severity ? ` · ${SEVERITY_LABEL[hit.severity]}` : ''}`);
  box.appendChild(title);

  const dl = el('dl');
  const add = (name, value) => {
    if (value === undefined || value === null || value === '') return;
    dl.appendChild(el('dt', '', name));
    dl.appendChild(el('dd', '', String(value)));
  };
  add('定位符', hit.locator);
  add('实测', hit.measured);
  add('期望', hit.expected);
  if (hit.manualReason) add('待人工原因', hit.manualReason);
  if (hit.note) add('说明', hit.note);
  if (hit.evidence?.hitCount) add('命中次数', hit.evidence.hitCount);
  const evidence = Object.entries(hit.evidence ?? {})
    .filter(([key, value]) => !['hitCount', 'occurrences'].includes(key) && value !== null && value !== undefined && value !== '')
    .slice(0, 6);
  for (const [key, value] of evidence) add(key, value);
  box.appendChild(dl);

  for (const suggestion of hit.suggestions ?? []) {
    const fix = el('div', 'fix');
    fix.innerHTML = `建议：<code>${suggestion.property}</code> <code>${suggestion.from}</code> → <code>${suggestion.to}</code>（${suggestion.ratio}:1）`;
    box.appendChild(fix);
  }
  if (hit.decisionsHint) box.appendChild(el('p', 'muted', hit.decisionsHint));
}

/* ---------------- 描边层 ---------------- */

function clearMarks() {
  $('overlay').textContent = '';
}

/**
 * 缩放：只缩显示，不改判定。坐标按 zoom 线性换算，描边本身始终 2 px
 * —— R-A11Y-15 要的是"描 2 px 边"，缩放不该把这个数字缩掉。
 */
function applyZoom() {
  const zoom = state.zoom;
  const stage = $('stage');
  const inner = $('stage-inner');
  stage.style.width = `${Math.round(state.frameWidth * zoom)}px`;
  stage.style.height = `${Math.round(state.frameHeight * zoom)}px`;
  inner.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
  drawMarks();
}

function drawMarks() {
  const overlay = $('overlay');
  overlay.textContent = '';
  const zoom = state.zoom;
  const items = currentItems();
  for (const hit of items.slice(0, 200)) {
    if (!hit.box || hit.box.found === false) continue;
    const mark = el('div', `mark ${state.zone}`);
    if (keyOf(hit) === state.selected) mark.classList.add('selected');
    mark.style.left = `${hit.box.x * zoom}px`;
    mark.style.top = `${hit.box.y * zoom}px`;
    mark.style.width = `${hit.box.width * zoom}px`;
    mark.style.height = `${hit.box.height * zoom}px`;
    const label = el('span', 'mark-label', `${hit.ruleId} ${hit.measured}`);
    mark.appendChild(label);
    overlay.appendChild(mark);
  }
}

/* ---------------- 导出与基线 ---------------- */

async function exportReport() {
  if (!state.report) return;
  const response = await fetch('/api/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ report: state.report, baseline: state.baseline }),
  });
  const data = await response.json();
  if (!data.ok) return;
  for (const file of [data.json, data.markdown]) {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(link.href);
  }
}

function setBaseline() {
  if (!state.report) return;
  state.baseline = state.report;
  $('btn-baseline').textContent = '基线已设';
  $('zone-summary').textContent = '已把本次结果设为基线，再审计一次就能看到修复 / 新增 / 残留。';
}

function renderRegression(regression) {
  const fixed = regression.counts;
  $('zone-summary').textContent =
    `回归：修复 ${fixed.fixed} / 新增 ${fixed.added} / 残留 ${fixed.remain}（算术校验 ${regression.arithmetic ? '通过' : '不通过'}）`;
  const list = $('hit-list');
  if (!regression.fixed.length) return;
  list.appendChild(el('li', 'hit', '—— 以下条目已修复（只有结构，不计入本次三区）——'));
  for (const item of regression.fixed) {
    const li = el('li', 'hit');
    li.style.opacity = '0.55';
    li.appendChild(el('div', 'row1', `${item.ruleId} · 已修复`));
    li.appendChild(el('div', 'loc', item.locator));
    list.appendChild(li);
  }
}

/* ---------------- 裁决 ---------------- */

async function runPatch() {
  if (!state.report) return;
  const patchId = $('patch-select').value;
  const box = $('verdict');
  box.hidden = false;
  box.textContent = '裁决中（基线 + 副本两次审计）…';

  const response = await fetch('/api/patch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ target: state.report.page.target, patchId }),
  });
  const data = await response.json();
  if (!data.ok) {
    box.textContent = `裁决没跑完：${data.error?.message ?? '未知问题'}（${data.error?.code ?? ''}）`;
    return;
  }
  state.patchResult = data;
  renderVerdict(data);
}

function renderVerdict(result) {
  const box = $('verdict');
  box.textContent = '';
  const head = el('h3', '', `裁决 · ${result.patch.page ?? ''} · ${result.patch.ops} 条操作`);
  const badge = el('span', `badge ${result.accepted ? 'accept' : 'reject'}`, result.accepted ? '接受' : '拒绝');
  head.appendChild(document.createTextNode(' '));
  head.appendChild(badge);
  box.appendChild(head);

  const codes = new Set((result.reasons ?? []).map((reason) => reason.code));
  const criteria = el('ul', 'criteria');
  const line = (text, ok) => {
    const li = el('li', '', `${ok ? '✔' : '✘'} ${text}`);
    criteria.appendChild(li);
  };
  line('目标违规全部消失', !codes.has('TARGET_REMAINS'));
  line('新引入违规 = 0', !codes.has('NEW_VIOLATION'));
  line('其余违规集合不变', !codes.has('SET_CHANGED') && !codes.has('STRUCTURE_CHANGED'));
  box.appendChild(criteria);

  box.appendChild(
    el(
      'p',
      'muted',
      `基线违规 ${result.baseline.counts.violation} → 副本 ${result.patched ? result.patched.counts.violation : '-'}，` +
        `耗时 ${result.meta.baselineMs} + ${result.meta.patchedMs} = ${result.meta.totalMs} ms，原文件未被改写：${result.meta.fileUnchanged ? '是' : '否'}`,
    ),
  );

  if (!result.reasons.length) {
    box.appendChild(el('p', '', '三条判据全过，补丁可以接受。'));
    return;
  }
  const list = el('ul');
  for (const reason of result.reasons) {
    const li = el('li');
    li.appendChild(el('b', '', `[${reason.code}] `));
    li.appendChild(document.createTextNode(`${reason.ruleId ? `${reason.ruleId} ` : ''}${reason.note ?? ''}`));
    if (reason.locator) {
      const link = el('div', 'loc', reason.locator);
      link.style.cursor = 'pointer';
      link.style.color = '#1f3b57';
      link.addEventListener('click', () => {
        const hit = (state.report?.zones?.violation ?? []).find((item) => item.locator === reason.locator);
        if (hit) selectHit(keyOf(hit));
      });
      li.appendChild(link);
    }
    list.appendChild(li);
  }
  box.appendChild(list);
}

/* ---------------- 事件绑定 ---------------- */

function bind() {
  $('target-form').addEventListener('submit', (event) => {
    event.preventDefault();
    audit($('target-input').value.trim());
  });

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      state.zone = tab.dataset.zone;
      for (const node of document.querySelectorAll('.tab')) node.classList.toggle('active', node === tab);
      state.selected = null;
      $('detail').innerHTML = '<p class="muted">点一条命中，页面会滚到元素并描 2 px 边。</p>';
      renderList();
      drawMarks();
    });
  }

  for (const button of document.querySelectorAll('[data-zoom]')) {
    button.addEventListener('click', () => {
      state.zoom = Number(button.dataset.zoom) || 1;
      for (const node of document.querySelectorAll('[data-zoom]')) {
        node.classList.toggle('active', node === button);
      }
      applyZoom();
    });
  }

  $('btn-export').addEventListener('click', exportReport);
  $('state-clean-export').addEventListener('click', exportReport);
  $('btn-baseline').addEventListener('click', setBaseline);
  $('btn-patch').addEventListener('click', runPatch);
  $('error-retry').addEventListener('click', () => audit($('target-input').value.trim()));

  const pick = () => $('file-input').click();
  $('state-empty-pick').addEventListener('click', pick);
  document.querySelector('label[for="file-input"]').addEventListener('click', (event) => {
    event.preventDefault();
    pick();
  });
  for (const quick of document.querySelectorAll('[data-quick]')) {
    quick.addEventListener('click', () => {
      $('target-input').value = quick.dataset.quick;
      audit(quick.dataset.quick);
    });
  }

  $('file-input').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    showState('loading');
    $('canvas-title').textContent = `${file.name}（导入副本）`;
    const response = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'content-type': 'text/html', 'x-filename': encodeURIComponent(file.name) },
      body: await file.arrayBuffer(),
    });
    const data = await response.json();
    if (!data.ok) {
      showState('error');
      $('error-message').textContent = ERROR_TEXT[data.error?.code] ?? data.error?.message ?? '导入失败';
      $('error-code').textContent = data.error?.code ? `错误码：${data.error.code}` : '';
      return;
    }
    state.report = data;
    $('target-input').value = data.page.target;
    renderReport(data);
  });
}

bind();
loadDataset();
