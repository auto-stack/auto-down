// Static article semantics. The application owns CSS, files and publication.
import { createRequire } from 'node:module';
import { loadEngineParser, splitFrontmatter } from './doc-parse.mjs';

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

const esc = escapeHtml;
const get = (n, key) => n.attrs?.find(a => a.key === key)?.value?.value;
const plain = n => n.inlines?.map(s => s.text).join('') ?? '';
const fail = (node, line, reason) => {
  throw Object.assign(new Error(`第 ${line} 行（${node.id}）${reason}`),
    { code: 'E_STATIC_HTML', line, node: node.id });
};

export async function staticArticle(source, { image, technical = false } = {}) {
  const { parse_blocks, BlockType, Mark, locateBlockRows } = await loadEngineParser();
  const { meta, body, firstBodyRow } = splitFrontmatter(source.replace(/^\uFEFF/, ''));
  const nodes = parse_blocks(body, true).children;
  const rows = locateBlockRows(body);
  if (nodes.length !== rows.length) throw new Error('AutoDown 节点与来源行数不一致');
  const line = i => rows[i].start + firstBodyRow + 1;
  const headings = [];
  const targets = new Map();
  const used = new Set();
  const definitions = new Map();
  const footnotes = new Map();
  const refs = new Map();
  const anchors = new Map();

  nodes.forEach((node, i) => {
    if (node.kind === BlockType.Heading) {
      const text = plain(node);
      const slug = String(get(node, 'anchor') ?? text).toLowerCase()
        .replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
      let id = 'h-' + slug;
      for (let n = 2; used.has(id); n++) id = `h-${slug}-${n}`;
      used.add(id);
      targets.set(node, id);
      for (const key of [node.id, slug, id, text]) if (!anchors.has(key)) anchors.set(key, id);
      headings.push({ text, id, level: get(node, 'level') ?? 1, line: line(i) });
    }
    if (node.kind !== BlockType.Paragraph) return;
    const def = node.inlines[0]?.text.match(/^\[\^([\w-]+)\]:\s*/);
    if (def && !node.inlines[0].marks.length) {
      const label = def[1];
      if (definitions.has(label)) fail(node, line(i), '脚注重复：' + label);
      definitions.set(label, { node, i, trim: def[0].length });
      footnotes.set(node, label);
    }
  });

  let katex;
  function math(text, displayMode, n, row) {
    if (!katex) {
      const require = createRequire(new URL('../../../packages/engine/package.json', import.meta.url));
      try { katex = require(process.env.AUTODOWN_KATEX || 'katex'); }
      catch { fail(n, row, '缺少 KaTeX，请先准备 AutoDown 引擎依赖'); }
    }
    try {
      const rendered = katex.renderToString(text, {
        displayMode, output: 'mathml', throwOnError: true, trust: false, strict: 'error',
      });
      if (/katex-error|<merror/.test(rendered)) fail(n, row, '无法转换公式');
      return rendered;
    } catch (err) { fail(n, row, '无法转换公式：' + err.message); }
  }

  function inline(n, row, trim = 0) {
    return n.inlines.map((s, i) => {
      const text = s.text.slice(i === 0 ? trim : 0);
      const mark = m => s.marks.includes(m);
      if (get(s, 'wikilink') !== undefined || get(s, 'blockref') !== undefined)
        fail(n, row, '请将知识库引用改成公开链接');
      let out = esc(text);
      if (mark(Mark.Image)) {
        const src = image?.(get(s, 'src'), { line: row, node: n.id });
        if (!src || !/^assets\/[A-Za-z0-9_.-]+$/.test(src)) fail(n, row, '图片未打包');
        out = `<img src="${esc(src)}" alt="${esc(text)}">`;
      } else if (get(s, 'math_inline') !== undefined) {
        out = math(text, false, n, row);
      } else if (mark(Mark.Code)) {
        out = `<code>${out}</code>`;
      } else if (!mark(Mark.Link)) {
        out = out.replace(/\[\^([\w-]+)\]/g, (_, label) => {
          if (!definitions.has(label)) fail(n, row, '缺少脚注：' + label);
          if (trim) fail(n, row, '暂不支持嵌套脚注');
          if (!refs.has(label)) refs.set(label, { number: refs.size + 1, ids: [] });
          const ref = refs.get(label);
          const id = `ref-${ref.number}-${ref.ids.length + 1}`;
          ref.ids.push(id);
          return `<sup id="${id}"><a href="#fn-${label}" role="doc-noteref">${ref.number}</a></sup>`;
        });
      }
      for (const [m, tag] of [[Mark.Strong,'strong'],[Mark.Em,'em'],[Mark.Del,'del'],[Mark.Underline,'u']]) {
        if (mark(m)) out = `<${tag}>${out}</${tag}>`;
      }
      if (mark(Mark.Link)) {
        let href = String(get(s, 'href') ?? '');
        if (href.startsWith('#')) {
          const id = anchors.get(href.slice(1));
          if (!id) fail(n, row, '找不到文内目标：' + href);
          href = '#' + id;
        } else if (!/^(https?:\/\/|mailto:)/i.test(href)) {
          fail(n, row, '链接必须使用公开网址或文内标题');
        }
        out = `<a href="${esc(href)}" rel="noreferrer">${out}</a>`;
      }
      const fg = get(s,'fg'), bg = get(s,'bg');
      const classes = [fg && 'fg-' + fg, bg && 'bg-' + bg].filter(Boolean).join(' ');
      return classes ? `<span class="${esc(classes)}">${out}</span>` : out;
    }).join('');
  }

  function render(n, row) {
    const at = ` data-source-line="${row}"`;
    const children = () => n.children.map(child => render(child, row)).join('\n');
    const tag = (name, content, attrs = '') => `<${name}${at}${attrs}>${content}</${name}>`;
    switch (BlockType[n.kind]) {
      case 'Heading': {
        const id = targets.get(n);
        if (!id) fail(n, row, '嵌套标题需要提升到正文');
        const level = Math.max(1, Math.min(6, get(n, 'level') ?? 1));
        return tag('h' + level, inline(n, row) + (technical
          ? `<a class="hash" aria-label="链接到本节" href="#${id}">#</a>` : ''), ` id="${id}"`);
      }
      case 'Paragraph': return tag('p', inline(n, row));
      case 'ListBlock': return get(n, 'ordered')
        ? tag('ol', children(), ` start="${esc(get(n, 'start') ?? 1)}"`)
        : tag('ul', children());
      case 'ListItem': {
        const done = get(n, 'checked');
        const flag = done === undefined ? '' : `<input type="checkbox" disabled${done ? ' checked' : ''}>`;
        return tag('li', flag + children());
      }
      case 'Blockquote': return tag('blockquote', children());
      case 'Callout': return tag('aside', `<strong>${esc(get(n, 'title'))}</strong>` + children());
      case 'ThematicBreak': return `<hr${at}>`;
      case 'MathBlock': return tag('div', math(plain(n), true, n, row), ' class="formula"');
      case 'Fence': {
        const lang = get(n, 'language') ?? '';
        const label = technical && lang ? `<figcaption>${esc(lang)}</figcaption>` : '';
        return tag('figure', `${label}<pre><code data-language="${esc(lang)}">${esc(plain(n))}</code></pre>`);
      }
      default: fail(n, row, '网页暂不支持该节点：' + (BlockType[n.kind] ?? n.kind));
    }
  }
  const html = nodes.map((node, i) => footnotes.has(node) ? '' : render(node, line(i))).join('\n');
  let notes = '';
  if (definitions.size) {
    const labels = new Set([...refs.keys(), ...definitions.keys()]);
    const items = Array.from(labels, label => {
      const { node, i, trim } = definitions.get(label);
      const back = refs.get(label)?.ids.map((id, index) =>
        `<a href="#${id}" role="doc-backlink" aria-label="返回正文 ${index+1}">↩</a>`).join(' ') ?? '';
      return `<li data-source-line="${line(i)}" id="fn-${label}">${inline(node, line(i), trim)} ${back}</li>`;
    });
    notes = `<section role="doc-endnotes"><h2>脚注</h2><ol>${items.join('\n')}</ol></section>`;
  }
  return {
    title: meta.title || headings[0]?.text || '未命名文章',
    authors: meta.authors ?? [], abstract: meta.abstract ?? '', lang: meta.lang ?? 'zh-CN',
    headings, html: html + notes,
  };
}
