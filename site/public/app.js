const $ = (sel) => document.querySelector(sel);
const app = () => $('#app');
const state = {
  games: [],
  gameSlug: null,
  meta: null,
  channel: null,
  group: null,
  offset: 0,
  q: '',
  tl: null,
  tlSvg: '',
  cosmosRaf: null,
  tlTab: 'main',
  main: null,
  branches: [],
  branchType: '传说任务',
  typeFilter: ['魔神任务', '传说任务', '世界任务', '限时任务', '其他任务', '未分类'],
  regionFilter: '',
};

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

async function api(path) {
  const res = await fetch(path);
  if (!res.ok) {
    let msg = res.status;
    try {
      msg = (await res.json()).error || msg;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

function setLoading(text = '正在载入…') {
  app().innerHTML =
    '<div class="dsh-loading">' +
    '<div class="dsh-diamond"><span class="dsh-diamond-core"></span></div>' +
    '<div class="dsh-loading-track"><i></i></div>' +
    '<div class="dsh-loading-label">' + esc(text) + '</div>' +
    '</div>';
}

function fail(e) {
  app().innerHTML = `<div class="error"><h2>出错了</h2><p>${esc(e.message)}</p><p class="hint">检查服务是否在运行：<code>node site/server.mjs</code></p></div>`;
}

async function route() {
  routeBar.start();
  try {
    await routeInner();
  } finally {
    requestAnimationFrame(() => routeBar.done());
  }
}

/* ---------------- 外壳 ---------------- */

function renderGameTabs() {
  $('#gameTabs').innerHTML = state.games
    .map(
      (g) =>
        `<a class="game-tab${g.slug === state.gameSlug ? ' active' : ''}" href="#/${g.slug}/map" style="--accent:${g.accent}">${esc(g.name)}</a>`,
    )
    .join('');
}

function renderSidebar() {
  const g = state.gameSlug;
  const m = state.meta;
  if (!g || !m) {
    $('#sidebar').innerHTML = '';
    return;
  }
  const item = (view, label, extra = '') =>
    `<a class="nav-item${location.hash.startsWith(`#/${g}/${view}`) ? ' active' : ''}" href="#/${g}/${view}">${esc(label)}${extra}</a>`;
  $('#sidebar').innerHTML = `
    <div class="side-title">${esc(m.name)}</div>
    ${item('line', '主线长线')}
    ${item('timeline', '剧情时间线', `<span class="nav-count">${m.counts['任务'] || ''}</span>`)}
    ${item('graph', '人物关系图')}
    ${item('graph3d', '人物关系图 3D')}
    ${item('map', '章节总表', `<span class="nav-count">${m.storyMap || ''}</span>`)}
    <div class="side-label">词条</div>
    ${m.channels.map((c) => `<a class="nav-item${location.hash.includes(`#/${g}/ch/${encodeURIComponent(c.key)}`) ? ' active' : ''}" href="#/${g}/ch/${encodeURIComponent(c.key)}"><span>${esc(c.label)}</span><span class="nav-count">${c.count}</span></a>`).join('')}
    <div class="side-label">我的笔记</div>
    ${item('notes', '笔记', `<span class="nav-count">${m.notes}</span>`)}
    ${item('search', '搜索')}
  `;
}

/* ---------------- 视图 ---------------- */

async function viewHome() {
  setLoading();
  const cards = state.games
    .map(
      (g) => `
      <a class="game-card" href="#/${g.slug}/map" style="--accent:${g.accent}">
        <h3>${esc(g.name)}</h3>
        <div class="muted">${esc(g.nameEn)}</div>
        <div class="stat-row">${Object.entries(g.counts)
          .map(([k, v]) => `<span><b>${v}</b>${esc(k)}</span>`)
          .join('')}</div>
        <div class="muted">笔记 ${g.notes} 篇</div>
      </a>`,
    )
    .join('');
  app().innerHTML = `
    <section class="home">
      <h1>剧情站</h1>
      <p class="muted">本地的米哈游剧情知识库：官方词条原文 + 自己的事件/分析笔记。数据全部来自本机，不联网。</p>
      <div class="game-grid">${cards}</div>
      <div class="howto">
        <h2>怎么扩展</h2>
        <p>新游戏只要在 <code>site/games.json</code> 里加一条，并把数据按 <code>数据/观测枢/&lt;频道&gt;/全量.jsonl</code> 放好，现有 provider 就能直接读；数据源不同时写一个 <code>site/lib/providers/&lt;名字&gt;.mjs</code> 即可，前端不用改。</p>
      </div>
    </section>`;
}

async function viewMap() {
  setLoading();
  const { rows } = await api(`/api/games/${state.gameSlug}/storymap`);
  if (!rows || !rows.length) {
    app().innerHTML = `<div class="error"><h2>还没有剧情地图</h2><p>在 <code>${esc(state.meta.name)}/剧情线/主线章节总表.md</code> 里维护表格后刷新。</p></div>`;
    return;
  }
  const chapters = new Map();
  for (const r of rows) {
    const k = r.chapter || '-';
    if (!chapters.has(k)) chapters.set(k, []);
    chapters.get(k).push(r);
  }
  const done = rows.filter((r) => r.status === '已入库').length;
  const total = rows.filter((r) => r.id).length;
  app().innerHTML = `
    <section class="view">
      <h1>剧情地图</h1>
      <p class="muted">共 ${rows.length} 条章节记录，其中 ${total} 条有官方词条链接，${done} 条已入库为事件笔记。</p>
      <div class="chapter-list">
        ${[...chapters.entries()]
          .map(
            ([chapter, acts]) => `
          <div class="chapter">
            <h2 class="chapter-title">${esc(chapter)}<span class="muted">${acts.length} 幕</span></h2>
            <div class="table-wrap"><table>
              <thead><tr><th>幕</th><th>标题</th><th>区域</th><th>版本</th><th>视频</th><th>状态</th></tr></thead>
              <tbody>
                ${acts
                  .map((a) => {
                    const title = a.id
                      ? `<a href="#/${state.gameSlug}/entry/${encodeURIComponent('任务')}/${a.id}">${esc(a.title)}</a>`
                      : `<span class="muted">${esc(a.title)}</span>`;
                    return `<tr><td>${esc(a.act)}</td><td>${title}</td><td>${esc(a.region)}</td><td>${esc(a.version)}</td><td>${esc(a.video)}</td><td><span class="badge ${a.status === '已入库' ? 'badge-ok' : ''}">${esc(a.status || '未读')}</span></td></tr>`;
                  })
                  .join('')}
              </tbody>
            </table></div>
          </div>`,
          )
          .join('')}
      </div>
    </section>`;
}

﻿﻿﻿/* ---------------- 主线长线（支线挂载） ---------------- */

const LINE_PALETTE = ['#f0c878', '#7fb3f0', '#b39cf0', '#6fc9be', '#f0a071', '#e08fc0', '#a8d07a', '#e88f8f', '#9fb6e8', '#c8a2f0', '#d3b06b', '#7fa8f0', '#b0a0e8', '#68c0b4', '#e8946e'];
const REASON_LABEL = {
  character: '角色在主线上出场',
  region: '同地区的支线',
  text: '任务原文直接提到该幕',
  chain: '接在另一条支线之后',
  version: '按版本挂靠',
};

async function viewLine() {
  setLoading();
  const m = await api(`/api/games/${state.gameSlug}/branchmap`);
  const slug = state.gameSlug;
  const chapters = [];
  for (const a of m.acts) if (!chapters.includes(a.chapter)) chapters.push(a.chapter);
  const colorOf = (ch) => LINE_PALETTE[chapters.indexOf(ch) % LINE_PALETTE.length];
  const shortChapter = (ch) => {
    if (ch === '序章') return '序';
    if (ch === '空月之歌') return '空月';
    const ji = ch.match(/^间章 · 第(.+?)幕$/);
    if (ji) return '间' + ji[1];
    const z = ch.match(/^第(.+?)章$/);
    return z ? z[1] : ch;
  };

  let i = 0;
  const bands = [];
  while (i < m.acts.length) {
    const ch = m.acts[i].chapter;
    let j = i;
    while (j + 1 < m.acts.length && m.acts[j + 1].chapter === ch) j += 1;
    const x0 = m.acts[i].x - 24;
    const x1 = m.acts[j].x + 24;
    bands.push({ ch, x0, x1, color: colorOf(ch), count: j - i + 1 });
    i = j + 1;
  }
  const bandSvg = bands
    .map(
      (b) => `<g class="band">
        <rect x="${b.x0}" y="30" width="${Math.max(20, b.x1 - b.x0)}" height="30" rx="6" fill="${b.color}" opacity="0.16"/>
        <text x="${(b.x0 + b.x1) / 2}" y="50" fill="${b.color}" class="band-label">${esc(shortChapter(b.ch))}<tspan class="band-count"> ${b.count}</tspan></text>
      </g>`,
    )
    .join('');

  const branchSvg = m.branches
    .map(
      (b) => `<g class="branch" data-id="${b.id}" data-title="${esc(b.title)}" data-type="${esc(b.type)}" data-version="${esc(b.version)}" data-region="${esc(b.region)}" data-reason="${esc(b.reason)}" data-source="${esc(b.source)}" data-anchor="${esc(b.anchorTitle)}" data-anchor-index="${b.anchorIndex}">
        <path class="branch-link" d="M${b.ax},${m.lineY} C${b.ax},${m.lineY + b.dir * 52} ${b.x},${b.y - b.dir * 38} ${b.x},${b.y}" stroke="${b.color}"/>
        <circle class="branch-dot" cx="${b.x}" cy="${b.y}" r="${b.r}" fill="${b.color}"/>
        <circle class="branch-hit" cx="${b.x}" cy="${b.y}" r="7"/>
      </g>`,
    )
    .join('');

  const actSvg = m.acts
    .map(
      (a) => `<g class="act-node" data-id="${a.id}" data-title="${esc(a.title)}" data-chapter="${esc(a.chapter)}" data-version="${esc(a.version)}" data-region="${esc(a.region)}" data-status="${esc(a.status)}" data-index="${a.index}">
        <circle class="act-halo2" cx="${a.x}" cy="${m.lineY}" r="20" fill="${colorOf(a.chapter)}"/>
        <circle class="act-dot2" cx="${a.x}" cy="${m.lineY}" r="9" fill="${colorOf(a.chapter)}" stroke="#0a0e16" stroke-width="2"/>
        <circle class="act-core2" cx="${a.x}" cy="${m.lineY}" r="3"/>
        <text class="act-tag" x="${a.x}" y="${m.lineY + 26}">${esc(a.tag || '')}</text>
        <circle class="act-hit2" cx="${a.x}" cy="${m.lineY}" r="18"/>
      </g>`,
    )
    .join('');

  const laneSvg = (m.laneGuides || []).map(function (g) {
    return '<g class="lane-guide"><line x1="0" y1="' + g.y + '" x2="' + m.width + '" y2="' + g.y + '"/><text x="14" y="' + (g.y - 7) + '" fill="' + g.color + '">' + esc(String(g.type).replace('任务', '' )) + '</text></g>';
  }).join('');
  const lineSegSvg = bands
    .map(
      (b) =>
        `<g class="seg"><line class="main-glow" x1="${b.x0}" y1="${m.lineY}" x2="${b.x1}" y2="${m.lineY}" stroke="${b.color}"/><line class="main-seg" x1="${b.x0}" y1="${m.lineY}" x2="${b.x1}" y2="${m.lineY}" stroke="${b.color}"/></g>`,
    )
    .join('');

  const versionTicks = [];
  const seenVer = new Set();
  for (const a of m.acts) {
    if (!a.version || seenVer.has(a.version)) continue;
    seenVer.add(a.version);
    versionTicks.push(
      `<g class="vtick"><line x1="${a.x}" y1="${m.lineY + 40}" x2="${a.x}" y2="${m.height - 44}"/><text x="${a.x}" y="${m.height - 26}" transform="rotate(-45 ${a.x} ${m.height - 26})">${esc(a.version)}</text></g>`,
    );
  }

  app().innerHTML = `
    <section class="view line-view">
      <div class="cosmos-head">
        <h1>主线长线</h1>
        <p class="muted">一条主线，从上到下：主线在上面走，支线从它身上长出来。悬停任意支线点，会告诉你它挂在哪一幕、<b>为什么</b>挂在那里。</p>
        <a class="ghost-btn" href="/line.html?game=${state.gameSlug}" target="_blank" rel="noopener">在新标签页打开 ↗</a>
      </div>
      <div class="line-wrap" id="lineWrap">
        <svg class="line-svg" viewBox="0 0 ${m.width} ${m.height}" style="width:${m.width}px" preserveAspectRatio="xMinYMid meet">
          <defs>
            <linearGradient id="mainline" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#f0c878"/>
              <stop offset="50%" stop-color="#7fb3f0"/>
              <stop offset="100%" stop-color="#e08fc0"/>
            </linearGradient>
          </defs>
          <g class="bands">${bandSvg}</g>
          <g class="lanes">${laneSvg}</g>
          <g class="main-segments">${lineSegSvg}</g>
          <g class="vticks">${versionTicks.join('')}</g>
          <g class="branches">${branchSvg}</g>
          <g class="acts">${actSvg}</g>
        </svg>
        <div class="cosmos-card line-card" id="lineCard"></div>
      </div>
      <div class="line-scroll-hint muted">← 横向滚动看完全部 50 幕 →</div>
      <div class="cosmos-legend">
        <span><i class="dot" style="background:#b39cf0"></i>传说任务</span>
        <span><i class="dot" style="background:#6fc9be"></i>世界任务</span>
        <span><i class="dot" style="background:#f0a071"></i>活动 / 限时</span>
        <span class="muted">共 ${m.acts.length} 幕主线 · ${m.branches.length} 条支线</span>
      </div>
      <div class="reason-bar">
        ${Object.entries(m.stats || {})
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<span class="reason-chip" data-src="${k}"><b>${v}</b>${esc(REASON_LABEL[k] || k)}</span>`)
          .join('')}
      </div>
      <p class="muted hint-line">挂载依据是算出来的，不是官方明说：任务原文提到某幕 > 任务链（前置任务）> 角色在主线上出场过 > 同地区主线 > 按版本。悬停支线点可看具体依据。</p>
    </section>`;

  const wrap = $('#lineWrap');
  const card = $('#lineCard');
  const showCard = (html, e) => {
    const rect = wrap.getBoundingClientRect();
    card.innerHTML = html;
    const left = Math.min(rect.width - 260, Math.max(8, e.clientX - rect.left + 16));
    const top = Math.max(8, e.clientY - rect.top + 14);
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    card.classList.add('on');
  };
  const svg = wrap.querySelector('svg');
  const setFocus = (anchorIndex) => {
    const on = anchorIndex !== null && anchorIndex !== undefined;
    svg.classList.toggle('focusing', on);
    wrap.querySelectorAll('.branch').forEach((n) => n.classList.toggle('lit', on && n.dataset.anchorIndex === String(anchorIndex)));
    wrap.querySelectorAll('.act-node').forEach((n) => n.classList.toggle('lit-act', on && n.dataset.index === String(anchorIndex)));
  };
  wrap.querySelectorAll('.branch').forEach((g) => {
    const d = g.dataset;
    g.addEventListener('mouseenter', () => setFocus(d.anchorIndex));
    g.addEventListener('mousemove', (e) =>
      showCard(
        `<div class="card-chapter">${esc(d.type)} · ${esc(d.version)}</div>
         <div class="card-title">${esc(d.title)}</div>
         <div class="card-reason"><span class="badge">${esc(REASON_LABEL[d.source] || d.source)}</span>${esc(d.reason)}</div>
         <div class="card-meta">挂到：${esc(d.anchor)}${d.region ? ' · ' + esc(d.region) : ''}</div>
         <div class="card-hint">点击查看词条</div>`,
        e,
      ),
    );
    g.addEventListener('mouseleave', () => {
      card.classList.remove('on');
      setFocus(null);
    });
    g.addEventListener('click', () => {
      location.hash = `#/${slug}/entry/${encodeURIComponent('任务')}/${d.id}`;
    });
  });
  wrap.querySelectorAll('.act-node').forEach((g) => {
    const d = g.dataset;
    g.addEventListener('mouseenter', () => setFocus(d.index));
    g.addEventListener('mousemove', (e) =>
      showCard(
        `<div class="card-chapter">${esc(d.chapter)}</div>
         <div class="card-title">${esc(d.title)}</div>
         <div class="card-meta">${esc(d.version)}${d.region ? ' · ' + esc(d.region) : ''}${d.status ? ' · ' + esc(d.status) : ''}</div>
         <div class="card-hint">点击查看词条</div>`,
        e,
      ),
    );
    g.addEventListener('mouseleave', () => {
      card.classList.remove('on');
      setFocus(null);
    });
    g.addEventListener('click', () => {
      location.hash = `#/${slug}/entry/${encodeURIComponent('任务')}/${d.id}`;
    });
  });
}

/* ---------------- 剧情星图 ---------------- */

async function viewCosmos() {
  setLoading();
  const c = await api(`/api/games/${state.gameSlug}/constellation`);
  const slug = state.gameSlug;
  if (state.cosmosRaf) cancelAnimationFrame(state.cosmosRaf);

  const chapters = (c.chapters || [])
    .map(
      (ch, i) =>
        `<path class="chap-arc" d="${ch.d}" stroke="${ch.color}" pathLength="1" style="animation-delay:${i * 70}ms"/>`,
    )
    .join('');
  const versions = (c.versions || [])
    .map(
      (v) =>
        `<text class="ver-label" x="${v.x}" y="${v.y}" transform="rotate(${v.rotate} ${v.x} ${v.y})">${esc(v.version)}</text>`,
    )
    .join('');
  const dust = (c.branches || [])
    .map(
      (b, i) =>
        `<circle class="dust" cx="${b.x}" cy="${b.y}" r="${b.r}" fill="${b.color}" style="animation-delay:${(i % 40) * 90}ms"><title>${esc(b.type)}｜${esc(b.title)}</title></circle>`,
    )
    .join('');
  const nodes = (c.acts || [])
    .map(
      (a, i) => `<g class="act" data-id="${a.id}" data-title="${esc(a.title)}" data-chapter="${esc(a.chapter)}" data-version="${esc(a.version)}" data-region="${esc(a.region)}" data-status="${esc(a.status)}">
        <circle class="act-halo" cx="${a.x}" cy="${a.y}" r="${(a.r * 2.6).toFixed(1)}" fill="${a.status === '已入库' ? '#7ee0a8' : a.color}" filter="url(#soft)"/>
        <circle class="act-dot" cx="${a.x}" cy="${a.y}" r="${a.r}" fill="${a.status === '已入库' ? '#7ee0a8' : a.color}" style="animation-delay:${i * 22}ms"/>
        <circle class="act-core" cx="${a.x}" cy="${a.y}" r="${(a.r * 0.42).toFixed(1)}"/>
        <circle class="act-hit" cx="${a.x}" cy="${a.y}" r="${Math.max(15, a.r * 2.6)}"/>
      </g>`,
    )
    .join('');
  const glows = (c.chapters || []).map((ch) => `<circle class="chap-glow" cx="${ch.glowX}" cy="${ch.glowY}" r="${ch.glowR}" fill="${ch.color}"/>`).join('');
  const rings = [c.radius - 112, c.radius - 34, c.radius, c.radius + 22]
    .map((r) => `<circle class="guide-ring" cx="${c.center.x}" cy="${c.center.y}" r="${r}"/>`)
    .join('');

  app().innerHTML = `
    <section class="view cosmos-view">
      <div class="cosmos-head">
        <h1>剧情星图</h1>
        <p class="muted">主线沿星轨从蒙德走到至冬。每个亮点是一幕（越亮越大 = 台词越多，绿色 = 已入库）；外面一圈是章节，里面一圈是版本，散落的星尘是支线。</p>
      </div>
      <div class="cosmos" id="cosmos">
        <canvas class="cosmos-stars" id="cosmosStars"></canvas>
        <svg class="cosmos-svg" viewBox="0 0 ${c.width} ${c.height}" preserveAspectRatio="xMidYMid meet">
          <defs>
            <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
            <radialGradient id="bowl" cx="50%" cy="100%" r="75%">
              <stop offset="0%" stop-color="#1b2438" stop-opacity="0.55"/>
              <stop offset="70%" stop-color="#0a0e16" stop-opacity="0"/>
            </radialGradient>
          </defs>
          <rect x="0" y="0" width="${c.width}" height="${c.height}" fill="url(#bowl)"/>
          <g class="guide-rings">${rings}</g>
          <g class="chapter-glows">${glows}</g>
          <text class="cosmos-mark" x="${c.center.x}" y="${c.center.y - 120}">原神 · 主线星轨</text>
          <g class="chapter-arcs">${chapters}</g>
          <g class="version-labels">${versions}</g>
          <g class="branch-dust">${dust}</g>
          <g class="act-nodes">${nodes}</g>
        </svg>
        <div class="cosmos-card" id="cosmosCard"></div>
      </div>
      <div class="cosmos-legend">
        <span><i class="dot dot-main"></i>主线一幕</span>
        <span><i class="dot dot-done"></i>已入库事件笔记</span>
        <span><i class="dot dot-story"></i>传说</span>
        <span><i class="dot dot-world"></i>世界任务</span>
        <span><i class="dot dot-event"></i>活动</span>
        <span class="muted">${c.total} 幕主线 · ${(c.branches || []).length} 条支线</span>
      </div>
      <div class="chapter-legend">
        ${(c.chapters || [])
          .map(
            (ch) => `<span class="ch-chip"><i class="ch-dot" style="background:${ch.color}"></i>${esc(ch.label)}<b>${ch.count}</b></span>`,
          )
          .join('')}
      </div>
    </section>`;

  startStarfield();

  const box = $('#cosmos');
  const card = $('#cosmosCard');
  box.querySelectorAll('.act').forEach((g) => {
    const info = {
      title: g.dataset.title,
      chapter: g.dataset.chapter,
      version: g.dataset.version,
      region: g.dataset.region,
      status: g.dataset.status,
      id: g.dataset.id,
    };
    g.addEventListener('mousemove', (e) => {
      const rect = box.getBoundingClientRect();
      card.innerHTML = `
        <div class="card-chapter">${esc(info.chapter)}</div>
        <div class="card-title">${esc(info.title)}</div>
        <div class="card-meta">${[info.version, info.region].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}${info.status ? `<span class="badge ${info.status === '已入库' ? 'badge-ok' : ''}">${esc(info.status)}</span>` : ''}</div>
        <div class="card-hint">点击查看词条</div>`;
      const left = Math.min(rect.width - 250, Math.max(8, e.clientX - rect.left + 16));
      const top = Math.max(8, e.clientY - rect.top + 14);
      card.style.left = left + 'px';
      card.style.top = top + 'px';
      card.classList.add('on');
    });
    g.addEventListener('mouseleave', () => card.classList.remove('on'));
    g.addEventListener('click', () => {
      location.hash = `#/${slug}/entry/${encodeURIComponent('任务')}/${info.id}`;
    });
  });
}

function startStarfield() {
  const cv = document.getElementById('cosmosStars');
  if (!cv) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const fit = () => {
    cv.width = Math.max(1, cv.clientWidth * dpr);
    cv.height = Math.max(1, cv.clientHeight * dpr);
  };
  fit();
  const ctx = cv.getContext('2d');
  const stars = Array.from({ length: 280 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.25 + Math.random() * 1.1,
    p: Math.random() * Math.PI * 2,
    s: 0.25 + Math.random() * 0.9,
  }));
  const loop = (t) => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const s of stars) {
      const a = 0.18 + 0.5 * (0.5 + 0.5 * Math.sin((t / 1000) * s.s + s.p));
      ctx.beginPath();
      ctx.fillStyle = `rgba(198,214,255,${a.toFixed(2)})`;
      ctx.arc(s.x * cv.width, s.y * cv.height, s.r * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    state.cosmosRaf = requestAnimationFrame(loop);
  };
  state.cosmosRaf = requestAnimationFrame(loop);
}

/* ---------------- 时间线 ---------------- */

const BRANCH_TYPES = [
  { key: '传说任务', label: '传说任务' },
  { key: '世界任务', label: '世界任务' },
  { key: '限时任务', label: '活动 / 限时' },
  { key: '其他任务', label: '其他' },
  { key: '未分类', label: '未分类' },
];

function versionKeyClient(v) {
  if (!v) return 9999;
  const m = /^(\d+)\.(\d+)$/.exec(v);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const cn = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const m2 = /^月之(.+)$/.exec(v);
  if (m2) return 600 + (cn[m2[1]] || 1);
  if (v === '未知版本') return 9999;
  return 9500;
}

async function viewTimeline() {
  setLoading();
  const [main, branches, viz] = await Promise.all([
    api(`/api/games/${state.gameSlug}/mainline`),
    api(`/api/games/${state.gameSlug}/branches`),
    api(`/api/games/${state.gameSlug}/timeline-svg`),
  ]);
  state.main = main;
  state.branches = branches.items || [];
  state.tlSvg = viz.svg || '';
  renderTimeline();
}

function renderTimeline() {
  const main = state.main || { total: 0, chapters: [] };
  const branches = state.branches || [];
  const isMain = (state.tlTab || 'main') === 'main';
  const counts = {};
  for (const it of branches) for (const g of it.group) counts[g] = (counts[g] || 0) + 1;

  app().innerHTML = `
    <section class="view timeline">
      <h1>剧情时间线</h1>
      <p class="muted">主线（魔神任务）是主时间线，严格按官方章节顺序推进；传说任务 / 世界任务 / 活动是分支时间线，按它们各自的版本挂出去。</p>
      ${isMain && state.tlSvg ? `<div class="viz tl-viz">${state.tlSvg}</div>` : ''}
      <div class="tl-tabs">
        <button class="tl-tab${isMain ? ' active' : ''}" data-tab="main">主时间线<span class="chip-n">${main.total || 0}</span></button>
        <button class="tl-tab${!isMain ? ' active' : ''}" data-tab="branch">分支时间线<span class="chip-n">${branches.length}</span></button>
      </div>
      ${isMain ? renderMainline(main) : renderBranches(counts)}
      <div class="tl-foot"><a href="#/${state.gameSlug}/map">查看章节总表 →</a></div>
    </section>`;

  app().querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      state.tlTab = b.dataset.tab;
      renderTimeline();
    }),
  );
  app().querySelectorAll('[data-btype]').forEach((b) =>
    b.addEventListener('click', () => {
      state.branchType = b.dataset.btype;
      renderTimeline();
    }),
  );
}

function renderMainline(main) {
  const chapters = main.chapters || [];
  if (!chapters.length) return '<div class="loading">没有主线词条</div>';
  return `<div class="spine">${chapters
    .map(
      (c) => `
    <div class="spine-chapter">
      <div class="spine-chapter-head">${esc(c.label)}<span class="muted">${esc(c.versions)}</span></div>
      ${c.acts
        .map(
          (a) => `
      <a class="spine-act" href="#/${state.gameSlug}/entry/${encodeURIComponent('任务')}/${a.id}">
        <span class="spine-dot"></span>
        <span class="spine-title">${esc(a.act ? a.act + '「' + a.title + '」' : a.title)}</span>
        <span class="spine-meta"><span class="badge">${esc(a.version || '-')}</span><span class="badge">${esc((a.regions || []).join('·') || '-')}</span>${a.status === '已入库' ? '<span class="badge badge-ok">已入库</span>' : ''}</span>
      </a>`,
        )
        .join('')}
    </div>`,
    )
    .join('')}</div>`;
}

function renderBranches(counts) {
  const type = state.branchType || '传说任务';
  const items = (state.branches || []).filter((it) => (it.group.length ? it.group : ['未分类']).includes(type));
  const byVersion = new Map();
  for (const it of items) {
    if (!byVersion.has(it.version)) byVersion.set(it.version, []);
    byVersion.get(it.version).push(it);
  }
  const versions = [...byVersion.keys()].sort((a, b) => versionKeyClient(a) - versionKeyClient(b));
  const chips = BRANCH_TYPES.map(
    (t) =>
      `<button class="chip${t.key === type ? ' active' : ''}" data-btype="${esc(t.key)}">${t.label}<span class="chip-n">${counts[t.key] || 0}</span></button>`,
  ).join('');
  const body = versions
    .map(
      (v) => `
    <div class="branch-version">
      <div class="branch-ver-head"><span class="branch-ver">${esc(v)}</span><span class="muted">${byVersion.get(v).length}</span></div>
      <div class="rows">${byVersion
        .get(v)
        .map(
          (it) => `
        <a class="row" href="#/${state.gameSlug}/entry/${encodeURIComponent('任务')}/${it.id}">
          <span class="row-title">${esc(it.title)}</span>
          <span class="row-meta">${it.act ? `<span class="badge">${esc(it.act)}</span>` : ''}${(it.regions || []).map((r) => `<span class="badge">${esc(r)}</span>`).join('')}</span>
        </a>`,
        )
        .join('')}</div>
    </div>`,
    )
    .join('');
  return `<div class="tl-toolbar"><div class="chips">${chips}</div><span class="muted">共 ${items.length} 条</span></div>${body || '<div class="loading">没有内容</div>'}`;
}

async function viewGraph() {
  setLoading();
  const [g, svg] = await Promise.all([
    api(`/api/games/${state.gameSlug}/graph`),
    api(`/api/games/${state.gameSlug}/graph-svg`),
  ]);
  app().innerHTML = `
    <section class="view">
      <h1>人物关系图</h1>
      <p class="muted">基于主线每一幕的「剧情对话」：同一幕里开口的角色之间连一条线。圆越大 = 出场幕数越多；线越粗 = 同幕次数越多。点圆跳到该角色的搜索。</p>
      <a class="ghost-btn" href="#/${state.gameSlug}/graph3d">换成 3D 版本 →</a>
      <div class="graph-stats">角色 <b>${g.nodes.length}</b> 个｜连线 <b>${g.edges.length}</b> 条</div>
      <div class="viz graph-viz">${svg.svg}</div>
      <p class="muted">只统计在观测枢「角色」频道有词条的角色；NPC 不计、别名（公子/达达利亚）未合并 —— 所以这张图只会偏少，不会凭空多出关系。</p>
    </section>`;
}

async function viewGraph3D() {
  setLoading();
  app().innerHTML = `
    <section class="view">
      <h1>人物关系图 · 3D</h1>
      <p class="muted">每个球是一个角色，球越大 = 出场主线幕数越多；连线越亮越粗 = 同幕次数越多；颜色 = 角色所在地区。拖拽旋转、Shift/右键拖拽平移、直接拖球移动角色、滚轮缩放、双击重置。</p>
      <a class="ghost-btn" href="/graph3d.html?game=${state.gameSlug}" target="_blank" rel="noopener">在新标签页打开 ↗</a>
      <div class="g3d-embed" id="g3dEmbed"></div>
    </section>`;
  const mod = await import('/graph3d.js');
  state.g3d = await mod.mountGraph3D(document.getElementById('g3dEmbed'), {
    game: state.gameSlug,
    autoRotate: true,
    showLabels: true,
    onOpen: (name) => {
      location.hash = `#/${state.gameSlug}/search/${encodeURIComponent(name)}`;
    },
  });
}

/* ---------------- 阅读器 ---------------- */

function renderDialogue(text) {
  const lines = String(text).split('\n');
  const out = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([^：:\s]{1,12})[：:]\s*(.*)$/.exec(line);
    if (m) {
      out.push(
        `<div class="dlg"><span class="speaker">${esc(m[1])}</span><span class="say">${esc(m[2]).replace(/\n/g, '<br>')}</span></div>`,
      );
    } else if (/^[➢►]/.test(line)) {
      out.push(`<div class="step">${esc(line)}</div>`);
    } else {
      out.push(`<p class="plain">${esc(line)}</p>`);
    }
  }
  return `<div class="dialogue">${out.join('')}</div>`;
}

function renderSteps(text) {
  return String(text)
    .split('\n')
    .map((l) => (l.trim() ? `<p class="plain">${esc(l.trim())}</p>` : ''))
    .join('');
}

async function viewEntry(channelKey, id) {
  setLoading();
  const e = await api(`/api/games/${state.gameSlug}/channels/${encodeURIComponent(channelKey)}/${encodeURIComponent(id)}`);
  const sections = (e.sections || [])
    .map((s) => {
      const isDialogue = /对话/.test(s.name || '');
      return `<section class="sec"><h2>${esc(s.name || '正文')}</h2>${isDialogue ? renderDialogue(s.text) : renderSteps(s.text)}</section>`;
    })
    .join('');
  app().innerHTML = `
    <article class="view entry">
      <div class="entry-head">
        <div class="crumbs"><a href="#/${state.gameSlug}/ch/${encodeURIComponent(channelKey)}">${esc(channelKey)}</a> · #${esc(e.id)}</div>
        <h1>${esc(e.title)}</h1>
        <div class="meta-row">
          ${(e.group || []).map((g) => `<span class="badge">${esc(g)}</span>`).join('')}
          ${(e.tags || []).filter((t) => /版本号/.test(t)).map((t) => `<span class="badge">${esc(t.split('/')[1])}</span>`).join('')}
          ${e.updated ? `<span class="muted">更新 ${esc(String(e.updated).slice(0, 10))}</span>` : ''}
          <a class="official" href="${esc(e.url)}" target="_blank" rel="noreferrer">官方页面 ↗</a>
        </div>
      </div>
      ${sections}
    </article>`;
}

async function viewChannel(channelKey) {
  const ch = state.meta.channels.find((c) => c.key === channelKey);
  if (!ch) throw new Error(`没有频道 ${channelKey}`);
  setLoading();
  const q = state.q || '';
  const group = state.group || '';
  const offset = state.offset || 0;
  const params = new URLSearchParams({ limit: '80', offset: String(offset) });
  if (q) params.set('q', q);
  if (group) params.set('group', group);
  const list = await api(`/api/games/${state.gameSlug}/channels/${encodeURIComponent(channelKey)}?${params}`);

  const rows = list.items
    .map(
      (it) => `
      <a class="row" href="#/${state.gameSlug}/entry/${encodeURIComponent(channelKey)}/${it.id}">
        <span class="row-title">${esc(it.title)}</span>
        <span class="row-meta">${(it.group || []).map((g) => `<span class="badge">${esc(g)}</span>`).join('')}${it.updated ? `<span class="muted">${esc(String(it.updated).slice(0, 10))}</span>` : ''}</span>
      </a>`,
    )
    .join('');

  app().innerHTML = `
    <section class="view">
      <h1>${esc(ch.label)} <span class="muted">${list.total} 条</span></h1>
      <div class="filters">
        <button class="chip${group === '' ? ' active' : ''}" data-group="">全部</button>
        ${ch.groups.map((g) => `<button class="chip${group === g ? ' active' : ''}" data-group="${esc(g)}">${esc(g)}</button>`).join('')}
      </div>
      <form class="local-search"><input type="search" placeholder="在「${esc(ch.label)}」里过滤…" value="${esc(q)}" /></form>
      <div class="rows">${rows || '<div class="loading">没有匹配的词条</div>'}</div>
      ${
        list.total > offset + list.items.length
          ? `<button class="more" data-more="${offset + list.items.length}">加载更多（还有 ${list.total - offset - list.items.length} 条）</button>`
          : ''
      }
    </section>`;

  app()
    .querySelectorAll('.chip')
    .forEach((b) =>
      b.addEventListener('click', () => {
        state.group = b.dataset.group;
        state.offset = 0;
        viewChannel(channelKey);
      }),
    );
  const form = app().querySelector('.local-search');
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    state.q = form.querySelector('input').value.trim();
    state.offset = 0;
    viewChannel(channelKey);
  });
  const more = app().querySelector('.more');
  if (more)
    more.addEventListener('click', () => {
      state.offset = Number(more.dataset.more);
      viewChannel(channelKey);
    });
}

async function viewSearch(query) {
  const q = query || state.q || '';
  app().innerHTML = `
    <section class="view">
      <h1>搜索</h1>
      <form class="local-search"><input type="search" placeholder="全库正文搜索（跨频道）…" value="${esc(q)}" /></form>
      <div id="searchResults"><div class="loading">${q ? '搜索中…' : '输入关键词'}</div></div>
    </section>`;
  const form = app().querySelector('.local-search');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = form.querySelector('input').value.trim();
    location.hash = `#/${state.gameSlug}/search/${encodeURIComponent(v)}`;
  });
  if (!q) return;
  const res = await api(`/api/games/${state.gameSlug}/search?q=${encodeURIComponent(q)}&limit=80`);
  const hl = (s) => esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  $('#searchResults').innerHTML =
    res.hits.length === 0
      ? `<p class="muted">没有找到「${esc(q)}」</p>`
      : `<p class="muted">命中 ${res.total} 条（显示 ${res.hits.length} 条）</p>` +
        res.hits
          .map(
            (h) => `
        <a class="hit" href="#/${state.gameSlug}/entry/${encodeURIComponent(h.channel)}/${h.id}">
          <div class="hit-head"><span class="badge">${esc(h.channel)}</span><b>${hl(h.title)}</b>${(h.group || []).map((g) => `<span class="badge">${esc(g)}</span>`).join('')}</div>
          <div class="hit-snippet">${hl(h.snippet)}</div>
        </a>`,
          )
          .join('');
}

async function viewNotes() {
  setLoading();
  const { notes } = await api(`/api/games/${state.gameSlug}/notes`);
  const byKind = new Map();
  for (const n of notes) {
    if (!byKind.has(n.kind)) byKind.set(n.kind, []);
    byKind.get(n.kind).push(n);
  }
  app().innerHTML = `
    <section class="view">
      <h1>我的笔记 <span class="muted">${notes.length} 篇</span></h1>
      ${[...byKind.entries()]
        .map(
          ([kind, list]) => `
        <h2 class="chapter-title">${esc(kind)}<span class="muted">${list.length}</span></h2>
        <div class="rows">${list
          .map((n) => `<a class="row" href="#/${state.gameSlug}/note/${encodeURIComponent(n.path)}"><span class="row-title">${esc(n.title)}</span><span class="row-meta muted">${esc(n.path)}</span></a>`)
          .join('')}</div>`,
        )
        .join('')}
    </section>`;
}

async function viewNote(path) {
  setLoading();
  const note = await api(`/api/games/${state.gameSlug}/note?path=${encodeURIComponent(path)}`);
  app().innerHTML = `<article class="view note"><div class="crumbs"><a href="#/${state.gameSlug}/notes">笔记</a> · ${esc(note.path)}</div>${note.html}</article>`;
}

/* ---------------- 路由 ---------------- */

async function ensureGame(slug) {
  if (!slug) return false;
  const g = state.games.find((x) => x.slug === slug);
  if (!g) return false;
  if (state.gameSlug !== slug || !state.meta) {
    state.meta = await api(`/api/games/${slug}/meta`);
    state.gameSlug = slug;
    document.documentElement.style.setProperty('--accent', g.accent);
  }
  renderGameTabs();
  renderSidebar();
  return true;
}

async function routeInner() {
  if (state.cosmosRaf) {
    cancelAnimationFrame(state.cosmosRaf);
    state.cosmosRaf = null;
  }
  if (state.g3d) {
    state.g3d.destroy?.();
    state.g3d = null;
  }
  const raw = location.hash.replace(/^#\/?/, '');
  const [slug, view, a, b] = raw.split('/');
  if (raw === '__loader') {
    setLoading('正在载入剧情资料…');
    return;
  }
  try {
    if (!slug) {
      state.gameSlug = null;
      state.meta = null;
      document.body.classList.add('home-mode');
      renderGameTabs();
      renderSidebar();
      return viewHome();
    }
    document.body.classList.remove('home-mode');
    if (!(await ensureGame(slug))) {
      setLoading();
      return viewHome();
    }
    state.offset = 0;
    if (view === 'line' || !view) return viewLine();
    if (view === 'cosmos') return viewCosmos();
    if (view === 'timeline') return viewTimeline();
    if (view === 'graph') return viewGraph();
    if (view === 'graph3d') return viewGraph3D();
    if (view === 'map') return viewMap();
    if (view === 'ch') return viewChannel(decodeURIComponent(a || ''));
    if (view === 'entry') return viewEntry(decodeURIComponent(a || ''), decodeURIComponent(b || ''));
    if (view === 'search') return viewSearch(decodeURIComponent(a || ''));
    if (view === 'notes') return viewNotes();
    if (view === 'note') return viewNote(decodeURIComponent(a || ''));
    return viewMap();
  } catch (e) {
    console.error(e);
    fail(e);
  }
}

/* ---------------- 启动 ---------------- */

async function boot() {
  initTheme();
  initNav();
  showSplash();
  const res = await api('/api/games');
  state.games = res.games;
  $('#globalSearch').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = $('#globalSearchInput').value.trim();
    const slug = state.gameSlug || (state.games[0] && state.games[0].slug);
    if (!slug) return;
    location.hash = `#/${slug}/search/${encodeURIComponent(q)}`;
  });
  renderGameTabs();
  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = `#/${state.games[0].slug}/line`;
  else route();
}


function showSplash() {
  if (sessionStorage.getItem('dsh-splash-seen')) return;
  sessionStorage.setItem('dsh-splash-seen', '1');
  const el = document.createElement('div');
  el.id = 'splash';
  el.innerHTML =
    '<div class="splash-mark"></div>' +
    '<div class="splash-bar"><div class="splash-fill"></div><div class="splash-diamond"></div></div>' +
    '<p class="splash-text">把旅行里的一点一滴收进相册，<br>世界就被留住了。</p>' +
    '<div class="splash-pct">0%</div>';
  document.body.appendChild(el);
  const fill = el.querySelector('.splash-fill');
  const diamond = el.querySelector('.splash-diamond');
  const pct = el.querySelector('.splash-pct');
  let value = 0;
  const timer = setInterval(() => {
    value = Math.min(100, value + 9 + Math.random() * 14);
    const v = Math.round(value);
    fill.style.width = v + '%';
    diamond.style.left = v + '%';
    pct.textContent = v + '%';
    if (value >= 100) {
      clearInterval(timer);
      setTimeout(() => el.classList.add('done'), 260);
      setTimeout(() => el.remove(), 900);
    }
  }, 95);
}


function initNav() {
  const bar = document.querySelector('.topbar');
  if (!bar || document.getElementById('navBtn')) return;
  const btn = document.createElement('button');
  btn.id = 'navBtn';
  btn.className = 'icon-btn nav-btn';
  btn.type = 'button';
  btn.title = '展开/收起目录';
  btn.textContent = '☰';
  const tabs = bar.querySelector('.game-tabs');
  if (tabs) tabs.after(btn); else bar.appendChild(btn);
  const backdrop = document.createElement('div');
  backdrop.className = 'nav-backdrop';
  document.body.appendChild(backdrop);
  const setOpen = (v) => document.body.classList.toggle('nav-open', v);
  btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!document.body.classList.contains('nav-open')); });
  backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('click', (e) => {
    if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar') && !e.target.closest('#navBtn')) setOpen(false);
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
}

const routeBar = (() => {
  let el = null;
  let timer = null;
  return {
    start() {
      this.shownAt = performance.now();
      if (!el) {
        el = document.createElement('div');
        el.id = 'routeBar';
        document.body.appendChild(el);
      }
      clearInterval(timer);
      el.style.opacity = '1';
      el.style.width = '8%';
      let w = 8;
      timer = setInterval(() => {
        w = Math.min(80, w + Math.random() * 12);
        el.style.width = w + '%';
      }, 170);
    },
    done() {
      clearInterval(timer);
      if (!el) return;
      const wait = Math.max(0, 320 - (performance.now() - (this.shownAt || 0)));
      if (wait > 0) {
        setTimeout(() => this.done(), wait);
        return;
      }
      el.style.width = '100%';
      setTimeout(() => { el.style.opacity = '0'; }, 180);
      setTimeout(() => { el.style.width = '0'; }, 620);
    },
  };
})();
const THEME_KEY = 'dsh-theme';
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(THEME_KEY, t); } catch {}
  const btn = document.getElementById('themeToggle');
  if (btn) btn.textContent = t === 'dark' ? '❖' : '☾';
}
function initTheme() {
  let t = 'gallery';
  try { t = localStorage.getItem(THEME_KEY) || 'gallery'; } catch {}
  try {
    const q = new URLSearchParams(location.search).get('theme');
    if (q === 'gallery' || q === 'album' || q === 'dark' || q === 'light') t = q;
  } catch {}
  applyTheme(t);
  const btn = document.getElementById('themeToggle');
  if (btn) btn.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'album' : 'dark';
    applyTheme(cur);
  });
}

boot().catch((e) => {
  console.error(e);
  app().innerHTML = `<div class="error"><h2>启动失败</h2><p>${esc(e.message)}</p></div>`;
});
