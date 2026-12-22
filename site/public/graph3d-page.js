import { mountGraph3D } from '/graph3d.js';

const $ = (sel) => document.querySelector(sel);
const host = $('#host');

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json();
}

async function bootInner() {
  const games = await api('/api/games');
  const wanted = new URLSearchParams(location.search).get('game');
  const game = games.games.some((g) => g.slug === wanted) ? wanted : games.games[0].slug;

  let mem = '';
  try {
    const h = await api('/api/health');
    mem = `${h.rssMB} MB`;
  } catch {}

  const view = await mountGraph3D(host, {
    game,
    autoRotate: true,
    showLabels: true,
    onOpen: (name) => {
      window.open(`${location.origin}/#/${game}/search/${encodeURIComponent(name)}`, '_blank', 'noopener');
    },
  });

  const regionColor = new Map();
  for (const n of (view.regions || [])) regionColor.set(n, null);
  // 用真实节点颜色补全地区图例
  const nodesRes = await api(`/api/games/${game}/graph3d`);
  const colors = new Map();
  for (const n of nodesRes.nodes) if (!colors.has(n.region)) colors.set(n.region, n.color);
  $('#g3dRegions').innerHTML = [...colors.entries()]
    .map(([region, color]) => `<span><i style="background:${color}"></i>${region}</span>`)
    .join('');

  $('#g3dsub').textContent = `${view.nodes} 个角色 · ${view.edges} 条关系 · ${colors.size} 个地区 · 服务端 ${mem}`;
  $('#sstatus').textContent = `角色 ${view.nodes} · 连线 ${view.edges} · 拖拽旋转 · Shift+拖拽平移 · 拖球移动 · 滚轮缩放 · 内存 ${mem}`;

  let auto = true;
  let labels = true;
  $('#btnAuto').classList.add('on');
  $('#btnLabels').classList.add('on');

  $('#btnAuto').addEventListener('click', () => {
    auto = !auto;
    view.setAutoRotate(auto);
    $('#btnAuto').classList.toggle('on', auto);
  });
  $('#btnLabels').addEventListener('click', () => {
    labels = !labels;
    view.setLabels(labels);
    $('#btnLabels').classList.toggle('on', labels);
  });
  let regions = true;
  $('#btnRegions').classList.add('on');
  $('#btnRegions').addEventListener('click', () => {
    regions = !regions;
    view.setRegions(regions);
    $('#btnRegions').classList.toggle('on', regions);
  });
  $('#btnReset').addEventListener('click', () => view.reset());
  $('#btnLegend').addEventListener('click', () => $('#g3dlegend').classList.toggle('on'));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') view.reset();
    if (e.key === 'a' || e.key === 'A') {
      auto = !auto;
      view.setAutoRotate(auto);
      $('#btnAuto').classList.toggle('on', auto);
    }
    if (e.key === 'l' || e.key === 'L') $('#g3dlegend').classList.toggle('on');
  });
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
