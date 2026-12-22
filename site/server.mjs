#!/usr/bin/env node
/**
 * 本地剧情站（零依赖）
 *
 *   node site/server.mjs            # 默认 http://127.0.0.1:4318
 *   PORT=4400 node site/server.mjs  # 换端口
 *
 * 结构：/api/games/<slug>/... 提供 JSON；/ 提供 site/public 下的静态文件。
 * 新游戏：在 site/games.json 里加一条（provider 用现成的 obc，或自己写一个 provider）。
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGames } from './lib/store.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, 'public');
const PORT = Number(process.env.PORT || 4318);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const json = (res, code, data) => {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
};

const games = await loadGames();
const bySlug = new Map(games.map((g) => [g.slug, g]));

function gameOf(req) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    }); // api, games, <slug>, ...
  if (parts[0] !== 'api' || parts[1] !== 'games') return null;
  const slug = parts[2];
  const g = bySlug.get(slug);
  return g ? { game: g, rest: parts.slice(3), url } : { game: null, rest: parts.slice(3), url, unknownSlug: slug };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // ---------- API ----------
  if (url.pathname.startsWith('/api/')) {
    try {
      if (url.pathname === '/api/games') {
        return json(res, 200, {
          games: games.map((g) => ({
            slug: g.slug,
            name: g.name,
            nameEn: g.nameEn,
            accent: g.accent,
            counts: Object.fromEntries(g.data.channels.map((c) => [c.key, c.entries.length])),
            notes: g.data.notes.length,
          })),
        });
      }

      if (url.pathname === '/api/health') {
        const mu = process.memoryUsage();
        return json(res, 200, {
          rssMB: Number((mu.rss / 1048576).toFixed(1)),
          heapUsedMB: Number((mu.heapUsed / 1048576).toFixed(1)),
          heapTotalMB: Number((mu.heapTotal / 1048576).toFixed(1)),
          uptimeSec: Math.round(process.uptime()),
          node: process.version,
          games: games.map((g) => ({
            slug: g.slug,
            entries: g.data.channels.reduce((n, c) => n + c.entries.length, 0),
            noteCount: g.data.notes.length,
          })),
        });
      }

      const ctx = gameOf(req);
      if (!ctx) return json(res, 404, { error: 'not found' });
      if (!ctx.game) return json(res, 404, { error: `unknown game: ${ctx.unknownSlug}` });
      const { game, rest } = ctx;
      const [kind, a, b] = rest;

      if (kind === 'meta') return json(res, 200, game.meta());

      if (kind === 'channels' && a) {
        if (b) {
          const entry = game.entry(a, b);
          if (!entry) return json(res, 404, { error: 'entry not found' });
          return json(res, 200, { channel: a, ...entry });
        }
        const list = game.list(a, {
          group: url.searchParams.get('group') || '',
          q: url.searchParams.get('q') || '',
          chapter: url.searchParams.get('chapter') || '',
          offset: Number(url.searchParams.get('offset') || 0),
          limit: Number(url.searchParams.get('limit') || 60),
        });
        if (!list) return json(res, 404, { error: `unknown channel: ${a}` });
        return json(res, 200, list);
      }

      if (kind === 'search') {
        const channels = (url.searchParams.get('channels') || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return json(res, 200, game.search(url.searchParams.get('q') || '', { channels, limit: Number(url.searchParams.get('limit') || 40) }));
      }

      if (kind === 'storymap') return json(res, 200, { rows: game.storyMap() });

      if (kind === 'mainline') return json(res, 200, game.mainline());
      if (kind === 'branches') return json(res, 200, game.branches());
      if (kind === 'timeline-svg') return json(res, 200, game.timelineSvgV2());
      if (kind === 'constellation') return json(res, 200, game.constellation());
      if (kind === 'branchmap') return json(res, 200, game.branchMap());
      if (kind === 'graph') return json(res, 200, game.graph());
      if (kind === 'graph3d') return json(res, 200, game.graph3d());
      if (kind === 'graph-svg') return json(res, 200, game.graphSvg());

      if (kind === 'timeline') {
        if (a === 'all') return json(res, 200, { items: game.timelineAll() });
        if (!a) return json(res, 200, game.timeline());
        const types = (url.searchParams.get('types') || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return json(res, 200, {
          version: a,
          items: game.timelineVersion(a, { types, region: url.searchParams.get('region') || '' }),
        });
      }

      if (kind === 'notes') return json(res, 200, { notes: game.notes() });
      if (kind === 'note') {
        const note = game.note(url.searchParams.get('path') || '');
        return note ? json(res, 200, note) : json(res, 404, { error: 'note not found' });
      }

      return json(res, 404, { error: 'unknown api' });
    } catch (e) {
      console.error('[api error]', req.url, e);
      return json(res, 500, { error: e.message });
    }
  }

  // ---------- 静态 ----------
  let rel = normalize(decodeURIComponent(url.pathname));
  if (rel === '/' || rel === '\\') rel = '/index.html';
  const abs = join(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC) || !existsSync(abs) || !statSync(abs).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('404');
  }
  res.writeHead(200, {
    'content-type': MIME[extname(abs).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  res.end(readFileSync(abs));
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\n端口 ${PORT} 已被占用。`);
    console.error(`  · 可能剧情站已经在运行：先打开 http://${HOST}:${PORT} 看看`);
    console.error('  · 想换端口：set PORT=4400 && node site\\server.mjs');
    console.error('  · 想停掉旧的：双击 site\\停止剧情站.cmd\n');
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  const total = games.reduce((n, g) => n + g.data.channels.reduce((m, c) => m + c.entries.length, 0), 0);
  const url = `http://${HOST}:${PORT}`;
  console.log(`剧情站已启动: ${url}`);
  console.log(`游戏: ${games.map((g) => `${g.name}(${g.slug})`).join(', ')}｜词条合计 ${total} 条`);
  console.log('按 Ctrl+C 停止');
  if (process.argv.includes('--open')) {
    try {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } else {
        spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch {
      /* 打不开浏览器就让用户自己点 */
    }
  }
});
