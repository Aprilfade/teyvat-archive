#!/usr/bin/env node
/**
 * 把分卷梳理稿拼成一篇《主线全览》
 *
 *   node 原神/tools/build-storyline.mjs
 *
 * 输入：原神/剧情线/.主线构建/v1-*.md … v8-*.md（各卷由子任务产出）
 * 输出：原神/剧情线/主线全览（序章→第七章）.md
 * 顺带做一次「数值词」体检，防止把养成内容混进来。
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIB = join(HERE, '..');
const SRC = join(LIB, '剧情线', '.主线构建');
const OUT = join(LIB, '剧情线', '主线全览（序章→第七章）.md');

const NUM_WORDS = [
  '属性', '命座', '命之座', '星级', '武器', '圣遗物', '天赋', '攻击力', '暴击', '暴伤', '爆伤',
  '抽卡', '配队', '突破材料', '元素充能', '基础生命', '基础攻击', '精炼', '套装效果', '面板',
];

const files = existsSync(SRC)
  ? readdirSync(SRC)
      .filter((f) => /^v\d+-.+\.md$/.test(f))
      .sort((a, b) => Number(a.match(/^v(\d+)/)[1]) - Number(b.match(/^v(\d+)/)[1]))
  : [];

if (!files.length) {
  console.error(`没有分卷稿：${SRC}`);
  process.exit(1);
}

const volumes = files.map((f) => {
  const raw = readFileSync(join(SRC, f), 'utf8').replace(/^\uFEFF/, '').trim();
  const lines = raw.split(/\r?\n/);
  const headIdx = lines.findIndex((l) => /^#\s+/.test(l));
  const title = headIdx >= 0 ? lines[headIdx].replace(/^#\s+/, '').trim() : f.replace(/\.md$/, '');
  let body = lines.slice(headIdx + 1).join('\n').trim();
  // 统一「无对白」兜底措辞：原话是「官方词条没收录对白」，不是「本幕只有战斗」
  body = body
    .replace(/（本幕以战斗\/教学为主，无对白）/g, '（该幕官方词条未收录「剧情对话」，以下仅按任务过程记述）')
    .replace(/（本幕词条未收录「剧情对话」，无逐字台词，以下仅按任务流程记述。）/g, '（该幕官方词条未收录「剧情对话」，以下仅按任务过程记述。）')
    .replace(/（本幕为战斗\/教学，无对话）/g, '（该幕官方词条未收录「剧情对话」，以下仅按任务过程记述）');
  const acts = body
    .split(/\r?\n/)
    .filter((l) => /^###\s+/.test(l))
    .map((l) => l.replace(/^###\s+/, '').trim());
  return { file: f, title, body, acts };
});

// ---- 对白覆盖统计：看每幕对应词条里到底有没有「剧情对话」----
const DATA_FILE = join(LIB, '数据', '观测枢', '任务', '全量.jsonl');
let dialogueActs = 0;
let noDialogueActs = 0;
if (existsSync(DATA_FILE)) {
  const byId = new Map();
  for (const line of readFileSync(DATA_FILE, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      byId.set(String(r.content_id), r);
    } catch {}
  }
  for (const v of volumes) {
    for (const m of v.body.matchAll(/<!--\s*id:(\d+)\s*-->/g)) {
      const rec = byId.get(m[1]);
      const secs = rec?.sections || [];
      const text = secs.map((s) => s.text || '').join('\n');
      // 新词条按「剧情对话」分节；老词条（v1）把对白内嵌在正文里，靠小标题识别
      const hasDialogue =
        secs.some((s) => /对话/.test(s.name || '') && String(s.text || '').trim().length > 0) ||
        (/(^|\n)剧情对话(\r?\n|$)/.test(text) && text.includes('：'));
      if (hasDialogue) dialogueActs += 1;
      else noDialogueActs += 1;
    }
  }
}

// ---- 数值词体检 ----
const hits = [];
for (const v of volumes) {
  const lines = v.body.split(/\r?\n/);
  for (const line of lines) {
    for (const w of NUM_WORDS) {
      if (line.includes(w)) hits.push({ vol: v.file, word: w, line: line.trim().slice(0, 90) });
    }
  }
}

// ---- 目录 ----
const toc = [];
volumes.forEach((v, i) => {
  toc.push(`${i + 1}. **${v.title}**（${v.acts.length} 幕）`);
  for (const a of v.acts) toc.push(`   - ${a}`);
});

const totalActs = volumes.reduce((n, v) => n + v.acts.length, 0);
const actsWithId = volumes.reduce((n, v) => n + (v.body.match(/<!--\s*id:\d+\s*-->/g) || []).length, 0);
const head = [
  '---',
  'type: 剧情线',
  'aliases:',
  '  - 主线全览',
  '  - 剧情总览',
  'tags:',
  '  - 原神/剧情线',
  '  - 原神/主线',
  'scope: 主线',
  'status: 草稿',
  'confidence: 中',
  'sources:',
  '  - "[[来源/观测枢-官方wiki]]"',
  'updated: 2026-12-05',
  '---',
  '',
  '# 原神主线剧情全览（序章 → 第七章）',
  '',
  `> **只收剧情文本**：叙事 + 原文台词，不含任何角色数值/养成内容（属性、命座、武器、圣遗物…）。`,
  '>',
  '> 台词逐字摘自**观测枢官方词条**；每幕标题下的 `<!-- id:xxxx -->` 是词条 ID，可用 `node 原神/tools/obc.mjs get <id>` 回查原文。',
  `> 共 ${volumes.length} 卷、**${actsWithId} 幕**（第七章第三–六幕官方词条未建，另附占位说明），按版本顺序排列。每幕只写「发生什么」，评价放在 \`分析/\`。`,
  '>',
  `> 官方词条覆盖：**${dialogueActs} 幕**有逐字对白，**${noDialogueActs} 幕**只收录任务概述/步骤（该幕已注明，未做补写，也没有拿别的来源冒充原文）。`,
  '',
  '## 目录',
  '',
  ...toc,
  '',
  '---',
  '',
].join('\n');

const body = volumes
  .map((v) => `## ${v.title}\n\n${v.body}`)
  .join('\n\n---\n\n');

const tail = [
  '',
  '---',
  '',
  '## 缺口与说明',
  '',
  '- **第七章 第三–六幕**（7.1–7.2）：观测枢尚未建立词条，没有可引用原文，故留空不写。视频合集 P60–P63 有演出。',
  '- **序章前置引导「流浪者的足迹」**（501207）：词条存在但不是独立一幕，正文只有任务概述/步骤，故未单列，只在章节总表里保留一行。',
  '- **空月之歌「第十幕」有两个官方词条**：「虚空劫灰往世书」与「道成千壑，因果异灭」，本文件两条都收，按词条原文分别叙述。',
  '- **无对白的幕**：部分幕在官方词条里只记战斗/教学流程，已在该幕注明，未做任何补写。',
  '- **图片**：官方词条里的地图点位与剧情截图未下载，需要时点官方页面。',
  '',
].join('\n');

writeFileSync(OUT, head + body + tail, 'utf8');

console.log(
  JSON.stringify(
    {
      out: OUT,
      volumes: volumes.map((v) => ({ file: v.file, title: v.title, acts: v.acts.length })),
      totalActs,
      bytes: Buffer.byteLength(head + body + tail, 'utf8'),
      numericWordHits: hits.length,
      hitsSample: hits.slice(0, 10),
    },
    null,
    2,
  ),
);
