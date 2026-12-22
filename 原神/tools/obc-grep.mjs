#!/usr/bin/env node
/**
 * 在本地已同步的观测枢数据里搜正文（跨词条、跨频道）
 *
 * 用法：
 *   node obc-grep.mjs 坎瑞亚
 *   node obc-grep.mjs "天理" --limit 10 --type 魔神任务
 *   node obc-grep.mjs 深渊 --channel 任务        # 限定频道目录
 *   node obc-grep.mjs 坎瑞亚 --full              # 命中词条打全文
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARG = (name, fallback = null) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const FLAG = (name) => process.argv.includes('--' + name);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = ARG('root', join(HERE, '..', '数据', '观测枢'));
const LIMIT = Number(ARG('limit', 20));
const CONTEXT = Number(ARG('context', 80));
const TYPE = ARG('type', null);
const CHANNEL = ARG('channel', null);

const kw = process.argv[2];
if (!kw || kw.startsWith('--')) {
  console.error('用法: node obc-grep.mjs <关键词> [--limit 20] [--context 80] [--type X] [--channel 任务|角色|书籍] [--full]');
  process.exit(1);
}

function dataFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '索引') continue;
      dataFiles(p, out);
    } else if (name.endsWith('.jsonl')) {
      out.push(p);
    }
  }
  return out;
}

if (!existsSync(ROOT)) {
  console.error(`找不到数据目录 ${ROOT}\n先跑: node 原神/tools/obc-sync.mjs --channel <id> --out <dir>`);
  process.exit(1);
}

const files = dataFiles(ROOT).filter((f) => !CHANNEL || f.includes(CHANNEL));
if (!files.length) {
  console.error(`没有数据文件${CHANNEL ? `（频道 ${CHANNEL}）` : ''}`);
  process.exit(1);
}

const rows = [];
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      r._file = f;
      rows.push(r);
    } catch {}
  }
}

const lower = kw.toLowerCase();
const picked = rows.filter((r) => !TYPE || (r.group || []).includes(TYPE) || (r.tags || []).some((t) => t.endsWith('/' + TYPE)));
let shown = 0;

for (const r of picked) {
  const body = (r.sections || []).map((s) => `## ${s.name}\n${s.text}`).join('\n\n');
  if (!`${r.title}\n${body}`.toLowerCase().includes(lower)) continue;
  if (shown >= LIMIT) {
    shown += 1;
    continue;
  }
  shown += 1;
  const dir = r._file.split(/[\\/]/).slice(-2, -1)[0] || '';
  console.log(`\n=== ${r.content_id}  ${r.title}  [${dir}${r.group && r.group.length ? ' · ' + r.group.join('/') : ''}]`);
  console.log(`    ${r.url}`);
  if (FLAG('full')) {
    console.log(body);
    continue;
  }
  let count = 0;
  for (const s of r.sections || []) {
    for (const line of String(s.text).split('\n')) {
      if (!line.toLowerCase().includes(lower)) continue;
      count += 1;
      if (count > 3) break;
      const pos = line.toLowerCase().indexOf(lower);
      const from = Math.max(0, pos - CONTEXT);
      console.log(`  [${s.name}] …${line.slice(from, pos + kw.length + CONTEXT)}…`);
    }
    if (count > 3) break;
  }
}

const hitCount = picked.filter((r) => {
  const body = (r.sections || []).map((s) => s.text).join('\n');
  return `${r.title}\n${body}`.toLowerCase().includes(lower);
}).length;
console.log(`\n命中 ${hitCount} 条（显示 ${Math.min(shown, LIMIT)} 条）｜数据文件 ${files.length} 个｜总词条 ${rows.length} 条`);
