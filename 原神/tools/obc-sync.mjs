#!/usr/bin/env node
/**
 * 观测枢频道批量同步：列表 + 正文（纯文本）拉到本地
 *
 * 用法：
 *   node obc-sync.mjs --channel 43 --out 原神/数据/观测枢/任务
 *   node obc-sync.mjs --channel 25 --out 原神/数据/观测枢/角色 --group-tag 地区
 *   node obc-sync.mjs --resume                    # 增量补抓（沿用同参数）
 *   node obc-sync.mjs --limit 10                  # 试跑
 *
 * 产物（--out 目录内）：
 *   全量.jsonl          每行一条（含 sections 纯文本、全部标签）
 *   索引/<分组>.md       按分组标签分的表格
 *   _同步报告.md
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiV1, fetchEntry, tagsOf } from './obc-lib.mjs';

const ARG = (name, fallback = null) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const FLAG = (name) => process.argv.includes('--' + name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHANNEL = Number(ARG('channel', 43));
const CONCURRENCY = Math.max(1, Number(ARG('concurrency', 3)));
const LIMIT = Number(ARG('limit', 0));
const FILTER = ARG('filter', null); // 形如 "任务类型/魔神任务" 或 "地区/蒙德"
const GROUP_TAG = ARG('group-tag', null);
const RESUME = FLAG('resume');
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = ARG('out', join(HERE, '..', '数据', '观测枢', `频道${CHANNEL}`));
const JSONL = join(OUT_DIR, '全量.jsonl');

const GROUP_CANDIDATES = ['任务类型', '书籍类型', '类型', '分类', '地区', '元素'];

function loadDone() {
  if (!existsSync(JSONL)) return new Set();
  const ids = new Set();
  for (const line of readFileSync(JSONL, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      ids.add(String(JSON.parse(line).content_id));
    } catch {}
  }
  return ids;
}

async function main() {
  mkdirSync(join(OUT_DIR, '索引'), { recursive: true });
  const log = (m) => console.error(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);
  if (!RESUME) writeFileSync(JSONL, '', 'utf8');

  log(`频道 ${CHANNEL} 拉取列表…`);
  const data = await apiV1('/home/content/list', { channel_id: CHANNEL });
  let items = (data.list || []).flatMap((ch) => ch.list || []);
  log(`列表 ${items.length} 条`);

  if (FILTER) {
    items = items.filter((it) => tagsOf(it, CHANNEL).includes(FILTER));
    log(`按「${FILTER}」筛选后 ${items.length} 条`);
  }
  if (LIMIT > 0) items = items.slice(0, LIMIT);

  // 决定分组标签
  const sampleTags = items.flatMap((it) => tagsOf(it, CHANNEL));
  const groupTag = GROUP_TAG || GROUP_CANDIDATES.find((g) => sampleTags.some((t) => t.startsWith(g + '/'))) || null;
  log(`分组标签：${groupTag || '（无，全部归「全部」）'}`);

  const done = RESUME ? loadDone() : new Set();
  const todo = items.filter((it) => !done.has(String(it.content_id)));
  log(`待抓 ${todo.length} 条（已有 ${done.size} 条）`);

  let ok = 0;
  const failures = [];
  const started = Date.now();
  const queue = [...todo];

  const worker = async () => {
    while (queue.length) {
      const item = queue.shift();
      const id = String(item.content_id);
      try {
        const e = await fetchEntry(id);
        const tags = tagsOf(item, CHANNEL);
        appendFileSync(
          JSONL,
          JSON.stringify({
            channel: CHANNEL,
            content_id: e.content_id,
            title: e.title || item.title,
            tags,
            group: groupTag ? tags.filter((t) => t.startsWith(groupTag + '/')).map((t) => t.slice(groupTag.length + 1)) : [],
            url: e.url,
            source_api: e.source_api,
            revision: e.revision,
            author: e.author,
            editor: e.editor,
            ctime: e.ctime,
            mtime: e.mtime,
            sections: e.sections,
          }) + '\n',
          'utf8',
        );
        ok += 1;
        if (ok % 100 === 0) log(`进度 ${ok}/${todo.length}`);
        await sleep(60);
      } catch (err) {
        failures.push({ content_id: id, title: item.title, error: err.message });
        log(`FAIL ${id} ${item.title}: ${err.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  log(`抓取完成：成功 ${ok}，失败 ${failures.length}，用时 ${secs}s`);

  const rows = existsSync(JSONL)
    ? readFileSync(JSONL, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : [];

  const groups = new Map();
  for (const r of rows) {
    const keys = r.group && r.group.length ? r.group : ['全部'];
    for (const k of keys) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
  }
  for (const [name, list] of groups) {
    const md = [
      `# ${name}（${list.length} 条）`,
      '',
      `> 官方来源：米游社观测枢 频道 ${CHANNEL}。正文用 \`node 原神/tools/obc.mjs get <词条ID>\` 读，或查同级目录 \`全量.jsonl\`。`,
      '',
      '| 词条ID | 名称 | 标签 | 更新 |',
      '|---|---|---|---|',
      ...list.map(
        (r) =>
          `| ${r.content_id} | ${String(r.title).replace(/\|/g, '\\|')} | ${(r.tags || []).join('·') || '-'} | ${(r.mtime || '').slice(0, 10) || '-'} |`,
      ),
      '',
    ].join('\n');
    const safe = name.replace(/[\\/:*?"<>|]/g, '_');
    writeFileSync(join(OUT_DIR, '索引', `${safe}.md`), md, 'utf8');
  }

  const report = [
    `# 观测枢同步报告 · 频道 ${CHANNEL}`,
    '',
    `- 完成时间：${new Date().toISOString()}`,
    `- 本次成功：${ok}，失败：${failures.length}，用时 ${secs}s`,
    `- 库内总条数：${rows.length}`,
    `- 分组标签：${groupTag || '无'}`,
    `- 分组分布：${[...groups.entries()].map(([k, v]) => `${k} ${v.length}`).join(' / ')}`,
    `- 数据文件：\`全量.jsonl\``,
    '',
    failures.length
      ? '## 失败清单\n\n| 词条ID | 名称 | 错误 |\n|---|---|---|\n' +
        failures.map((f) => `| ${f.content_id} | ${f.title} | ${f.error} |`).join('\n')
      : '## 失败清单\n\n无',
    '',
  ].join('\n');
  writeFileSync(join(OUT_DIR, '_同步报告.md'), report, 'utf8');

  console.log(
    JSON.stringify({
      channel: CHANNEL,
      ok,
      failed: failures.length,
      total: rows.length,
      groups: Object.fromEntries([...groups].map(([k, v]) => [k, v.length])),
      seconds: Number(secs),
    }),
  );
}

main().catch((e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
