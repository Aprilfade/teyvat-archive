#!/usr/bin/env node
/**
 * 把「主线章节总表.md」的表格按官方顺序重排：
 *   先版本号（1.0→7.2，月之N 在 5.8 之后、7.0 之前），
 *   同版本内按 章 → 幕。
 * 间章因此会插在它真正的版本位置上（例如 2.4 的风起鹤归排在 2.6 的第二章第四幕之前）。
 *
 *   node 原神/tools/sort-storymap.mjs
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, '..', '剧情线', '主线章节总表.md');

const CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const cn2n = (s) => {
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  if (s.length === 1) return CN[s] || 0;
  // 十一、十二、二十、二十三 …
  const m = /^([一二三四五六七八九]?)(十)?([一二三四五六七八九]?)$/.exec(s);
  if (!m) return 0;
  const tens = m[2] ? (m[1] ? CN[m[1]] : 1) * 10 : 0;
  const ones = m[3] ? CN[m[3]] : m[2] ? 0 : 0;
  return tens + ones;
};

const versionKey = (v) => {
  const t = String(v || '').trim();
  const m = /^(\d+)\.(\d+)$/.exec(t);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const m2 = /^月之(.+)$/.exec(t);
  if (m2) return 600 + (CN[m2[1]] || 0);
  return 9999;
};

const chapterKey = (c) => {
  const t = String(c || '').trim();
  if (t === '序章') return 0;
  if (t === '间章') return 500; // 靠版本号定位，同版本内排在主线之后
  if (t === '空月之歌') return 600;
  const m = /^第(.+?)章$/.exec(t);
  if (m) return cn2n(m[1]);
  return 900;
};

const actKey = (a) => {
  const t = String(a || '').trim();
  if (!t) return 0;
  if (t === '序奏') return -2;
  if (t === '序幕') return -1;
  if (t === '幕间') return 50;
  const m = /第(.+?)幕/.exec(t);
  if (m) return cn2n(m[1]);
  return 0;
};

const raw = readFileSync(FILE, 'utf8');
const lines = raw.split(/\r?\n/);
const rowIdx = [];
for (let i = 0; i < lines.length; i += 1) {
  if (/^\|/.test(lines[i]) && (lines[i].match(/\|/g) || []).length >= 6) {
    if (/^\|\s*章\s*\|/.test(lines[i])) continue; // 表头
    if (/^\|[\s:|-]+\|/.test(lines[i])) continue; // 分隔行
    rowIdx.push(i);
  }
}
if (!rowIdx.length) {
  console.error('没找到表格行');
  process.exit(1);
}
const rows = rowIdx.map((i) => {
  const cells = lines[i]
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return { line: lines[i], cells };
});
const sorted = rows
  .slice()
  .sort((a, b) => {
    const [ac, aa, , , av] = a.cells;
    const [bc, ba, , , bv] = b.cells;
    return (
      versionKey(av) - versionKey(bv) ||
      chapterKey(ac) - chapterKey(bc) ||
      actKey(aa) - actKey(ba) ||
      a.cells[2].localeCompare(b.cells[2], 'zh')
    );
  });

// 把排序后的行写回原位置（保持表格位置不变）
const out = lines.slice();
rowIdx.forEach((idx, k) => {
  out[idx] = sorted[k].line;
});
writeFileSync(FILE, out.join('\n'), 'utf8');

console.log(`重排 ${rows.length} 行`);
const changed = rowIdx.filter((idx, k) => rows[k].line !== sorted[k].line).length;
console.log(`位置变化 ${changed} 行`);
for (const r of sorted.filter((x) => x.cells[0] === '间章')) {
  console.log('  间章 →', r.cells[1], r.cells[2], '｜版本', r.cells[4]);
}
