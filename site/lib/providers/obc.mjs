/**
 * Provider: obc
 * 读「观测枢数据镜像」格式：<gameRoot>/数据/观测枢/<频道>/全量.jsonl
 * 这是米哈游系 Wiki 的通用形状，所以以后的崩坏3 / 星穹铁道只要把数据按同样结构放好，
 * 在 games.json 里加一条配置就能复用本 provider，不用写代码。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const id = 'obc';

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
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
}

const CHAPTER_RE =
  /^(序章|第[一二三四五六七八九十百]+章|间章|空月之歌)\s*(第[一二三四五六七八九十百]+幕|序奏|序幕|幕间)?\s*[「『](.+?)[」』]/;
const STORY_QUEST_RE = /^(\S+?之章)\s*(第[一二三四五六七八九十百]+幕)?\s*[「『](.+?)[」』]/;
// 新版词条把幕名写在前面：「白露与黑潮的序诗: 第四章 第一幕」
const SUFFIX_RE = /^(.+?)[：:]\s*(序章|第[一二三四五六七八九十百]+章|空月之歌|间章)\s*(第[一二三四五六七八九十百]+幕|序奏|序幕|幕间)?\s*$/;
// 序章之前的第一步：词条标题不带章节，但任务链显示它「后续 = 序章第一幕」
const PRELUDE = new Map([['流浪者的足迹', '序章']]);

export function parseChapter(title) {
  const t = String(title || '').trim();
  let m = CHAPTER_RE.exec(t);
  if (m) return { chapter: m[1], act: m[2] || '', actName: m[3] };
  m = SUFFIX_RE.exec(t);
  if (m) return { chapter: m[2], act: m[3] || '', actName: m[1].trim() };
  m = STORY_QUEST_RE.exec(t);
  if (m) return { chapter: '传说任务', act: m[2] || m[1], actName: m[3], storyQuest: m[1] };
  const prelude = PRELUDE.get(t);
  if (prelude) return { chapter: prelude, act: '', actName: t, prelude: true };
  return { chapter: '', act: '', actName: '' };
}

/** 解析「主线章节总表.md」里的表格 */
function parseStoryMap(file) {
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const cells = (l) =>
    l
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
  const rows = [];
  let started = false;
  for (const line of lines) {
    if (!/^\|/.test(line.trim())) {
      if (started && rows.length) break;
      continue;
    }
    const c = cells(line);
    if (!started) {
      if (c[0] === '章' && c[1] === '幕') started = true;
      continue;
    }
    if (/^[-: ]+$/.test(c[0])) continue;
    if (c.length < 6) continue;
    const id = c[5] && /^\d+$/.test(c[5]) ? c[5] : '';
    rows.push({
      chapter: c[0],
      act: c[1],
      title: c[2],
      region: c[3],
      version: c[4],
      id,
      video: c[6] || '',
      status: c[7] || '',
    });
  }
  return rows;
}

function indexNotes(root, dirs) {
  const notes = [];
  const walk = (absDir, kind) => {
    if (!existsSync(absDir)) return;
    for (const name of readdirSync(absDir)) {
      if (name.startsWith('.') || name.startsWith('_')) continue;
      const abs = join(absDir, name);
      const st = statSync(abs);
      if (st.isDirectory()) {
        walk(abs, kind);
        continue;
      }
      if (!name.endsWith('.md')) continue;
      const raw = readFileSync(abs, 'utf8');
      const h1 = /^#\s+(.+)$/m.exec(raw);
      notes.push({
        path: abs.slice(root.length + 1).split('\\').join('/'),
        title: h1 ? h1[1].trim() : name.replace(/\.md$/, ''),
        kind,
      });
    }
  };
  for (const dir of dirs) walk(join(root, dir), dir);
  return notes;
}

const GENERIC_NAME = /^(页签\d*|正文|内容|tab\d*)$/i;
const SECTION_HEADS = new Set(['任务概述', '任务过程', '剧情对话', '任务奖励', '地图说明', '任务起始地点', '其他']);

/**
 * 老词条（v1）整篇塞在一个「页签1」里，正文里自带 任务概述/任务过程/剧情对话 这类小标题。
 * 这里按小标题拆开，让前端能正常渲染对话；新词条本来就是分节的，原样返回。
 */
function splitGenericSections(sections) {
  const secs = sections || [];
  if (secs.length > 1) return secs;
  const only = secs[0];
  if (!only) return [];
  if (!GENERIC_NAME.test(String(only.name || '').trim())) return secs;

  const lines = String(only.text || '').split('\n');
  // 一条老词条里可能串了多个任务，每个任务都以「任务概述」开头；先数一下
  const blocks = lines.filter((l) => l.trim() === '任务概述').length;
  const out = [];
  let blockNo = blocks > 1 ? 1 : 0;
  let seenOverview = false;
  let cur = { name: '概述', lines: [] };
  const flush = () => {
    if (cur.lines.some((l) => l.trim())) {
      const name = blockNo ? `${blockNo}·${cur.name}` : cur.name;
      out.push({ name, text: cur.lines.join('\n').trim() });
    }
  };

  for (const line of lines) {
    const head = line.trim();
    if (!SECTION_HEADS.has(head)) {
      cur.lines.push(line);
      continue;
    }
    if (head === '任务概述' && seenOverview) {
      flush();
      blockNo += 1;
    } else {
      flush();
    }
    if (head === '任务概述') seenOverview = true;
    cur = { name: head, lines: [] };
  }
  flush();
  return out.length ? out : [{ name: '正文', text: String(only.text || '') }];
}

export async function load(config, ctx) {
  const root = ctx.gameRoot;
  const channels = (config.channels || []).map((ch) => {
    const file = join(root, '数据', '观测枢', ch.key, '全量.jsonl');
    const entries = readJsonl(file).map((r) => {
      const tags = Array.isArray(r.tags) ? r.tags : [];
      const versionTag = tags.find((t) => t.startsWith('版本号/'));
      const entry = {
        id: String(r.content_id),
        title: r.title || '',
        group: Array.isArray(r.group) ? r.group : [],
        tags,
        version: versionTag ? versionTag.slice('版本号/'.length) : '',
        regions: tags.filter((t) => t.startsWith('任务区域/')).map((t) => t.slice('任务区域/'.length)),
        updated: r.mtime || '',
        url: r.url || '',
        sections: splitGenericSections(r.sections),
      };
      if (ch.chapterParse) Object.assign(entry, parseChapter(entry.title));
      return entry;
    });
    return {
      key: ch.key,
      label: ch.label || ch.key,
      groupLabel: ch.groupLabel || '分组',
      channelId: ch.channelId || null,
      entries,
    };
  });

  return {
    channels,
    storyMap: config.storyMap ? parseStoryMap(join(root, ...config.storyMap.split('/'))) : null,
    notes: indexNotes(root, config.notesDirs || []),
  };
}
