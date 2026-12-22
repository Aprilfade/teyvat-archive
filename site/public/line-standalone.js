/* 主线长线 · 可拖拽缩放画布（独立标签页） */

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const PALETTE = ['#f0c878', '#7fb3f0', '#b39cf0', '#6fc9be', '#f0a071', '#e08fc0', '#a8d07a', '#e88f8f', '#9fb6e8', '#c8a2f0', '#d3b06b', '#7fa8f0', '#b0a0e8', '#68c0b4', '#e8946e'];
const REASON_LABEL = {
  character: '角色在主线上出场',
  region: '同地区主线',
  text: '原文直接提到该幕',
  chain: '接在另一条支线后',
  version: '按版本挂靠',
};
const TYPE_META = [
  { key: 'all', label: '全部' },
  { key: '传说任务', label: '传说' },
  { key: '世界任务', label: '世界任务' },
  { key: '限时任务', label: '活动' },
  { key: '其他任务', label: '其他' },
];

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json();
}

const state = {
  game: null,
  m: null,
  chapters: [],
  mode: 'chapter', // chapter | global
  chapter: '',
  filter: 'all',
  view: { k: 1, tx: 0, ty: 0 },
  mem: '',
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function shortChapter(ch) {
  if (ch === '序章') return '序';
  if (ch === '空月之歌') return '空月';
  const ji = ch.match(/^间章 · 第(.+?)幕$/);
  if (ji) return '间' + ji[1];
  const z = ch.match(/^第(.+?)章$/);
  return z ? z[1] : ch;
}
function chapterColor(ch) {
  return PALETTE[state.chapters.indexOf(ch) % PALETTE.length];
}

/** 当前要渲染的数据（单章 / 全局 + 类型筛选） */
function collect() {
  const m = state.m;
  let acts = m.acts;
  if (state.mode === 'chapter') acts = acts.filter((a) => a.chapter === state.chapter);
  const idx = new Set(acts.map((a) => a.index));
  let branches = m.branches.filter((b) => idx.has(b.anchorIndex));
  if (state.filter !== 'all') branches = branches.filter((b) => b.type === state.filter);
  return { acts, branches };
}

function buildWorld(acts, branches) {
  const m = state.m;
  const groups = [];
  let i = 0;
  while (i < acts.length) {
    const ch = acts[i].chapter;
    let j = i;
    while (j + 1 < acts.length && acts[j + 1].chapter === ch) j += 1;
    groups.push({ ch, a: acts[i], b: acts[j], count: j - i + 1 });
    i = j + 1;
  }
  const bandSvg = groups
    .map((g) => {
      const x0 = g.a.x - 24;
      const x1 = g.b.x + 24;
      const add = state.mode === 'chapter' ? 60 : 0;
      const color = chapterColor(g.ch);
      return `<g class="band"><rect x="${x0 - add}" y="30" width="${x1 - x0 + add * 2}" height="30" rx="6" fill="${color}" opacity="0.16"/><text x="${(x0 + x1) / 2}" y="50" fill="${color}" class="band-label">${esc(shortChapter(g.ch))}<tspan class="band-count"> ${g.count}</tspan></text></g>`;
    })
    .join('');

  const segSvg = groups
    .map((g) => {
      const x0 = g.a.x - 24;
      const x1 = g.b.x + 24;
      const color = chapterColor(g.ch);
      return `<g class="seg"><line class="main-glow" x1="${x0}" y1="${m.lineY}" x2="${x1}" y2="${m.lineY}" stroke="${color}"/><line class="main-seg" x1="${x0}" y1="${m.lineY}" x2="${x1}" y2="${m.lineY}" stroke="${color}"/></g>`;
    })
    .join('');

  const laneSvg = (m.laneGuides || [])
    .map((g) => {
      const xs = acts.map((a) => a.x);
      const x0 = Math.min(...xs) - 60;
      const x1 = Math.max(...xs) + 60;
      return `<g class="lane-guide"><line x1="${x0}" y1="${g.y}" x2="${x1}" y2="${g.y}"/><text x="${x0 + 8}" y="${g.y - 7}" fill="${g.color}">${esc(String(g.type).replace('任务', ''))}</text></g>`;
    })
    .join('');

  const ticks = [];
  const seen = new Set();
  for (const a of acts) {
    if (!a.version || seen.has(a.version)) continue;
    seen.add(a.version);
    ticks.push(
      `<g class="vtick"><line x1="${a.x}" y1="${m.lineY + 40}" x2="${a.x}" y2="${m.height - 44}"/><text x="${a.x}" y="${m.height - 26}" transform="rotate(-45 ${a.x} ${m.height - 26})">${esc(a.version)}</text></g>`,
    );
  }

  const branchSvg = branches
    .map(
      (b) => `<g class="branch" data-id="${b.id}" data-title="${esc(b.title)}" data-type="${esc(b.type)}" data-version="${esc(b.version)}" data-region="${esc(b.region)}" data-reason="${esc(b.reason)}" data-source="${esc(b.source)}" data-anchor="${esc(b.anchorTitle)}" data-anchor-index="${b.anchorIndex}">
        <path class="branch-link" d="M${b.ax},${m.lineY} C${b.ax},${m.lineY + b.dir * 52} ${b.x},${b.y - b.dir * 38} ${b.x},${b.y}" stroke="${b.color}"/>
        <circle class="branch-dot" cx="${b.x}" cy="${b.y}" r="${b.r}" fill="${b.color}"/>
        <circle class="branch-hit" cx="${b.x}" cy="${b.y}" r="9"/>
      </g>`,
    )
    .join('');

  const actSvg = acts
    .map(
      (a) => `<g class="act-node" data-id="${a.id}" data-title="${esc(a.title)}" data-chapter="${esc(a.chapter)}" data-version="${esc(a.version)}" data-region="${esc(a.region)}" data-status="${esc(a.status)}" data-index="${a.index}">
        <circle class="act-halo2" cx="${a.x}" cy="${m.lineY}" r="20" fill="${chapterColor(a.chapter)}"/>
        <circle class="act-dot2" cx="${a.x}" cy="${m.lineY}" r="9" fill="${chapterColor(a.chapter)}" stroke="#0a0e16" stroke-width="2"/>
        <circle class="act-core2" cx="${a.x}" cy="${m.lineY}" r="3"/>
        <text class="act-tag" x="${a.x}" y="${m.lineY + 26}">${esc(a.tag || '')}</text>
        <circle class="act-hit2" cx="${a.x}" cy="${m.lineY}" r="18"/>
      </g>`,
    )
    .join('');

  return `<g class="world">
    <g class="bands">${bandSvg}</g>
    <g class="lanes">${laneSvg}</g>
    <g class="main-segments">${segSvg}</g>
    <g class="vticks">${ticks.join('')}</g>
    <g class="branches">${branchSvg}</g>
    <g class="acts">${actSvg}</g>
  </g>`;
}

/* ---------- 视口（拖拽 / 滚轮缩放） ---------- */

const svgEl = () => $('#pz');
const worldEl = () => $('#pz .world');

function applyView() {
  const { k, tx, ty } = state.view;
  const w = worldEl();
  if (w) w.setAttribute('transform', `translate(${tx.toFixed(2)},${ty.toFixed(2)}) scale(${k.toFixed(4)})`);
  const svg = svgEl();
  if (svg) svg.classList.toggle('far', k < 0.5);
}

function viewportSize() {
  const svg = svgEl();
  const r = svg.getBoundingClientRect();
  return { w: r.width, h: r.height };
}

function fitRange(x0, x1) {
  const { w, h } = viewportSize();
  const m = state.m;
  const rangeW = Math.max(120, x1 - x0);
  const k = Math.min(w / rangeW, h / (m.height - 20)) * 0.94;
  state.view = { k, tx: w / 2 - ((x0 + x1) / 2) * k, ty: h / 2 - (m.height / 2) * k };
  applyView();
}

function fitCurrent() {
  const { acts, branches } = collect();
  if (!acts.length) return;
  const { w, h } = viewportSize();
  const m = state.m;
  const xs = [];
  const ys = [];
  for (const a of acts) {
    xs.push(a.x - 30, a.x + 30);
    ys.push(m.lineY - 46, m.lineY + 52);
  }
  for (const b of branches) {
    xs.push(b.x - 8, b.x + 8);
    ys.push(b.y - 8, b.y + 8);
  }
  const x0 = Math.min(...xs) - 70;
  const x1 = Math.max(...xs) + 70;
  const y0 = Math.min(...ys) - 60;
  const y1 = Math.max(...ys) + 70;
  const k = clamp(Math.min(w / (x1 - x0), h / (y1 - y0)) * 0.94, 0.08, (state.mode === 'chapter' ? 3.2 : 1.2));
  state.view = { k, tx: w / 2 - ((x0 + x1) / 2) * k, ty: h / 2 - ((y0 + y1) / 2) * k };
  applyView();
}

function zoomAt(factor, cx, cy) {
  const v = state.view;
  const k2 = clamp(v.k * factor, 0.08, 6);
  const rect = svgEl().getBoundingClientRect();
  const px = cx ?? rect.width / 2;
  const py = cy ?? rect.height / 2;
  v.tx = px - (px - v.tx) * (k2 / v.k);
  v.ty = py - (py - v.ty) * (k2 / v.k);
  v.k = k2;
  applyView();
}

function bindPanZoom() {
  const svg = svgEl();
  let dragging = false;
  let lx = 0;
  let ly = 0;

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.branch-hit, .act-hit2')) return;
    dragging = true;
    lx = e.clientX;
    ly = e.clientY;
    svg.setPointerCapture(e.pointerId);
    svg.classList.add('dragging');
  });
  svg.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    state.view.tx += e.clientX - lx;
    state.view.ty += e.clientY - ly;
    lx = e.clientX;
    ly = e.clientY;
    applyView();
  });
  const end = () => {
    dragging = false;
    svg.classList.remove('dragging');
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('dblclick', () => fitCurrent());
}

/* ---------- 渲染 ---------- */

let renderToken = 0;

function render(fit = true) {
  const token = ++renderToken;
  const t0 = performance.now();
  const { acts, branches } = collect();
  const svg = svgEl();
  svg.innerHTML = buildWorld(acts, branches);
  bindContent();
  if (fit) fitCurrent();
  else applyView();
  void svg.getBoundingClientRect(); // 强制布局，让耗时统计包含解析与排版
  const ms = (performance.now() - t0).toFixed(1);
  updateStatus(acts.length, branches.length, ms);
  if (token !== renderToken) return;
}

function bindContent() {
  const svg = svgEl();
  const view = $('#sview');
  const card = $('#lineCard');
  const setFocus = (idx) => {
    const on = idx !== null && idx !== undefined;
    svg.classList.toggle('focusing', on);
    svg.querySelectorAll('.branch').forEach((n) => n.classList.toggle('lit', on && n.dataset.anchorIndex === String(idx)));
    svg.querySelectorAll('.act-node').forEach((n) => n.classList.toggle('lit-act', on && n.dataset.index === String(idx)));
  };
  const showCard = (html, e) => {
    const rect = view.getBoundingClientRect();
    card.innerHTML = html;
    card.style.left = Math.min(rect.width - 290, Math.max(8, e.clientX - rect.left + 16)) + 'px';
    card.style.top = Math.max(8, e.clientY - rect.top + 14) + 'px';
    card.classList.add('on');
  };
  const hideCard = () => card.classList.remove('on');
  const linkOf = (id) => `${location.origin}/#/${state.game}/entry/${encodeURIComponent('任务')}/${id}`;

  svg.querySelectorAll('.branch').forEach((g) => {
    const d = g.dataset;
    g.addEventListener('mouseenter', () => setFocus(d.anchorIndex));
    g.addEventListener('mousemove', (e) =>
      showCard(
        `<div class="card-chapter">${esc(d.type)} · ${esc(d.version)}</div>
         <div class="card-title">${esc(d.title)}</div>
         <div class="card-reason"><span class="badge">${esc(REASON_LABEL[d.source] || d.source)}</span>${esc(d.reason)}</div>
         <div class="card-meta">挂到：${esc(d.anchor)}${d.region ? ' · ' + esc(d.region) : ''}</div>
         <div class="card-hint">双击在主站打开词条</div>`,
        e,
      ),
    );
    g.addEventListener('mouseleave', () => {
      hideCard();
      setFocus(null);
    });
    g.addEventListener('dblclick', () => window.open(linkOf(d.id), '_blank', 'noopener'));
  });
  svg.querySelectorAll('.act-node').forEach((g) => {
    const d = g.dataset;
    g.addEventListener('mouseenter', () => setFocus(d.index));
    g.addEventListener('mousemove', (e) =>
      showCard(
        `<div class="card-chapter">${esc(d.chapter)}</div>
         <div class="card-title">${esc(d.title)}</div>
         <div class="card-meta">${esc(d.version)}${d.region ? ' · ' + esc(d.region) : ''}${d.status ? ' · ' + esc(d.status) : ''}</div>
         <div class="card-hint">双击在主站打开词条</div>`,
        e,
      ),
    );
    g.addEventListener('mouseleave', () => {
      hideCard();
      setFocus(null);
    });
    g.addEventListener('dblclick', () => window.open(linkOf(d.id), '_blank', 'noopener'));
  });
}

function updateStatus(actCount, branchCount, ms) {
  const m = state.m;
  const scope = state.mode === 'global' ? '全局视图' : state.chapter;
  $('#sstatus').textContent = `${scope} · 渲染 ${actCount} 幕 / ${branchCount} 条 · ${ms}ms · 缩放 ${state.view.k.toFixed(2)}× · 内存 ${state.mem}`;
  $('#ssub').textContent = `${m.acts.length} 幕 · ${m.branches.length} 条支线 · 默认单章渲染`;
}

/* ---------- 启动 ---------- */

async function bootInner() {
  const games = await api('/api/games');
  const wanted = new URLSearchParams(location.search).get('game');
  state.game = games.games.some((g) => g.slug === wanted) ? wanted : games.games[0].slug;

  $('#typeChips').innerHTML = TYPE_META.map(
    (t) => `<button class="chip${t.key === 'all' ? ' active' : ''}" data-type="${t.key}">${t.label}</button>`,
  ).join('');
  $('#typeChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-type]');
    if (!btn) return;
    state.filter = btn.dataset.type;
    $('#typeChips').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    render(true);
  });

  $('#btnLegend').addEventListener('click', () => $('#slegend').classList.toggle('on'));
  $('#zoomIn').addEventListener('click', () => zoomAt(1.25));
  $('#zoomOut').addEventListener('click', () => zoomAt(0.8));
  $('#zoomFit').addEventListener('click', () => fitCurrent());

  state.m = await api(`/api/games/${state.game}/branchmap`);
  try {
    const h = await api('/api/health');
    state.mem = `${h.rssMB} MB`;
  } catch {}

  // 章节列表（按出现顺序）
  const seen = [];
  for (const a of state.m.acts) if (!seen.includes(a.chapter)) seen.push(a.chapter);
  state.chapters = seen;
  const params = new URLSearchParams(location.search);
  const wantChapter = params.get('chapter');
  const wantMode = params.get('mode');
  state.chapter = seen.includes(wantChapter) ? wantChapter : seen[0];
  state.mode = wantMode === 'global' ? 'global' : 'chapter';
  const sel = $('#chapterSel');
  sel.innerHTML =
    seen.map((ch) => `<option value="${esc(ch)}">${esc(ch)}</option>`).join('') +
    `<option value="__global__">全局视图（全部 ${seen.length} 章）</option>`;
  sel.value = state.mode === 'global' ? '__global__' : state.chapter;
  $('#btnGlobal').classList.toggle('on', state.mode === 'global');
  sel.addEventListener('change', () => {
    if (sel.value === '__global__') {
      state.mode = 'global';
      $('#btnGlobal').classList.add('on');
    } else {
      state.mode = 'chapter';
      state.chapter = sel.value;
      $('#btnGlobal').classList.remove('on');
    }
    render(true);
  });
  $('#btnGlobal').addEventListener('click', () => {
    state.mode = state.mode === 'global' ? 'chapter' : 'global';
    sel.value = state.mode === 'global' ? '__global__' : state.chapter;
    $('#btnGlobal').classList.toggle('on', state.mode === 'global');
    render(true);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === '0') fitCurrent();
    if (e.key === '1') {
      state.mode = 'global';
      sel.value = '__global__';
      $('#btnGlobal').classList.add('on');
      render(true);
    }
    if (e.key === 'l' || e.key === 'L') $('#slegend').classList.toggle('on');
  });
  window.addEventListener('resize', () => applyView());

  bindPanZoom();
  render(true);
}

async function boot() {
  const started = performance.now();
  try {
    await bootInner();
  } finally {
    const el = document.getElementById('bootLoader');
    const left = Math.max(0, 520 - (performance.now() - started));
    if (el) {
      setTimeout(() => {
        el.classList.add('done');
        setTimeout(() => el.remove(), 380);
      }, left);
    }
  }
}

boot().catch((e) => {
  $('#sstatus').textContent = '加载失败：' + e.message;
});
