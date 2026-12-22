#!/usr/bin/env node
/**
 * 观测枢（baike.mihoyo.com/ys/obc）词条读取内核
 *
 * 站点有两套后端：
 *  - 老词条（id < ~10000）：blackboard v1  /content/info
 *  - 新词条（id >= ~500000）：hoyowiki v2  /genshin/wapi/entry_page
 * fetchEntry() 自动判断并统一成同一形状。
 */

export const SITE = 'https://baike.mihoyo.com/ys/obc';
const V1 = 'https://api-static.mihoyo.com/common/blackboard/ys_obc/v1';
const V2 = 'https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin';
const HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  referer: SITE + '/',
  accept: 'application/json, text/plain, */*',
  'x-rpc-wiki_app': 'genshin',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, attempt = 1) {
  try {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return body;
  } catch (e) {
    if (attempt >= 4) throw e;
    await sleep(400 * attempt);
    return getJson(url, attempt + 1);
  }
}

function urlOf(base, path, params = {}) {
  const u = new URL(base + path);
  if (base.includes('blackboard')) u.searchParams.set('app_sn', 'ys_obc');
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}

export async function apiV1(path, params) {
  const body = await getJson(urlOf(V1, path, params));
  if (body.retcode !== 0) throw new Error(`v1 retcode ${body.retcode}: ${body.message}`);
  return body.data;
}

export async function apiV2(path, params) {
  const body = await getJson(urlOf(V2, path, params));
  if (body.retcode !== 0) throw new Error(`v2 retcode ${body.retcode}: ${body.message}`);
  return body.data;
}

const ENTITIES = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&hellip;': '…',
  '&mdash;': '—',
};

export function stripHtml(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|span|strong)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = s.replace(/&[a-z#0-9]+;/gi, (m) => {
    const k = m.toLowerCase();
    if (ENTITIES[k] !== undefined) return ENTITIES[k];
    if (k.startsWith('&#')) {
      const hex = k.startsWith('&#x');
      const n = Number(hex ? parseInt(k.slice(3, -1), 16) : k.slice(2, -1));
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : ' ';
    }
    return m;
  });
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && l !== '[' && l !== '折叠' && l !== '展开' && l !== ']')
    .join('\n');
}

const tsOf = (id) => {
  const m = /T(\d{13})$/.exec(String(id));
  return m ? Number(m[1]) : 0;
};

/** v2 的 interactive_dialogue：节点图，按节点 id 尾部时间戳排序还原顺序 */
function dialogueText(raw) {
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return stripHtml(String(raw));
  }
  const out = [];
  for (const item of data.list || []) {
    const contents = item.contents || {};
    const ids = Object.keys(contents).sort((a, b) => tsOf(a) - tsOf(b));
    for (const id of ids) {
      const node = contents[id];
      if (!node) continue;
      const d = stripHtml(node.dialogue || '');
      if (d) out.push(d);
    }
  }
  return out.join('\n');
}

/** 未知组件的兜底：递归收集像正文的字符串 */
function genericText(value, depth = 0) {
  if (depth > 8 || value == null) return '';
  if (typeof value === 'string') {
    if (/^https?:\/\//.test(value) || /^[\w-]{6,24}$/.test(value)) return '';
    return value.includes('<') ? stripHtml(value) : value;
  }
  if (Array.isArray(value)) return value.map((v) => genericText(v, depth + 1)).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    const parts = [];
    for (const [k, v] of Object.entries(value)) {
      if (['icon', 'image', 'img', 'root_id', 'child_ids', 'id', 'layout', 'style'].includes(k)) continue;
      const t = genericText(v, depth + 1);
      if (t) parts.push(t);
    }
    return parts.join('\n');
  }
  return '';
}

function v2Sections(page) {
  const sections = [];
  for (const mod of page.modules || []) {
    const chunks = [];
    for (const comp of mod.components || []) {
      let data;
      try {
        data = JSON.parse(comp.data);
      } catch {
        data = null;
      }
      const cid = comp.component_id || '';
      if (cid === 'base_info' || cid === 'rich_base_info') {
        for (const row of data?.list || []) {
          const val = [].concat(row.value || []).map((v) => stripHtml(v)).filter(Boolean).join(' / ');
          if (val) chunks.push(`${row.key}：${val}`);
        }
      } else if (cid === 'collapse_panel') {
        const t = stripHtml(data?.rich_text || '');
        if (t) chunks.push(t);
      } else if (cid === 'interactive_dialogue') {
        const t = dialogueText(comp.data);
        if (t) chunks.push(t);
      } else if (cid === 'map_desc') {
        continue;
      } else if (data) {
        const t = genericText(data);
        if (t) chunks.push(t);
      }
    }
    if (chunks.length) sections.push({ name: mod.name || '', text: chunks.join('\n') });
  }
  return sections;
}

function v1Sections(content) {
  return (content.contents || []).map((s) => ({ name: s.name || '', text: stripHtml(s.text || '') }));
}

/** 统一入口：返回 { content_id, title, url, sections, source_api, author, ctime, mtime, revision } */
export async function fetchEntry(id) {
  // 先试老后端
  try {
    const data = await apiV1('/content/info', { content_id: id });
    const c = data.content;
    return {
      content_id: String(id),
      title: c.title,
      url: `${SITE}/content/${id}/detail?bbs_presentation_style=no_header&visit_device=pc`,
      sections: v1Sections(c),
      source_api: 'v1',
      author: c.author_name || '',
      editor: c.editor_name || '',
      ctime: c.ctime || '',
      mtime: c.mtime || '',
      revision: c.version ?? null,
    };
  } catch (e) {
    if (!/retcode -2010|内容不存在/.test(e.message)) throw e;
  }
  // 新后端
  const data = await apiV2('/wapi/entry_page', { entry_page_id: id });
  const p = data.page;
  return {
    content_id: String(id),
    title: p.name,
    url: `${SITE}/content/${id}/detail?bbs_presentation_style=no_header&visit_device=pc`,
    sections: v2Sections(p),
    source_api: 'v2',
    author: '',
    editor: '',
    ctime: '',
    mtime: '',
    revision: p.version ?? null,
    menu: p.menu_name || '',
  };
}

export function tagsOf(item, channelId) {
  try {
    const ext = JSON.parse(item.ext || '{}');
    const text = ext[`c_${channelId}`]?.filter?.text;
    return text ? JSON.parse(text) : [];
  } catch {
    return [];
  }
}

export const tagValue = (tags, kind) => {
  const hit = tags.find((t) => t.startsWith(kind + '/'));
  return hit ? hit.slice(kind.length + 1) : null;
};
