/**
 * 人物关系图 · 3D 画布（零依赖，Canvas 2D 透视投影）
 *
 * 性能要点：
 *  - 旋转矩阵每帧只算一次，所有节点复用它
 *  - 边预先存成索引三元组，避免每帧 Map 查名字
 *  - 静止（不自动旋转 / 无交互）时不重绘
 *  - 标签做屏幕空间避让，并按缩放级别控制数量
 */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export async function mountGraph3D(host, opts = {}) {
  const game = opts.game;
  const res = await fetch(`/api/games/${game}/graph3d`);
  if (!res.ok) throw new Error(`graph3d ${res.status}`);
  const data = await res.json();

  const canvas = document.createElement('canvas');
  canvas.className = 'g3d-canvas';
  const card = document.createElement('div');
  card.className = 'cosmos-card g3d-card';
  host.append(canvas, card);

  const ctx = canvas.getContext('2d', { alpha: true });
  const nodes = data.nodes || [];
  const centroids = data.centroids || [];
  const N = nodes.length;
  const idxOf = new Map(nodes.map((n, i) => [n.name, i]));
  const edges = (data.edges || [])
    .map((e) => [idxOf.get(e.a), idxOf.get(e.b), e.w])
    .filter(([a, b]) => a !== undefined && b !== undefined);
  const maxW = Math.max(1, data.maxWeight || 1);

  const neighbors = nodes.map(() => new Set());
  for (const [a, b] of edges) {
    neighbors[a].add(b);
    neighbors[b].add(a);
  }

  const view = {
    yaw: 0.55,
    pitch: 0.2,
    zoom: 1.1,
    panX: 0,
    panY: 0,
    auto: opts.autoRotate !== false,
    labels: opts.showLabels !== false,
    regions: opts.showRegions !== false,
  };
  const DEFAULT = { yaw: 0.55, pitch: 0.2, zoom: 1.1, panX: 0, panY: 0 };
  {
    const q = new URLSearchParams(location.search);
    const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
    view.yaw = num('yaw', view.yaw);
    view.pitch = num('pitch', view.pitch);
    view.zoom = num('zoom', view.zoom);
    view.panX = num('panx', 0);
    view.panY = num('pany', 0);
  }
  const origin = nodes.map((n) => ({ x: n.x, y: n.y, z: n.z }));
  const pinned = new Set();

  let W = 1;
  let H = 1;
  let dpr = 1;
  let hovered = -1;
  let dragging = false;
  let dragMode = '';
  let dragIdx = -1;
  let moved = 0;
  let lastX = 0;
  let lastY = 0;
  let raf = 0;
  let alive = true;
  let dirty = true;
  const FOCAL = 900;

  // 每帧复用的投影结果
  const sx = new Float32Array(N);
  const sy = new Float32Array(N);
  const ss = new Float32Array(N);
  const sz = new Float32Array(N);
  const order = new Array(N);

  let cosY = 1;
  let sinY = 0;
  let cosP = 1;
  let sinP = 0;

  function resize() {
    const r = host.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty = true;
  }

  function projectAll() {
    cosY = Math.cos(view.yaw);
    sinY = Math.sin(view.yaw);
    cosP = Math.cos(view.pitch);
    sinP = Math.sin(view.pitch);
    const z = view.zoom;
    for (let i = 0; i < N; i += 1) {
      const n = nodes[i];
      const x1 = n.x * cosY - n.z * sinY;
      const z1 = n.x * sinY + n.z * cosY;
      const y1 = n.y * cosP - z1 * sinP;
      const z2 = n.y * sinP + z1 * cosP;
      const s = FOCAL / (FOCAL + z2);
      sx[i] = W / 2 + view.panX + x1 * s * z;
      sy[i] = H / 2 + view.panY + y1 * s * z;
      ss[i] = s;
      sz[i] = z2;
    }
  }

  function projectPoint(x, y, z) {
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y1 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;
    const s = FOCAL / (FOCAL + z2);
    return { x: W / 2 + view.panX + x1 * s * view.zoom, y: H / 2 + view.panY + y1 * s * view.zoom, s };
  }

  function draw() {
    projectAll();
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createRadialGradient(W / 2, H * 0.48, 30, W / 2, H * 0.48, Math.max(W, H) * 0.72);
    bg.addColorStop(0, 'rgba(52,72,124,0.18)');
    bg.addColorStop(0.6, 'rgba(12,18,32,0.10)');
    bg.addColorStop(1, 'rgba(5,7,12,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const focus = hovered >= 0 ? hovered : -1;
    const near = focus >= 0 ? neighbors[focus] : null;

    // 边
    for (let k = 0; k < edges.length; k += 1) {
      const [a, b, w] = edges[k];
      const depth = clamp((ss[a] + ss[b]) / 2 - 0.55, 0.12, 1);
      const rel = w / maxW;
      let alpha = (0.05 + rel * 0.3) * depth;
      let lineWidth = 0.5 + rel * 1.7;
      let color = 'rgba(150,175,225,';
      if (focus >= 0) {
        if (a === focus || b === focus) {
          alpha = 0.6 + rel * 0.35;
          lineWidth = 0.9 + rel * 2.1;
          color = 'rgba(240,200,120,';
        } else {
          alpha *= 0.14;
        }
      }
      ctx.strokeStyle = color + alpha.toFixed(3) + ')';
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(sx[a], sy[a]);
      ctx.lineTo(sx[b], sy[b]);
      ctx.stroke();
    }

    // 地区簇标签（画在节点下面）
    if (view.regions) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const c of centroids) {
        if (c.count < 2) continue;
        const p = projectPoint(c.x, c.y, c.z);
        ctx.globalAlpha = 0.32;
        ctx.fillStyle = c.color;
        ctx.font = '600 13px -apple-system, "Microsoft YaHei", sans-serif';
        ctx.fillText(c.region, p.x, p.y - 30);
      }
      ctx.globalAlpha = 1;
    }

    // 节点：远 → 近
    for (let i = 0; i < N; i += 1) order[i] = i;
    order.sort((a, b) => sz[b] - sz[a]);
    for (const i of order) {
      const n = nodes[i];
      const rad = Math.max(1.5, n.r * ss[i] * view.zoom);
      const dim = focus >= 0 && i !== focus && !(near && near.has(i));
      const depthAlpha = 0.4 + 0.6 * clamp((ss[i] - 0.72) / 0.55, 0, 1);
      ctx.globalAlpha = dim ? 0.2 : depthAlpha;

      // 光晕
      ctx.shadowBlur = 12 * ss[i] * view.zoom;
      ctx.shadowColor = n.color;
      ctx.fillStyle = n.color;
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // 暗色描边 + 白色核心
      ctx.lineWidth = Math.max(1, rad * 0.28);
      ctx.strokeStyle = 'rgba(8,11,18,0.85)';
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], Math.max(0.8, rad * 0.34), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 标签：按优先级贪心避让
    if (view.labels) {
      const minR = view.zoom < 0.9 ? 7.2 : view.zoom < 1.4 ? 6 : 5;
      const cands = [];
      for (let i = 0; i < N; i += 1) {
        const n = nodes[i];
        const isFocus = i === focus;
        const isNear = near && near.has(i);
        if (!isFocus && !isNear && n.r < minR) continue;
        cands.push({ i, pri: (isFocus ? 100 : isNear ? 50 : 0) + n.r * 4 + ss[i] * 3 });
      }
      cands.sort((a, b) => b.pri - a.pri);
      const placed = [];
      const limit = view.zoom < 0.9 ? 26 : 40;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const c of cands) {
        if (placed.length >= limit) break;
        const n = nodes[c.i];
        const rad = Math.max(1.5, n.r * ss[c.i] * view.zoom);
        const fs = Math.max(10, Math.min(15, 11 * Math.min(1.35, ss[c.i] * view.zoom)));
        const w = n.name.length * fs * 1.06 + 8;
        const x = sx[c.i] + rad + 5;
        const y = sy[c.i];
        const box = { x, y: y - fs * 0.78, w, h: fs * 1.56 };
        if (box.x + box.w > W - 6 || box.y < 2 || box.y + box.h > H - 2) continue;
        let hit = false;
        for (const p of placed) {
          if (box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y) {
            hit = true;
            break;
          }
        }
        if (hit) continue;
        placed.push(box);
        ctx.globalAlpha = c.i === focus ? 1 : 0.86;
        ctx.font = `${c.i === focus ? '600 ' : ''}${fs}px -apple-system, "Microsoft YaHei", sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(5,7,12,0.85)';
        ctx.strokeText(n.name, x, y);
        ctx.fillStyle = '#dfe8f8';
        ctx.fillText(n.name, x, y);
      }
      ctx.globalAlpha = 1;
    }
  }

  function loop() {
    if (!alive) return;
    if (view.auto && !dragging) {
      view.yaw += 0.0013;
      dirty = true;
    }
    if (dirty) {
      draw();
      dirty = false;
    }
    raf = requestAnimationFrame(loop);
  }

  function reset() {
    view.yaw = DEFAULT.yaw;
    view.pitch = DEFAULT.pitch;
    view.zoom = DEFAULT.zoom;
    view.panX = 0;
    view.panY = 0;
    for (const i of pinned) {
      nodes[i].x = origin[i].x;
      nodes[i].y = origin[i].y;
      nodes[i].z = origin[i].z;
    }
    pinned.clear();
    dirty = true;
  }

  /* ---------- 交互 ---------- */

  function pick(mx, my) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < N; i += 1) {
      const rad = Math.max(9, nodes[i].r * ss[i] * view.zoom + 4);
      const d = Math.hypot(sx[i] - mx, sy[i] - my);
      if (d < rad && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  function pointerDown(e) {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const hit = pick(mx, my);
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    dragging = true;
    if (e.button === 2 || e.button === 1 || e.shiftKey || e.altKey) {
      dragMode = 'pan';
      canvas.style.cursor = 'move';
    } else if (hit >= 0) {
      dragMode = 'node';
      dragIdx = hit;
      card.classList.remove('on');
    } else {
      dragMode = 'rotate';
    }
    canvas.setPointerCapture?.(e.pointerId);
    canvas.classList.add('dragging');
  }
  function pointerMove(e) {
    if (dragging) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (dragMode === 'pan') {
        view.panX += dx;
        view.panY += dy;
      } else if (dragMode === 'node' && dragIdx >= 0) {
        // 沿相机右/上方向移动节点，拖动才有“抓住球”的手感
        const i = dragIdx;
        pinned.add(i);
        const n = nodes[i];
        const k = (ss[i] || 1) * view.zoom || 1;
        const dxw = dx / k;
        const dyw = dy / k;
        const rx = cosY, rz = -sinY;
        const ux = -sinY * sinP, uy = cosP, uz = -cosY * sinP;
        const ox = -sinY * cosP, oy = -sinP, oz = -cosY * cosP;
        n.x += rx * dxw + ux * dyw;
        n.y += uy * dyw;
        n.z += rz * dxw + uz * dyw;
      } else {
        view.yaw += dx * 0.006;
        view.pitch = clamp(view.pitch - dy * 0.005, -1.2, 1.2);
      }
      dirty = true;
      return;
    }
    const r = canvas.getBoundingClientRect();
    const hit = pick(e.clientX - r.left, e.clientY - r.top);
    if (hit !== hovered) {
      hovered = hit;
      dirty = true;
      if (hit >= 0) {
        const n = nodes[hit];
        card.innerHTML = `<div class="card-chapter">${n.region} · 出场 ${n.acts} 幕</div>
          <div class="card-title">${n.name}</div>
          <div class="card-meta"><span>关系 ${n.degree} 条</span></div>
          <div class="card-hint">单击搜索该角色 · 拖拽旋转</div>`;
        card.style.left = Math.min(W - 250, e.clientX - r.left + 16) + 'px';
        card.style.top = Math.max(8, e.clientY - r.top + 12) + 'px';
        card.classList.add('on');
        canvas.style.cursor = 'pointer';
      } else {
        card.classList.remove('on');
        canvas.style.cursor = 'grab';
      }
    }
  }
  function pointerUp() {
    dragging = false;
    dragMode = '';
    dragIdx = -1;
    canvas.classList.remove('dragging');
  }
  function click() {
    if (moved > 6 || hovered < 0) return;
    if (opts.onOpen) opts.onOpen(nodes[hovered].name);
  }
  function wheel(e) {
    e.preventDefault();
    view.zoom = clamp(view.zoom * Math.exp(-e.deltaY * 0.0012), 0.35, 3.5);
    dirty = true;
  }
  function dblclick(e) {
    const r = canvas.getBoundingClientRect();
    const hit = pick(e.clientX - r.left, e.clientY - r.top);
    if (hit >= 0) {
      nodes[hit].x = origin[hit].x;
      nodes[hit].y = origin[hit].y;
      nodes[hit].z = origin[hit].z;
      pinned.delete(hit);
      dirty = true;
      return;
    }
    reset();
  }
  function onVisibility() {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf && alive) loop();
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('click', click);
  canvas.addEventListener('dblclick', dblclick);
  document.addEventListener('visibilitychange', onVisibility);
  const ro = new ResizeObserver(() => {
    resize();
    dirty = true;
  });
  ro.observe(host);

  resize();
  loop();

  return {
    nodes: N,
    edges: edges.length,
    regions: data.regions || [],
    reset,
    setAutoRotate(v) {
      view.auto = !!v;
      dirty = true;
    },
    setLabels(v) {
      view.labels = !!v;
      dirty = true;
    },
    setRegions(v) {
      view.regions = !!v;
      dirty = true;
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', pointerUp);
      canvas.removeEventListener('pointercancel', pointerUp);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('click', click);
      canvas.removeEventListener('dblclick', dblclick);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.remove();
      card.remove();
    },
  };
}
