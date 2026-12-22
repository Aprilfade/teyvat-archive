#!/usr/bin/env node
/**
 * 从本地观测枢数据生成角色索引
 *
 * 输入：
 *   数据/观测枢/角色/全量.jsonl      （频道 25，角色词条）
 *   数据/观测枢/角色逸闻/全量.jsonl  （频道 261，可选）
 *   数据/观测枢/任务/全量.jsonl      （频道 43，用来统计说话人）
 *
 * 输出：
 *   原神/角色/索引.md        角色总表（地区/元素/武器/星级/词条ID）
 *   原神/角色/出场索引.md    每个角色在哪些任务里开口（按台词数）
 *
 * 用法：node 原神/tools/role-index.mjs
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIB = join(HERE, '..');
const DATA = join(LIB, '数据', '观测枢');
const OUT = join(LIB, '角色');

const readJsonl = (p) =>
  !existsSync(p)
    ? []
    : readFileSync(p, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);

const roles = readJsonl(join(DATA, '角色', '全量.jsonl'));
const stories = readJsonl(join(DATA, '角色逸闻', '全量.jsonl'));
const quests = readJsonl(join(DATA, '任务', '全量.jsonl'));

if (!roles.length) {
  console.error('缺少 数据/观测枢/角色/全量.jsonl —— 先跑: node 原神/tools/obc-sync.mjs --channel 25 --out 原神/数据/观测枢/角色 --group-tag 地区');
  process.exit(1);
}

const tagOf = (r, prefix) => {
  const t = (r.tags || []).find((x) => x.startsWith(prefix + '/'));
  return t ? t.slice(prefix.length + 1) : '-';
};
const cleanName = (title) => String(title).replace(/【[^】]*】/g, '').trim();

/** 角色名 → 词条 */
const byName = new Map();
for (const r of roles) {
  const name = cleanName(r.title);
  if (!name) continue;
  byName.set(name, {
    name,
    title: r.title,
    content_id: r.content_id,
    url: r.url,
    region: tagOf(r, '地区'),
    element: tagOf(r, '元素'),
    weapon: tagOf(r, '武器'),
    rarity: tagOf(r, '星级'),
  });
}
const storyById = new Map(stories.map((s) => [cleanName(s.title), s]));

// ---------- 1. 角色总表 ----------
const sorted = [...byName.values()].sort((a, b) => {
  const reg = (x) => (x === '-' ? '\uFFFF' : x);
  return (
    reg(a.region).localeCompare(reg(b.region), 'zh') ||
    b.rarity.localeCompare(a.rarity, 'zh') ||
    a.name.localeCompare(b.name, 'zh')
  );
});

const indexMd = [
  '---',
  'type: 索引',
  'tags:',
  '  - 原神/角色',
  'status: 已核实',
  'confidence: 高',
  'sources:',
  '  - "[[来源/观测枢-官方wiki]]"',
  'updated: 2026-12-05',
  '---',
  '',
  '# 角色总表',
  '',
  `> 官方来源：观测枢频道 25（角色），共 ${roles.length} 条，按地区分组。词条 ID 用于 \`node 原神/tools/obc.mjs get <id>\` 回查原文。`,
  '> 这是**索引**，不是角色分析。要写某个角色的判断，去 `分析/` 建笔记再回链这里。',
  '',
  '| 名称 | 地区 | 元素 | 武器 | 星级 | 逸闻 | 词条ID |',
  '|---|---|---|---|---|---|---|',
  ...sorted.map((c) => {
    const s = storyById.get(c.name);
    return `| ${c.name} | ${c.region} | ${c.element} | ${c.weapon} | ${c.rarity} | ${s ? `[有](${s.url})` : '-'} | ${c.content_id} |`;
  }),
  '',
  '## 待补',
  '',
  '- 别名（达达利亚=公子、散兵=流浪者…）还没建映射，按官方词条名查。',
  '- 角色语音、命座、立绘等字段没有展开，需要时单条 `get`。',
  '',
].join('\n');
writeFileSync(join(OUT, '索引.md'), indexMd, 'utf8');

// ---------- 2. 出场索引：从任务「剧情对话」抽说话人 ----------
const SPEAKER = /^([^：:\s]{1,12})[：:]/;
const charByName = byName;
const mentions = new Map(); // name -> Map(content_id -> {count,title})
let totalLines = 0;
let scannedQuests = 0;

for (const q of quests) {
  const dlg = (q.sections || []).filter((s) => (s.name || '').includes('对话'));
  if (!dlg.length) continue;
  scannedQuests += 1;
  const seen = new Set();
  for (const sec of dlg) {
    for (const line of String(sec.text).split('\n')) {
      totalLines += 1;
      const m = SPEAKER.exec(line.trim());
      if (!m) continue;
      const speaker = m[1];
      if (!charByName.has(speaker)) continue;
      if (!mentions.has(speaker)) mentions.set(speaker, new Map());
      const per = mentions.get(speaker);
      const cur = per.get(q.content_id) || { count: 0, title: q.title, url: q.url, group: q.group };
      cur.count += 1;
      per.set(q.content_id, cur);
      seen.add(speaker);
    }
  }
}

const rows = [...mentions.entries()]
  .map(([name, per]) => {
    const list = [...per.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.count - a.count);
    return { name, questCount: list.length, lineCount: list.reduce((n, x) => n + x.count, 0), list };
  })
  .sort((a, b) => b.lineCount - a.lineCount);

const md = [
  '---',
  'type: 索引',
  'tags:',
  '  - 原神/角色',
  'status: 草稿',
  'confidence: 中',
  'sources:',
  '  - "[[来源/观测枢-官方wiki]]"',
  'updated: 2026-12-05',
  '---',
  '',
  '# 角色出场索引',
  '',
  '> **怎么算的**：扫任务词条的「剧情对话」，把每行开头的 `名字：` 当说话人，只统计在观测枢**角色频道有词条**的角色。',
  `> 覆盖：${scannedQuests} 条含对话的任务，${totalLines.toLocaleString()} 行对话，匹配到 ${rows.length} 个角色。`,
  '',
  '> ⚠️ 这是**出现频次**，不是剧情重要性。旅行者/派蒙几乎每幕都有，所以永远排前面。',
  '> ⚠️ NPC（没有角色词条的）不计入；别名（公子/达达利亚）没有合并。',
  '',
  '## 总览（按台词行数）',
  '',
  '| 角色 | 台词行 | 出场任务数 | 主要出场 |',
  '|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.name} | ${r.lineCount} | ${r.questCount} | ${r.list
        .slice(0, 2)
        .map((x) => `${String(x.title).slice(0, 14)}（${x.id}）`)
        .join(' / ')} |`,
  ),
  '',
  '## 前 20 名明细',
  '',
  ...rows.slice(0, 20).flatMap((r) => [
    `### ${r.name}（${r.lineCount} 行 / ${r.questCount} 个任务）`,
    '',
    ...r.list
      .slice(0, 10)
      .map((x) => `- ${x.title}（${x.id}，${x.count} 行）`),
    '',
  ]),
  '',
  '## 没匹配上的说话人（可能是 NPC 或别名）',
  '',
].join('\n');
writeFileSync(join(OUT, '出场索引.md'), md, 'utf8');

console.log(
  JSON.stringify({
    roles: roles.length,
    stories: stories.length,
    quests: scannedQuests,
    dialogueLines: totalLines,
    matched: rows.length,
    top: rows.slice(0, 5).map((r) => `${r.name}:${r.lineCount}`),
  }),
);
