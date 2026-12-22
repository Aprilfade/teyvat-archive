#!/usr/bin/env node
/**
 * 观测枢（baike.mihoyo.com/ys/obc）官方词条读取助手
 * 站点是 Nuxt 单页应用，普通抓取只能拿到标题；这里直接用它自己的 JSON 接口（无鉴权）。
 * 老词条走 blackboard v1、新词条走 hoyowiki v2，由 obc-lib.mjs 自动切换。
 *
 * 用法：
 *   node obc.mjs tree
 *   node obc.mjs filters 43
 *   node obc.mjs list 43 --type 魔神任务 [--region 蒙德] [--version 1.0] [--limit 20]
 *   node obc.mjs find 天理 [--channel 43]
 *   node obc.mjs get 399 | get 509534
 *   node obc.mjs url 399
 *   node obc.mjs raw 509534          # 原始 JSON（调试用）
 */

import { apiV1, apiV2, fetchEntry, SITE, tagsOf } from './obc-lib.mjs';

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const positional = process.argv
  .slice(3)
  .filter((a, i, arr) => !a.startsWith('--') && !(i > 0 && arr[i - 1].startsWith('--')));

function itemsOf(data) {
  return (data.list || []).flatMap((ch) => ch.list || []);
}
function filtersOf(data) {
  const ch = data.list?.[0];
  try {
    const ext = JSON.parse(ch?.ch_ext || '[]');
    const raw = ext.find((e) => e.attribute_key === 'filter')?.value;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function main() {
  const cmd = process.argv[2];

  if (cmd === 'tree') {
    const data = await apiV1('/getChannelTree');
    const walk = (n, d) => {
      if (d > 2) return;
      console.log(`${'  '.repeat(d)}${n.name}\t(id=${n.channel_id})`);
      for (const c of n.children || []) walk(c, d + 1);
    };
    walk(data, 0);
    return;
  }

  if (cmd === 'filters') {
    const channel = Number(positional[0]);
    if (!channel) throw new Error('用法: node obc.mjs filters <channelId>');
    const data = await apiV1('/home/content/list', { channel_id: channel });
    for (const f of filtersOf(data)) console.log(`${f.label}: ${(f.children || []).map((c) => c.label).join(' / ')}`);
    return;
  }

  if (cmd === 'list') {
    const channel = Number(positional[0]);
    if (!channel) throw new Error('用法: node obc.mjs list <channelId> [--type X] [--region Y] [--version Z]');
    const data = await apiV1('/home/content/list', { channel_id: channel });
    const items = itemsOf(data);
    const want = { type: arg('type'), region: arg('region'), version: arg('version') };
    const match = (item) => {
      const tags = tagsOf(item, channel);
      const hit = (kind, value) =>
        !value || tags.some((t) => t.startsWith(kind + '/') && t.slice(kind.length + 1).includes(value));
      return hit('任务类型', want.type) && hit('任务区域', want.region) && hit('版本号', want.version);
    };
    const rows = items.filter(match).slice(0, Number(arg('limit', 500)));
    console.log(`# 频道 ${channel}：共 ${items.length} 条，筛选后 ${rows.length} 条`);
    for (const it of rows) {
      const tags = tagsOf(it, channel)
        .filter((t) => /任务类型|版本号|任务区域/.test(t))
        .join(' | ');
      console.log(`${it.content_id}\t${it.title}${tags ? '\t[' + tags + ']' : ''}`);
    }
    return;
  }

  if (cmd === 'find') {
    const kw = positional[0];
    if (!kw) throw new Error('用法: node obc.mjs find <关键词> [--channel 43]');
    const channel = Number(arg('channel', 43));
    const data = await apiV1('/home/content/list', { channel_id: channel });
    const rows = itemsOf(data).filter((it) => (it.title || '').includes(kw));
    console.log(`# 频道 ${channel} 中标题含「${kw}」：${rows.length} 条`);
    for (const it of rows) console.log(`${it.content_id}\t${it.title}\t${it.summary || ''}`);
    return;
  }

  if (cmd === 'url') {
    console.log(`${SITE}/content/${positional[0]}/detail?bbs_presentation_style=no_header&visit_device=pc`);
    return;
  }

  if (cmd === 'raw') {
    const id = positional[0];
    try {
      const data = await apiV1('/content/info', { content_id: id });
      console.log(JSON.stringify(data, null, 2));
    } catch {
      const data = await apiV2('/wapi/entry_page', { entry_page_id: id });
      console.log(JSON.stringify(data, null, 2));
    }
    return;
  }

  if (cmd === 'get') {
    const id = positional[0];
    if (!id) throw new Error('用法: node obc.mjs get <contentId>');
    const e = await fetchEntry(id);
    console.log(`# ${e.title}`);
    console.log(`词条ID: ${e.content_id}（后端 ${e.source_api}）`);
    if (e.mtime) console.log(`更新: ${e.mtime}`);
    if (e.author || e.editor) console.log(`作者: ${e.author || '-'}｜编辑: ${e.editor || '-'}`);
    if (e.menu) console.log(`分类: ${e.menu}`);
    console.log(`来源: ${e.url}`);
    for (const s of e.sections) {
      console.log(`\n## ${s.name || '正文'}`);
      console.log(s.text);
    }
    return;
  }

  console.log('命令: tree | filters <ch> | list <ch> | find <kw> | get <id> | url <id> | raw <id>');
}

main().catch((e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
