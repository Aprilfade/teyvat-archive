/**
 * 游戏仓库：加载 games.json，按 provider 载入数据，并提供 API 需要的查询能力。
 * 所有游戏共用同一套查询逻辑 —— 新游戏只需在 games.json 里加一条 + 对应 provider。
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown } from './markdown.mjs';

const SITE_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const TYPE_ORDER = { 魔神任务: 0, 传说任务: 1, 世界任务: 2, 限时任务: 3, 其他任务: 4 };

const escapeXml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** 版本标签 → 可排序的 key：1.0~7.2 走百进制，月之N 排在 5.8 之后、7.0 之前 */
export function versionKey(v) {
  if (!v) return 9999;
  const m = /^(\d+)\.(\d+)$/.exec(v);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const m2 = /^月之(.+)$/.exec(v);
  if (m2) return 600 + (CN_NUM[m2[1]] || 1);
  return 9500;
}

const chapterRank = (c) => {
  const t = String(c || '').trim();
  if (!t) return 900;
  if (t === '序章') return 0;
  const m = /^第(.+?)章$/.exec(t);
  if (m) return CN_NUM[m[1]] || 9;
  if (t === '间章') return 500;
  if (t === '空月之歌') return 600;
  return 900;
};

const actRank = (a) => {
  const t = String(a || '').trim();
  if (!t) return 0;
  if (t === '序奏') return -2;
  if (t === '序幕') return -1;
  if (t === '幕间') return 50;
  const m = /第(.+?)幕/.exec(t);
  return m ? CN_NUM[m[1]] || 0 : 0;
};

export class Game {
  constructor(spec) {
    this.slug = spec.slug;
    this.name = spec.name;
    this.nameEn = spec.nameEn || '';
    this.accent = spec.accent || '#d3b06b';
    this.spec = spec;
    this.gameRoot = isAbsolute(spec.config.root) ? spec.config.root : resolve(SITE_DIR, spec.config.root);
    this.loaded = false;
    this._hay = new Map();
  }

  async load() {
    if (this.loaded) return this;
    const providerName = this.spec.provider;
    let provider;
    try {
      provider = await import(`./providers/${providerName}.mjs`);
    } catch (e) {
      throw new Error(`provider "${providerName}" 加载失败：${e.message}`);
    }
    this.data = await provider.load(this.spec.config, { gameRoot: this.gameRoot });
    this.channelMap = new Map(this.data.channels.map((c) => [c.key, c]));
    this.entryIndex = new Map();
    for (const ch of this.data.channels) {
      const m = new Map();
      for (const e of ch.entries) m.set(e.id, e);
      this.entryIndex.set(ch.key, m);
    }
    this.noteMap = new Map(this.data.notes.map((n) => [n.path.replace(/\.md$/, '').replace(/^.*\//, ''), n.path]));
    this.loaded = true;
    return this;
  }

  meta() {
    return {
      slug: this.slug,
      name: this.name,
      nameEn: this.nameEn,
      accent: this.accent,
      counts: Object.fromEntries(this.data.channels.map((c) => [c.key, c.entries.length])),
      channels: this.data.channels.map((c) => ({
        key: c.key,
        label: c.label,
        groupLabel: c.groupLabel,
        count: c.entries.length,
        groups: [...new Set(c.entries.flatMap((e) => e.group || []))].sort((a, b) => a.localeCompare(b, 'zh')),
      })),
      notes: this.data.notes.length,
      storyMap: this.data.storyMap ? this.data.storyMap.length : 0,
    };
  }

  haystack(channelKey, entry) {
    const key = channelKey + ':' + entry.id;
    const hit = this._hay.get(key);
    if (hit) return hit;
    const text = `${entry.title}\n${(entry.sections || []).map((s) => `${s.name}\n${s.text}`).join('\n')}`;
    const v = { text, lower: text.toLowerCase() };
    this._hay.set(key, v);
    return v;
  }

  list(channelKey, { group, q, offset = 0, limit = 60, chapter } = {}) {
    const ch = this.channelMap.get(channelKey);
    if (!ch) return null;
    let rows = ch.entries;
    if (group) rows = rows.filter((e) => (e.group || []).includes(group));
    if (chapter) rows = rows.filter((e) => e.chapter === chapter);
    if (q) {
      const needle = q.toLowerCase();
      rows = rows.filter((e) => this.haystack(channelKey, e).lower.includes(needle));
    }
    const total = rows.length;
    const page = rows.slice(Number(offset), Number(offset) + Number(limit)).map((e) => ({
      id: e.id,
      title: e.title,
      group: e.group,
      tags: e.tags,
      updated: e.updated,
      chapter: e.chapter || '',
      act: e.act || '',
      actName: e.actName || '',
    }));
    return { total, offset: Number(offset), limit: Number(limit), items: page };
  }

  entry(channelKey, id) {
    const m = this.entryIndex.get(channelKey);
    if (!m) return null;
    return m.get(String(id)) || null;
  }

  search(q, { channels = null, limit = 40 } = {}) {
    const needle = String(q || '').trim().toLowerCase();
    if (!needle) return { q, total: 0, hits: [] };
    const keys = channels && channels.length ? channels : [...this.channelMap.keys()];
    const hits = [];
    for (const key of keys) {
      const ch = this.channelMap.get(key);
      if (!ch) continue;
      for (const e of ch.entries) {
        const { text, lower } = this.haystack(key, e);
        const at = lower.indexOf(needle);
        if (at < 0) continue;
        const from = Math.max(0, at - 70);
        const snippet = text.slice(from, at + needle.length + 90).replace(/\s+/g, ' ');
        hits.push({
          channel: key,
          id: e.id,
          title: e.title,
          group: e.group,
          snippet: (from > 0 ? '…' : '') + snippet + '…',
        });
      }
    }
    return { q, total: hits.length, hits: hits.slice(0, Number(limit)) };
  }

  storyMap() {
    return this.data.storyMap || null;
  }

  /** 主时间线：只收魔神任务，严格按官方顺序（版本 → 章 → 幕，间章按版本插进去） */
  mainline() {
    const ch = this.channelMap.get('任务');
    if (!ch) return { total: 0, chapters: [] };
    const statusById = new Map(
      (this.data.storyMap || []).filter((r) => r.id).map((r) => [String(r.id), r.status]),
    );
    const acts = ch.entries
      .filter((e) => (e.group || []).includes('魔神任务'))
      .slice()
      .sort(
        (a, b) =>
          versionKey(a.version) - versionKey(b.version) ||
          chapterRank(a.chapter) - chapterRank(b.chapter) ||
          actRank(a.act) - actRank(b.act),
      );
    const chapters = [];
    for (const e of acts) {
      const label = e.chapter === '间章' ? `间章 · ${e.act || ''}`.trim() : e.chapter || '未分章';
      let g = chapters[chapters.length - 1];
      if (!g || g.label !== label) {
        g = { label, versions: [], acts: [] };
        chapters.push(g);
      }
      if (e.version && !g.versions.includes(e.version)) g.versions.push(e.version);
      g.acts.push({
        id: e.id,
        act: e.act || '',
        title: e.actName || e.title,
        version: e.version || '',
        regions: e.regions || [],
        status: statusById.get(e.id) || '',
      });
    }
    for (const g of chapters) g.versions = g.versions.join(' · ');
    return { total: acts.length, chapters };
  }

  /** 分支时间线：传说 / 世界 / 活动 / 其他，各按版本分开 */
  branches() {
    const ch = this.channelMap.get('任务');
    if (!ch) return { items: [] };
    const items = ch.entries
      .filter((e) => !(e.group || []).includes('魔神任务'))
      .map((e) => ({
        id: e.id,
        title: e.title,
        group: e.group && e.group.length ? e.group : ['未分类'],
        version: e.version || '未知版本',
        regions: e.regions || [],
        act: e.chapter === '传说任务' ? e.act || '' : '',
      }));
    return { items };
  }

  /** 时间线：按版本号聚合任务频道的条数 */
  timeline() {
    const ch = this.channelMap.get('任务') || this.data.channels[0];
    if (!ch) return { channel: '', versions: [], regions: [] };
    const buckets = new Map();
    for (const e of ch.entries) {
      const v = e.version || '未知版本';
      if (!buckets.has(v)) buckets.set(v, { version: v, key: versionKey(e.version), counts: {}, total: 0, mainActs: 0 });
      const b = buckets.get(v);
      const types = e.group && e.group.length ? e.group : ['未分类'];
      for (const t of types) b.counts[t] = (b.counts[t] || 0) + 1;
      b.total += 1;
      if ((e.group || []).includes('魔神任务')) b.mainActs += 1;
    }
    const versions = [...buckets.values()].sort(
      (a, b) => a.key - b.key || String(a.version).localeCompare(String(b.version), 'zh'),
    );
    const regions = [...new Set(ch.entries.flatMap((e) => e.regions || []))].sort((a, b) => a.localeCompare(b, 'zh'));
    return { channel: ch.key, versions, regions };
  }

  /** 某版本下的全部条目（时间线前端一次拿全量，本地过滤） */
  timelineAll() {
    const ch = this.channelMap.get('任务') || this.data.channels[0];
    if (!ch) return [];
    return ch.entries.map((e) => ({
      id: e.id,
      title: e.title,
      version: e.version || '未知版本',
      group: e.group && e.group.length ? e.group : ['未分类'],
      regions: e.regions || [],
      chapter: e.chapter || '',
      act: e.act || '',
    }));
  }

  /** 人物关系图数据：主线每一幕里同时出场的角色之间连一条边 */
  graph() {
    const task = this.channelMap.get('任务');
    const roles = this.channelMap.get('角色');
    if (!task || !roles) return { nodes: [], edges: [] };
    const names = new Set(
      roles.entries.map((e) => String(e.title).replace(/【[^】]*】/g, '').trim()).filter(Boolean),
    );
    const SPEAKER = /^([^：:\s]{1,12})[：:]/;
    const nodeActs = new Map();
    const edgeW = new Map();
    for (const act of task.entries) {
      if (!(act.group || []).includes('魔神任务')) continue;
      const speakers = new Set();
      for (const sec of act.sections || []) {
        if (!/对话/.test(sec.name || '')) continue;
        for (const raw of String(sec.text || '').split('\n')) {
          const m = SPEAKER.exec(raw.trim());
          if (m && names.has(m[1])) speakers.add(m[1]);
        }
      }
      const list = [...speakers];
      for (const s of list) nodeActs.set(s, (nodeActs.get(s) || 0) + 1);
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const key = [list[i], list[j]].sort().join('|');
          edgeW.set(key, (edgeW.get(key) || 0) + 1);
        }
      }
    }
    const nodes = [...nodeActs.entries()]
      .map(([name, acts]) => ({ name, acts }))
      .sort((a, b) => b.acts - a.acts);
    const keep = new Set(nodes.map((n) => n.name));
    const edges = [...edgeW.entries()]
      .map(([key, w]) => {
        const [a, b] = key.split('|');
        return { a, b, w };
      })
      .filter((e) => keep.has(e.a) && keep.has(e.b));
    return { nodes, edges };
  }

  /**
   * 主线长线 + 支线挂载：算出每条支线挂在主线的哪一幕、为什么挂在那里。
   * 信号优先级：任务文本直接提到该幕 > 任务链接到已挂载的支线 > 角色在主线出场 > 同地区主线 > 按版本
   */
  branchMap() {
    if (this._branchMapCache) return this._branchMapCache;
    const task = this.channelMap.get('任务');
    if (!task) return { acts: [], branches: [], stats: {} };
    const SPEAKER = /^([^：:\s]{1,12})[：:]/;
    const str = (v) => String(v || '').trim();
    const norm = (s) => str(s).replace(/【[^】]*】/g, '').trim();
    const field = (overview, key) => {
      const m = new RegExp(`${key}[：:]\\s*([^\\n]*)`).exec(overview || '');
      return m ? norm(m[1]) : '';
    };
    const overviewOf = (e) =>
      ((e.sections || []).find((s) => /概述/.test(s.name || '')) || {}).text || '';
    const speakersOf = (e) => {
      const set = new Set();
      for (const s of e.sections || []) {
        if (!/对话/.test(s.name || '')) continue;
        for (const line of String(s.text || '').split('\n')) {
          const m = SPEAKER.exec(line.trim());
          if (m) set.add(m[1]);
        }
      }
      return set;
    };

    const byId = new Map(task.entries.map((e) => [String(e.id), e]));
    const mainFlat = [];
    for (const c of this.mainline().chapters || []) for (const a of c.acts) mainFlat.push({ ...a, chapterLabel: c.label });
    const acts = mainFlat.map((a, i) => {
      const e = byId.get(String(a.id));
      const ov = overviewOf(e);
      return {
        index: i,
        id: a.id,
        title: a.act ? `${a.act}「${a.title}」` : a.title,
        short: a.title,
        chapter: a.chapterLabel,
        version: a.version || '',
        region: (a.regions || []).join('·'),
        status: a.status || '',
        speakers: e ? speakersOf(e) : new Set(),
        overview: ov,
        tag: (() => {
          const ch = a.chapterLabel.startsWith('间章') ? '间' : a.chapterLabel === '序章' ? '序' : a.chapterLabel === '空月之歌' ? '空' : (a.chapterLabel.match(/^第(.+?)章$/) || [])[1] || '';
          const ac = a.act === '序幕' ? '序' : a.act === '序奏' ? '奏' : a.act === '幕间' ? '间' : (a.act.match(/^第(.+?)幕$/) || [])[1] || '';
          return ch + ac;
        })(),
      };
    });
    const phraseIndex = [];
    for (const a of acts) {
      for (const p of [a.short, a.title]) {
        if (p && p.length >= 3) phraseIndex.push({ phrase: p, index: a.index });
      }
    }
    phraseIndex.sort((x, y) => y.phrase.length - x.phrase.length);
    const speakerIndex = new Map();
    for (const a of acts) {
      for (const s of a.speakers) {
        if (!speakerIndex.has(s)) speakerIndex.set(s, []);
        speakerIndex.get(s).push(a.index);
      }
    }
    const versionIndexOf = (v) => versionKey(v);

    // 支线基础信息
    const roleSet = new Set(
      (this.channelMap.get('角色')?.entries || []).map((e) => norm(e.title)).filter(Boolean),
    );
    const IGNORE_SPEAKERS = new Set(['旅行者', '派蒙', '？？？', '空', '荧', '玩家']);
    const branchesRaw = task.entries
      .filter((e) => !(e.group || []).includes('魔神任务'))
      .map((e) => {
        const ov = overviewOf(e);
        const sp = speakersOf(e);
        const lead = [...sp].filter((s) => !IGNORE_SPEAKERS.has(s) && roleSet.has(s))[0] || '';
        return {
          id: String(e.id),
          title: e.title,
          type: (e.group || [])[0] || '其他任务',
          version: e.version || '',
          regions: e.regions || [],
          startNpc: norm(field(ov, '起始npc')),
          endNpc: norm(field(ov, '结束npc')),
          pre: field(ov, '前置任务'),
          post: field(ov, '后续任务'),
          lead,
          overview: ov,
        };
      });
    const byTitle = new Map(branchesRaw.map((b) => [str(b.title), b]));

    const pickAct = (indices, branchVersion) => {
      if (!indices || !indices.length) return -1;
      const vk = versionIndexOf(branchVersion);
      const before = indices.filter((i) => versionIndexOf(acts[i].version) <= vk);
      const pool = before.length ? before : indices;
      return pool.reduce((best, i) => (i > best ? i : best), pool[0]);
    };

    const anchored = new Map(); // branchId → {index, source, reason}
    // 第一轮：任务文本直接提到某幕
    for (const b of branchesRaw) {
      const hit = phraseIndex.find((p) => b.overview.includes(p.phrase));
      if (hit) anchored.set(b.id, { index: hit.index, source: 'text', reason: `任务里直接提到「${hit.phrase}」` });
    }
    // 第二轮：角色 / 地区 / 版本
    for (const b of branchesRaw) {
      if (anchored.has(b.id)) continue;
      const cands = [b.endNpc, b.startNpc, b.lead].filter(Boolean);
      let done = false;
      for (const c of cands) {
        const idx = speakerIndex.get(c);
        if (idx && idx.length) {
          const i = pickAct(idx, b.version);
          anchored.set(b.id, { index: i, source: 'character', reason: `「${c}」在主线第 ${i + 1} 幕出场` });
          done = true;
          break;
        }
      }
      if (done) continue;
      const regionActs = b.regions.length
        ? acts.map((a, i) => ({ i, a })).filter(({ a }) => b.regions.some((r) => (a.region || '').includes(r))).map(({ i }) => i)
        : [];
      if (regionActs.length) {
        const i = pickAct(regionActs, b.version);
        anchored.set(b.id, { index: i, source: 'region', reason: `同一地区（${b.regions.join('·')}）的主线` });
        continue;
      }
      const i = pickAct(acts.map((a) => a.index), b.version);
      anchored.set(b.id, { index: i, source: 'version', reason: `按版本挂到当时已推进到的主线` });
    }
    // 第三轮：任务链传播（前置任务指向另一条支线 → 继承它的挂点）
    for (let round = 0; round < 3; round += 1) {
      let changed = 0;
      for (const b of branchesRaw) {
        const cur = anchored.get(b.id);
        if (!cur || cur.source === 'text' || cur.source === 'character') continue;
        const parent = b.pre && byTitle.get(b.pre);
        const pa = parent && anchored.get(parent.id);
        if (pa && (pa.source === 'character' || pa.source === 'text' || pa.source === 'chain')) {
          anchored.set(b.id, { index: pa.index, source: 'chain', reason: `接在「${parent.title}」之后，而它挂在第 ${pa.index + 1} 幕` });
          changed += 1;
        }
      }
      if (!changed) break;
    }

    // 布局：横向一条主线，支线从挂载点向上/下伸出
    const step = 46;
    const left = 150;
    const lineY = 520;
    const W = left * 2 + (acts.length - 1) * step;
    const H = 1000;
    const xOfAct = (i) => left + i * step;
    const LANES = {
      传说任务: { dir: -1, base: 150, gap: 28, color: '#b39cf0' },
      限时任务: { dir: 1, base: 150, gap: 28, color: '#f0a071' },
      世界任务: { dir: 1, base: 250, gap: 24, color: '#6fc9be' },
      其他任务: { dir: 1, base: 330, gap: 22, color: '#9aa4b2' },
      未分类: { dir: 1, base: 330, gap: 22, color: '#7c8494' },
    };
    const groupCount = new Map();
    const branches = [];
    for (const b of branchesRaw) {
      const an = anchored.get(b.id);
      if (!an) continue;
      const lane = LANES[b.type] || LANES['其他任务'];
      const key = `${an.index}|${b.type}`;
      const k = groupCount.get(key) || 0;
      groupCount.set(key, k + 1);
      const ax = xOfAct(an.index);
      const col = k % 6;
      const row = Math.floor(k / 6);
      const bx = ax + (col - 2.5) * 15;
      const by = lineY + lane.dir * (lane.base + row * lane.gap);
      branches.push({
        id: b.id,
        title: b.title,
        type: b.type,
        version: b.version,
        region: (b.regions || []).join('·'),
        anchorIndex: an.index,
        anchorTitle: acts[an.index].title,
        reason: an.reason,
        source: an.source,
        x: Number(bx.toFixed(1)),
        y: Number(by.toFixed(1)),
        ax: Number(ax.toFixed(1)),
        dir: lane.dir,
        color: lane.color,
        r: b.type === '传说任务' ? 3.6 : b.type === '世界任务' ? 2.8 : 3.1,
      });
    }
    const stats = {};
    for (const b of anchored.values()) stats[b.source] = (stats[b.source] || 0) + 1;
    const laneGuides = Object.entries(LANES).map(([type, l]) => ({
      type,
      y: lineY + l.dir * l.base,
      dir: l.dir,
      color: l.color,
    }));
    return (this._branchMapCache = {
      width: W,
      height: H,
      lineY,
      left,
      step,
      laneGuides,
      acts: acts.map((a) => ({
        index: a.index,
        tag: a.tag,
        id: a.id,
        title: a.title,
        short: a.short,
        chapter: a.chapter,
        version: a.version,
        region: a.region,
        status: a.status,
        x: Number(xOfAct(a.index).toFixed(1)),
      })),
      branches,
      stats,
    });
  }

  /** 人物关系图 3D 数据：三维力导向布局（服务端算好，前端只管投影） */
  graph3d() {
    const { nodes, edges } = this.graph();
    if (!nodes.length) return { nodes: [], edges: [], maxWeight: 1 };
    const REGION_COLOR = {
      蒙德城: '#f0c878', 璃月港: '#e0a86b', 稻妻城: '#b39cf0', 须弥城: '#6fc9be',
      枫丹廷: '#7fb3f0', 纳塔: '#f0a071', 至冬: '#9fb6e8', 挪德卡莱: '#c8a2f0', 未知: '#9aa4b2',
    };
    const regionOf = new Map();
    for (const e of this.channelMap.get('角色')?.entries || []) {
      const name = String(e.title).replace(/【[^】]*】/g, '').trim();
      if (name) regionOf.set(name, (e.group || [])[0] || '未知');
    }
    const n = nodes.length;
    const idx = new Map(nodes.map((nd, i) => [nd.name, i]));
    let seed = 20261205;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const pos = nodes.map(() => ({ x: (rnd() - 0.5) * 380, y: (rnd() - 0.5) * 380, z: (rnd() - 0.5) * 380 }));
    const maxWeight = Math.max(1, ...edges.map((e) => e.w));
    const regionList = [...new Set(nodes.map((nd) => regionOf.get(nd.name) || '未知'))];
    const regionIdx = new Map(regionList.map((r, i) => [r, i]));
    const nodeRegion = nodes.map((nd) => regionIdx.get(regionOf.get(nd.name) || '未知'));
    const centroids = regionList.map(() => ({ x: 0, y: 0, z: 0, n: 0 }));
    for (let it = 0; it < 320; it += 1) {
      if (it % 10 === 0) {
        for (const c of centroids) { c.x = 0; c.y = 0; c.z = 0; c.n = 0; }
        for (let i = 0; i < n; i += 1) {
          const c = centroids[nodeRegion[i]];
          c.x += pos[i].x; c.y += pos[i].y; c.z += pos[i].z; c.n += 1;
        }
        for (const c of centroids) { if (c.n) { c.x /= c.n; c.y /= c.n; c.z /= c.n; } }
      }
      const disp = pos.map(() => ({ x: 0, y: 0, z: 0 }));
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const a = pos[i];
          const b = pos[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let dz = a.z - b.z;
          let d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 1) d2 = 1;
          const f = 9000 / d2;
          const d = Math.sqrt(d2);
          disp[i].x += (dx / d) * f;
          disp[i].y += (dy / d) * f;
          disp[i].z += (dz / d) * f;
          disp[j].x -= (dx / d) * f;
          disp[j].y -= (dy / d) * f;
          disp[j].z -= (dz / d) * f;
        }
      }
      for (const e of edges) {
        const i = idx.get(e.a);
        const j = idx.get(e.b);
        if (i == null || j == null) continue;
        const a = pos[i];
        const b = pos[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const target = 130 - (e.w / maxWeight) * 45;
        const f = (d - target) * 0.02 * (0.4 + e.w / maxWeight);
        disp[i].x += (dx / d) * f;
        disp[i].y += (dy / d) * f;
        disp[i].z += (dz / d) * f;
        disp[j].x -= (dx / d) * f;
        disp[j].y -= (dy / d) * f;
        disp[j].z -= (dz / d) * f;
      }
      for (let i = 0; i < n; i += 1) {
        const c = centroids[nodeRegion[i]];
        disp[i].x += (c.x - pos[i].x) * 0.012;
        disp[i].y += (c.y - pos[i].y) * 0.012;
        disp[i].z += (c.z - pos[i].z) * 0.012;
        disp[i].x += -pos[i].x * 0.003;
        disp[i].y += -pos[i].y * 0.003;
        disp[i].z += -pos[i].z * 0.003;
        const len = Math.sqrt(disp[i].x ** 2 + disp[i].y ** 2 + disp[i].z ** 2) || 1;
        const cap = Math.min(len, 7);
        pos[i].x += (disp[i].x / len) * cap;
        pos[i].y += (disp[i].y / len) * cap;
        pos[i].z += (disp[i].z / len) * cap;
      }
    }
    const maxR = Math.max(...pos.map((p) => Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z))) || 1;
    const scale = 450 / maxR;
    const degree = new Map();
    for (const e of edges) {
      degree.set(e.a, (degree.get(e.a) || 0) + 1);
      degree.set(e.b, (degree.get(e.b) || 0) + 1);
    }
    const out = nodes.map((nd, i) => {
      const region = regionOf.get(nd.name) || '未知';
      return {
        id: nd.name,
        name: nd.name,
        acts: nd.acts,
        degree: degree.get(nd.name) || 0,
        region,
        color: REGION_COLOR[region] || REGION_COLOR['未知'],
        x: Number((pos[i].x * scale).toFixed(1)),
        y: Number((pos[i].y * scale).toFixed(1)),
        z: Number((pos[i].z * scale).toFixed(1)),
        r: Number((3.2 + Math.sqrt(nd.acts) * 1.7).toFixed(2)),
      };
    });
    const edgeOut = edges
      .map((e) => ({ a: e.a, b: e.b, w: e.w }))
      .filter((e) => idx.has(e.a) && idx.has(e.b));
    const centroidsOut = regionList.map((region, i) => {
      const members = nodes.filter((_, j) => nodeRegion[j] === i);
      const c = centroids[i];
      return {
        region,
        count: members.length,
        color: REGION_COLOR[region] || REGION_COLOR['未知'],
        x: Number((c.x * scale).toFixed(1)),
        y: Number((c.y * scale).toFixed(1)),
        z: Number((c.z * scale).toFixed(1)),
      };
    });
    return { nodes: out, edges: edgeOut, maxWeight, regions: [...new Set(out.map((x) => x.region))], centroids: centroidsOut };
  }

  /** 剧情星图：把主线铺成一道弧形星轨，章节是光带，支线是星尘（坐标在服务端算好） */
  /** 时间线总览 SVG（按「幕」排轴，每幕一格，章节色带才够宽放得下名字） */
  timelineSvgV2() {
    const PALETTE = ['#f0c878', '#7fb3f0', '#b39cf0', '#6fc9be', '#f0a071', '#e08fc0', '#a8d07a', '#e88f8f', '#9fb6e8', '#c8a2f0', '#d3b06b', '#7fa8f0', '#b0a0e8', '#68c0b4', '#e8946e'];
    const main = this.mainline();
    const chapters = main.chapters || [];
    const acts = [];
    chapters.forEach((c, ci) => c.acts.forEach((a) => acts.push({ ...a, chapter: c.label, colorIdx: ci })));
    if (!acts.length) return { svg: '', versions: 0 };
    const left = 30;
    const step = 22;
    const W = left * 2 + (acts.length - 1) * step;
    const H = 250;
    const lineY = 118;
    const xOf = (i) => left + i * step;
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const short = (label) => {
      if (label === '序章') return '序';
      if (label === '空月之歌') return '空月';
      const ji = /^间章 · 第(.+?)幕$/.exec(label);
      if (ji) return '间' + ji[1];
      const z = /^第(.+?)章$/.exec(label);
      return z ? z[1] : label;
    };
    const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="tl-svg">`];

    // 章节色带 + 标签（两遍：先板后字）
    const rects = [];
    const labels = [];
    let i = 0;
    while (i < acts.length) {
      const ch = acts[i].chapter;
      let j = i;
      while (j + 1 < acts.length && acts[j + 1].chapter === ch) j += 1;
      const color = PALETTE[acts[i].colorIdx % PALETTE.length];
      const x0 = xOf(i) - step * 0.38;
      const x1 = xOf(j) + step * 0.38;
      const w = x1 - x0;
      const narrow = w < 74;
      rects.push(`<rect x="${x0.toFixed(1)}" y="${lineY - 56}" width="${w.toFixed(1)}" height="36" rx="4" fill="${color}" opacity="0.14"/>`);
      labels.push(
        `<text x="${(narrow ? x0 + 4 : x0 + 10).toFixed(1)}" y="${narrow ? lineY - 58 : lineY - 33}" class="tl-chapter${narrow ? ' narrow' : ''}" fill="${color}">${esc(narrow ? short(ch) : ch)}${
          narrow ? '' : `<tspan class="tl-count"> ${j - i + 1}</tspan>`
        }</text>`,
      );
      i = j + 1;
    }
    parts.push(...rects, ...labels);

    // 版本刻度：每个版本首次出现的那一幕
    const seenV = new Set();
    acts.forEach((a, idx) => {
      if (!a.version || seenV.has(a.version)) return;
      seenV.add(a.version);
      const x = xOf(idx);
      const major = /^\d+\.0$/.test(a.version) || a.version === '7.0' || a.version === '月之一';
      parts.push(`<line x1="${x}" y1="${lineY + 10}" x2="${x}" y2="${lineY + 17}" class="tl-tick${major ? ' major' : ''}"/>`);
      if (major || seenV.size < 26) {
        parts.push(`<text x="${x}" y="${lineY + 33}" class="tl-vlabel">${esc(a.version)}</text>`);
      }
    });

    // 轴线
    parts.push(`<line x1="${left - 12}" y1="${lineY + 6}" x2="${W - left + 12}" y2="${lineY + 6}" class="tl-axis faint"/>`);

    // 主线节点（每幕一格）
    acts.forEach((a, idx) => {
      const x = xOf(idx);
      parts.push(
        `<a href="#/${this.slug}/entry/${encodeURIComponent('任务')}/${a.id}" target="_self"><circle cx="${x}" cy="${lineY}" r="4.6" class="tl-main-dot${
          a.status === '已入库' ? ' done' : ''
        }"><title>${esc(`${a.chapter} ${a.act ? a.act + '「' + a.title + '」' : a.title}｜${a.version}`)}</title></circle></a>`,
      );
    });

    // 分支轨道：按版本第一次出现的位置
    const versionX = new Map();
    acts.forEach((a, idx) => {
      if (a.version && !versionX.has(a.version)) versionX.set(a.version, xOf(idx));
    });
    const tracks = [
      { type: '传说任务', y: lineY + 62, color: '#9a8fe0' },
      { type: '世界任务', y: lineY + 86, color: '#5fa8a0' },
      { type: '限时任务', y: lineY + 110, color: '#c98b6b' },
    ];
    for (const track of tracks) {
      const counts = new Map();
      for (const it of this.branches().items) {
        if (!(it.group || []).includes(track.type)) continue;
        counts.set(it.version, (counts.get(it.version) || 0) + 1);
      }
      parts.push(`<line x1="${left - 12}" y1="${track.y}" x2="${W - left + 12}" y2="${track.y}" class="tl-axis faint"/>`);
      parts.push(`<text x="2" y="${track.y + 3.5}" class="tl-track-label">${esc(track.type.replace('任务', ''))}</text>`);
      for (const [ver, n] of counts) {
        const x = versionX.get(ver);
        if (x === undefined) continue;
        const h = Math.min(18, 3 + Math.sqrt(n) * 2.6);
        parts.push(
          `<rect x="${(x - 6).toFixed(1)}" y="${(track.y - h).toFixed(1)}" width="12" height="${h.toFixed(1)}" rx="2" fill="${track.color}" opacity="0.75"><title>${esc(`${ver} · ${track.type} ${n} 条`)}</title></rect>`,
        );
      }
    }
    parts.push('</svg>');
    return { svg: parts.join(''), versions: seenV.size };
  }

  constellation() {
    const PALETTE = ['#f0c878', '#7fb3f0', '#b39cf0', '#6fc9be', '#f0a071', '#e08fc0', '#a8d07a', '#e88f8f', '#9fb6e8', '#c8a2f0'];
    const main = this.mainline();
    const flat = [];
    (main.chapters || []).forEach((c, ci) => {
      c.acts.forEach((a) => flat.push({ ...a, chapterLabel: c.label, color: PALETTE[ci % PALETTE.length] }));
    });
    const N = flat.length;
    if (!N) return { total: 0 };
    const W = 1280;
    const H = 760;
    const cx = W / 2;
    const cy = 690;
    const R = 530;
    const tOfIndex = (i) => (N <= 1 ? 0.5 : i / (N - 1));
    const posAt = (t, r) => {
      const ang = Math.PI + t * Math.PI;
      return { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), ang };
    };
    // 台词密度 → 节点大小
    const task = this.channelMap.get('任务');
    const weightOf = new Map();
    if (task) {
      for (const e of task.entries) {
        const chars = (e.sections || [])
          .filter((s) => /对话/.test(s.name || ''))
          .reduce((n, s) => n + String(s.text || '').length, 0);
        weightOf.set(e.id, chars);
      }
    }
    const acts = flat.map((a, i) => {
      const t = tOfIndex(i);
      const p = posAt(t, R);
      const w = weightOf.get(a.id) || 0;
      const r = 5.2 + Math.min(6.4, Math.sqrt(w) / 28);
      return {
        id: a.id,
        title: a.act ? `${a.act}「${a.title}」` : a.title,
        chapter: a.chapterLabel,
        version: a.version || '',
        region: (a.regions || []).join('·'),
        status: a.status || '',
        color: a.color,
        x: Number(p.x.toFixed(1)),
        y: Number(p.y.toFixed(1)),
        r: Number(r.toFixed(2)),
        t,
      };
    });
    // 章节光带（留出缝隙，避免糊成一条彩虹）
    const chapters = [];
    let cursor = 0;
    for (const c of main.chapters || []) {
      const count = c.acts.length;
      const gap = 0.0035;
      const t0 = Math.min(1, Math.max(0, (N <= 1 ? 0 : (cursor - 0.5) / (N - 1)) + gap));
      const t1 = Math.min(1, Math.max(0, (N <= 1 ? 1 : (cursor + count - 0.5) / (N - 1)) - gap));
      const p0 = posAt(t0, R);
      const p1 = posAt(t1, R);
      // 标签分两层错开，避免密集章节（间章多为单幕）互相压住
      const labelR = R + 52 + (chapters.length % 2) * 38;
      const mid = posAt((t0 + t1) / 2, labelR);
      let rot = (mid.ang * 180) / Math.PI + 90;
      while (rot > 90) rot -= 360;
      while (rot < -90) rot += 360;
      chapters.push({
        label: c.label.replace('间章 · ', '间章 '),
        color: PALETTE[chapters.length % PALETTE.length],
        d: `M${p0.x.toFixed(1)},${p0.y.toFixed(1)} A${R},${R} 0 0 1 ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`,
        labelX: Number(mid.x.toFixed(1)),
        labelY: Number(mid.y.toFixed(1)),
        glowX: Number(posAt((t0 + t1) / 2, R - 26).x.toFixed(1)),
        glowY: Number(posAt((t0 + t1) / 2, R - 26).y.toFixed(1)),
        glowR: Number((90 + Math.min(150, count * 22)).toFixed(1)),
        rotate: Number(rot.toFixed(1)),
        count,
      });
      cursor += count;
    }
    // 版本刻度
    const seen = new Set();
    const versionT = new Map();
    for (const a of acts) {
      if (!a.version || seen.has(a.version)) continue;
      seen.add(a.version);
      versionT.set(a.version, a.t);
    }
    const versions = [...versionT.entries()].map(([version, t]) => {
      const p = posAt(t, R - 34);
      let rot = (p.ang * 180) / Math.PI + 90;
      while (rot > 90) rot -= 360;
      while (rot < -90) rot += 360;
      return { version, x: Number(p.x.toFixed(1)), y: Number(p.y.toFixed(1)), rotate: Number(rot.toFixed(1)) };
    });
    // 支线星尘：按类型分成同心轨道，落在各自版本的角度上
    const BRANCH_COLORS = { 传说任务: '#b39cf0', 世界任务: '#6fc9be', 限时任务: '#f0a071', 其他任务: '#9aa4b2', 未分类: '#7c8494' };
    const BAND = {
      传说任务: { r0: R - 34, spread: 10 },
      世界任务: { r0: R - 112, spread: 12 },
      限时任务: { r0: R - 190, spread: 12 },
      其他任务: { r0: R - 250, spread: 8 },
      未分类: { r0: R - 250, spread: 8 },
    };
    const tlVersions = this.timeline().versions.map((v) => v.version);
    const nearestT = (version) => {
      if (versionT.has(version)) return versionT.get(version);
      const idx = tlVersions.indexOf(version);
      if (idx < 0) return 0.5;
      for (let d = 1; d < tlVersions.length; d += 1) {
        const lo = tlVersions[idx - d];
        const hi = tlVersions[idx + d];
        if (lo && versionT.has(lo)) return versionT.get(lo) + 0.004;
        if (hi && versionT.has(hi)) return versionT.get(hi) - 0.004;
      }
      return 0.5;
    };
    const branches = [];
    let seed = 1;
    const rnd = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    for (const it of this.branches().items) {
      const type = it.group[0] || '其他任务';
      const base = nearestT(it.version);
      const jitter = (rnd() - 0.5) * 0.014;
      const t = Math.max(0, Math.min(1, base + jitter));
      const band = BAND[type] || BAND['其他任务'];
      const r = band.r0 - rnd() * band.spread;
      const p = posAt(t, r);
      branches.push({
        x: Number(p.x.toFixed(1)),
        y: Number(p.y.toFixed(1)),
        type,
        color: BRANCH_COLORS[type] || BRANCH_COLORS['其他任务'],
        title: it.title,
        id: it.id,
        r: 0.9 + rnd() * 1.3,
      });
    }
    return { width: W, height: H, center: { x: cx, y: cy }, radius: R, total: N, acts, chapters, versions, branches };
  }

  /** 关系图 SVG（服务端算好布局，前端直接注入，便于测试） */
  graphSvg() {
    const { nodes, edges } = this.graph();
    if (!nodes.length) return { svg: '', nodes: 0, edges: 0 };
    const W = 980;
    const H = 640;
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.min(W, H) * 0.36;
    const pos = new Map();
    nodes.forEach((n, i) => {
      const a = (i / nodes.length) * Math.PI * 2;
      pos.set(n.name, { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R });
    });
    const idx = new Map(nodes.map((n) => [n.name, n]));
    const maxW = Math.max(1, ...edges.map((e) => e.w));
    // 简易力导向：斥力 + 弹簧
    for (let iter = 0; iter < 220; iter += 1) {
      const disp = new Map(nodes.map((n) => [n.name, { x: 0, y: 0 }]));
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = pos.get(nodes[i].name);
          const b = pos.get(nodes[j].name);
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            d2 = 1;
          }
          const f = 2600 / d2;
          const d = Math.sqrt(d2);
          const da = disp.get(nodes[i].name);
          const db = disp.get(nodes[j].name);
          da.x += (dx / d) * f;
          da.y += (dy / d) * f;
          db.x -= (dx / d) * f;
          db.y -= (dy / d) * f;
        }
      }
      for (const e of edges) {
        const a = pos.get(e.a);
        const b = pos.get(e.b);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const target = 130 - Math.min(60, (e.w / maxW) * 60);
        const f = (d - target) * 0.02 * (0.5 + e.w / maxW);
        const da = disp.get(e.a);
        const db = disp.get(e.b);
        da.x += (dx / d) * f;
        da.y += (dy / d) * f;
        db.x -= (dx / d) * f;
        db.y -= (dy / d) * f;
      }
      for (const n of nodes) {
        const p = pos.get(n.name);
        const d = disp.get(n.name);
        d.x += (cx - p.x) * 0.008;
        d.y += (cy - p.y) * 0.008;
        const len = Math.sqrt(d.x * d.x + d.y * d.y) || 1;
        const cap = Math.min(len, 16);
        p.x += (d.x / len) * cap;
        p.y += (d.y / len) * cap;
        p.x = Math.max(30, Math.min(W - 30, p.x));
        p.y = Math.max(26, Math.min(H - 26, p.y));
      }
    }
    const radius = (n) => Math.min(16, 4 + Math.sqrt(n.acts) * 2.2);
    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="graph-svg">`);
    parts.push(`<g class="graph-edges">`);
    for (const e of edges) {
      const a = pos.get(e.a);
      const b = pos.get(e.b);
      const op = 0.15 + (e.w / maxW) * 0.6;
      const sw = 0.6 + (e.w / maxW) * 2.2;
      parts.push(
        `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke-width="${sw.toFixed(2)}" opacity="${op.toFixed(2)}"/>`,
      );
    }
    parts.push(`</g><g class="graph-nodes">`);
    const top = new Set(nodes.slice(0, 34).map((n) => n.name));
    for (const n of nodes) {
      const p = pos.get(n.name);
      const r = radius(n);
      const label = top.has(n.name)
        ? `<text x="${(p.x + r + 4).toFixed(1)}" y="${(p.y + 4).toFixed(1)}" class="graph-label">${escapeXml(n.name)}</text>`
        : '';
      parts.push(
        `<a href="#/${this.slug}/search/${encodeURIComponent(n.name)}" target="_self"><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}" class="graph-node"><title>${escapeXml(n.name)}｜出场 ${n.acts} 幕</title></circle>${label}</a>`,
      );
    }
    parts.push(`</g></svg>`);
    return { svg: parts.join(''), nodes: nodes.length, edges: edges.length };
  }

  /** 时间线总览 SVG：X 轴是版本，主线上方圆点、分支下方条带 */
  timelineSvg() {
    const tl = this.timeline();
    const versions = tl.versions;
    if (!versions.length) return { svg: '', versions: 0 };
    const left = 34;
    const step = 34;
    const W = left * 2 + (versions.length - 1) * step;
    const H = 250;
    const main = this.mainline();
    const xOf = new Map(versions.map((v, i) => [v.version, left + i * step]));
    const yMain = 96;
    const chapters = main.chapters || [];
    const palette = ['#d3b06b', '#7ba7d9', '#9a8fe0', '#5fa8a0', '#c98b6b', '#b47fa8', '#8fb06b', '#d38b8b'];
    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="tl-svg">`);
    // 章段背景（先画面板，再画文字，避免互相遮挡）
    const bandRects = [];
    const bandLabels = [];
    chapters.forEach((c, ci) => {
      const xs = c.acts.map((a) => xOf.get(a.version)).filter((x) => x !== undefined);
      if (!xs.length) return;
      const x0 = Math.min(...xs) - 12;
      const x1 = Math.max(...xs) + 12;
      const color = palette[ci % palette.length];
      const bandW = Math.max(16, x1 - x0);
      const narrow = bandW < 84;
      const shortLabel = (label) => {
        if (label === '序章') return '序';
        if (label === '空月之歌') return '空月';
        const ji = /^间章 · 第(.+?)幕$/.exec(label);
        if (ji) return '间' + ji[1];
        const z = /^第(.+?)章$/.exec(label);
        return z ? z[1] : label;
      };
      bandRects.push(
        `<rect x="${x0}" y="${yMain - 52}" width="${bandW}" height="${34}" rx="5" fill="${color}" opacity="0.14"/>`,
      );
      bandLabels.push(
        `<text x="${x0 + (narrow ? 4 : 6)}" y="${yMain - (narrow ? 54 : 38)}" class="tl-chapter${narrow ? ' narrow' : ''}" fill="${color}">${escapeXml(narrow ? shortLabel(c.label) : c.label)}${
          narrow ? '' : `<tspan class="tl-count"> ${c.acts.length}</tspan>`
        }</text>`,
      );
    });
    parts.push(...bandRects, ...bandLabels);
    // 版本轴
    parts.push(`<line x1="${left - 16}" y1="${yMain + 26}" x2="${W - left + 16}" y2="${yMain + 26}" class="tl-axis"/>`);
    versions.forEach((v, i) => {
      const x = left + i * step;
      const major = /^\d+\.0$/.test(v.version) || /月之一$/.test(v.version) || v.version === '7.0';
      parts.push(
        `<line x1="${x}" y1="${yMain + 22}" x2="${x}" y2="${yMain + 30}" class="tl-tick${major ? ' major' : ''}"/>`,
      );
      if (major || versions.length < 30) {
        parts.push(`<text x="${x}" y="${yMain + 44}" class="tl-vlabel">${escapeXml(v.version)}</text>`);
      }
    });
    // 主线节点（同一版本多幕时上下散开）
    const perVersion = new Map();
    for (const c of chapters) {
      for (const a of c.acts) {
        const k = a.version;
        const n = perVersion.get(k) || 0;
        perVersion.set(k, n + 1);
        const x = (xOf.get(k) || left) + (n % 3 - 1) * 7;
        const y = yMain + (n % 2 === 0 ? 0 : -11) + (n > 2 ? 9 : 0);
        parts.push(
          `<a href="#/${this.slug}/entry/${encodeURIComponent('任务')}/${a.id}" target="_self"><circle cx="${x}" cy="${y}" r="5" class="tl-main-dot ${a.status === '已入库' ? 'done' : ''}"><title>${escapeXml(`${c.label} ${a.act ? a.act + '「' + a.title + '」' : a.title}｜${a.version}`)}</title></circle></a>`,
        );
      }
    }
    // 分支条带：传说 / 世界 / 活动
    const branchTracks = [
      { type: '传说任务', y: 150, color: '#9a8fe0' },
      { type: '世界任务', y: 172, color: '#5fa8a0' },
      { type: '限时任务', y: 194, color: '#c98b6b' },
    ];
    for (const track of branchTracks) {
      const counts = new Map();
      for (const it of this.branches().items) {
        if (!(it.group || []).includes(track.type)) continue;
        counts.set(it.version, (counts.get(it.version) || 0) + 1);
      }
      parts.push(`<line x1="${left - 16}" y1="${track.y}" x2="${W - left + 16}" y2="${track.y}" class="tl-axis faint"/>`);
      for (const [ver, n] of counts) {
        const x = xOf.get(ver);
        if (x === undefined) continue;
        const h = Math.min(18, 3 + Math.sqrt(n) * 2.6);
        parts.push(
          `<rect x="${x - 6}" y="${track.y - h}" width="12" height="${h.toFixed(1)}" rx="2" fill="${track.color}" opacity="0.75"><title>${escapeXml(`${ver} · ${track.type} ${n} 条`)}</title></rect>`,
        );
      }
      parts.push(`<text x="2" y="${track.y + 4}" class="tl-track-label">${escapeXml(track.type.replace('任务', ''))}</text>`);
    }
    parts.push(`</svg>`);
    return { svg: parts.join(''), versions: versions.length };
  }

  /** 某个版本下的条目（可按类型/地区过滤），主线排在前面 */
  timelineVersion(version, { types = [], region = '' } = {}) {
    const ch = this.channelMap.get('任务') || this.data.channels[0];
    if (!ch) return [];
    let rows = ch.entries.filter((e) => (e.version || '未知版本') === version);
    if (types.length) {
      rows = rows.filter((e) => {
        const g = e.group && e.group.length ? e.group : ['未分类'];
        return g.some((x) => types.includes(x));
      });
    }
    if (region) rows = rows.filter((e) => (e.regions || []).includes(region));
    return rows
      .slice()
      .sort((a, b) => {
        const ao = TYPE_ORDER[a.group && a.group[0]] ?? 9;
        const bo = TYPE_ORDER[b.group && b.group[0]] ?? 9;
        if (ao !== bo) return ao - bo;
        if (a.chapter || b.chapter) {
          if (a.chapter !== b.chapter) return String(a.chapter).localeCompare(String(b.chapter), 'zh');
        }
        return String(a.title).localeCompare(String(b.title), 'zh');
      })
      .map((e) => ({
        id: e.id,
        title: e.title,
        group: e.group,
        regions: e.regions || [],
        chapter: e.chapter || '',
        act: e.act || '',
        actName: e.actName || '',
      }));
  }

  notes() {
    return this.data.notes;
  }

  resolveNote(name) {
    const key = String(name).split('/').pop().replace(/\.md$/, '');
    return this.noteMap.get(key) || null;
  }

  note(path) {
    const norm = String(path).split('\\').join('/');
    if (norm.includes('..') || norm.startsWith('/')) return null;
    const abs = join(this.gameRoot, ...norm.split('/'));
    if (!abs.startsWith(this.gameRoot) || !existsSync(abs)) return null;
    const raw = readFileSync(abs, 'utf8');
    const h1 = /^#\s+(.+)$/m.exec(raw);
    const html = renderMarkdown(raw, { game: this.slug, resolveNote: (n) => this.resolveNote(n) });
    return { path: norm, title: h1 ? h1[1].trim() : norm, html, raw };
  }
}

export async function loadGames(gamesFile = join(SITE_DIR, 'games.json')) {
  const spec = JSON.parse(readFileSync(gamesFile, 'utf8'));
  const games = spec.games.map((g) => new Game(g));
  for (const g of games) await g.load();
  return games;
}
