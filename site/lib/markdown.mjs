/**
 * 极简 Markdown → HTML（只覆盖本库笔记用到的语法）
 * 支持：标题、表格、有序/无序列表、引用、代码块、行内代码、粗体、斜体、链接、[[双链]]、分隔线
 */

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text, opts) {
  let s = esc(text);
  // 行内代码先占位，避免其中内容被后续规则改写
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // [[双链]]
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, name) => {
    const target = opts.resolveNote ? opts.resolveNote(name) : null;
    const label = esc(name);
    return target
      ? `<a class="wl wl-link" href="#/${opts.game}/note/${encodeURIComponent(target)}" title="${label}">${label}</a>`
      : `<span class="wl" title="笔记尚未创建">${label}</span>`;
  });
  // 图片（只放行 http(s) 与相对路径）
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
    if (!/^(https?:\/\/|\/|\.\.?\/)/.test(src)) return m;
    return `<img src="${src}" alt="${alt}" loading="lazy">`;
  });
  // 普通链接（只放行 http/https 与锚点）
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
    if (!/^(https?:\/\/|#|\/)/.test(href)) return m;
    return `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s（(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return s;
}

export function renderMarkdown(source, opts = {}) {
  const lines = String(source)
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/);
  const out = [];
  let i = 0;

  // 去掉 frontmatter
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) i = end + 1;
  }

  let inCode = false;
  let codeBuf = [];
  let listStack = [];

  const closeLists = () => {
    while (listStack.length) out.push(`</${listStack.pop()}>`);
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      if (inCode) {
        out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        closeLists();
        inCode = true;
      }
      i += 1;
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      i += 1;
      continue;
    }

    if (!line.trim()) {
      closeLists();
      i += 1;
      continue;
    }

    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      closeLists();
      const level = h[1].length;
      out.push(`<h${level}>${inline(h[2], opts)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/.test(line.trim())) {
      closeLists();
      out.push('<hr>');
      i += 1;
      continue;
    }

    // 表格：当前行以 | 开头且下一行是分隔行
    if (/^\|.*\|/.test(line.trim()) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
      closeLists();
      const headLine = line.trim();
      const cellsOf = (l) =>
        l
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const head = cellsOf(headLine);
      i += 2;
      const body = [];
      while (i < lines.length && /^\|.*\|/.test(lines[i].trim())) {
        body.push(cellsOf(lines[i]));
        i += 1;
      }
      out.push('<div class="table-wrap"><table>');
      out.push(`<thead><tr>${head.map((c) => `<th>${inline(c, opts)}</th>`).join('')}</tr></thead>`);
      out.push(
        `<tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c, opts)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`,
      );
      out.push('</table></div>');
      continue;
    }

    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      closeLists();
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${buf.map((l) => inline(l, opts)).join('<br>')}</blockquote>`);
      continue;
    }

    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const [, indent, marker, content] = li;
      const depth = Math.min(3, Math.floor(indent.length / 2));
      const ordered = /\d/.test(marker);
      const tag = ordered ? 'ol' : 'ul';
      while (listStack.length > depth + 1) out.push(`</${listStack.pop()}>`);
      if (listStack.length === depth) {
        out.push(`<${tag}>`);
        listStack.push(tag);
      } else if (listStack.length < depth + 1) {
        // 缩进跳跃时补一层
        out.push(`<${tag}>`);
        listStack.push(tag);
      }
      out.push(`<li>${inline(content, opts)}</li>`);
      i += 1;
      continue;
    }

    closeLists();
    const buf = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|```|>|\||(\s*)([-*+]|\d+[.)])\s)/.test(lines[i]) &&
      !/^(\*\s*){3,}$|^(-\s*){3,}$/.test(lines[i].trim())
    ) {
      buf.push(lines[i]);
      i += 1;
    }
    out.push(`<p>${inline(buf.join('\n'), opts)}</p>`);
  }
  if (inCode) out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
  closeLists();
  return out.join('\n');
}
