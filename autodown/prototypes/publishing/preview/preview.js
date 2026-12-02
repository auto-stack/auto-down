const byId = (id) => document.getElementById(id);
const revision = byId('revision');
const source = byId('source');
const templateCode = byId('template-code');
const template = byId('template');
const pages = byId('pages');
const exportButton = byId('export');
const locateButton = byId('locate');
const origins = byId('origins');
const close = byId('close');
const fields = ['fontSize', 'columns', 'paper', 'margin', 'headerText'];
const templateLabels = {
  academic: '学术论文', office_book: '办公书籍', press_book: '出版书籍', news: '报纸', lecture: '静态演示',
};
const statusLabels = { idle: '等待输入', pending: '等待更新', running: '排版中', error: '错误', success: '排版完成', warning: '有诊断' };

let session;
let sequence;
let info;
let display;
let state;
let activePage = 1;
let activeTab = 'source';
let timer;
let poller;
let textVisible = false;
let generation = 0;
let selectedKey;
let filename;
let edits = new Map();
const rows = new Map();
const visiblePages = new Set();
const viewport = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const node = entry.target;
    if (entry.isIntersecting) {
      visiblePages.add(Number(node.dataset.page));
      void paint(Number(node.dataset.page));
    } else visiblePages.delete(Number(node.dataset.page));
  }
  measureActivePage();
}, { root: pages, threshold: [0, .15, .35, .65] });

async function api(route, options) {
  const response = await fetch(route, options);
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
  return response.json();
}

const post = (route, data, options) => api(route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), ...options,
});

function showStatus(message, failed = false) {
  revision.textContent = message;
  revision.classList.toggle('error', failed);
}

function tab(name) {
  activeTab = name;
  source.hidden = name !== 'source';
  templateCode.hidden = name !== 'template';
  byId('source-tab').setAttribute('aria-pressed', String(!source.hidden));
  byId('template-tab').setAttribute('aria-pressed', String(!templateCode.hidden));
  updateLocateButton();
}

function queueEdit() {
  if (!session) return;
  const submitted = ++sequence;
  exportButton.disabled = true;
  locateButton.disabled = true;
  origins.replaceChildren();
  showStatus('正在提交修改' + (display ? ' · 页面版本 ' + display.revision : ''));
  clearTimeout(timer);
  const input = {
    sequence: submitted, source: source.value, filename, template: template.value,
    templateText: edits.get(template.value),
    params: Object.fromEntries(fields.map((key) => [key, byId(key).value])),
  };
  timer = setTimeout(async () => {
    try { await post(session + '/edit', input); }
    catch (error) { if (submitted === sequence) showStatus(error.message, true); }
  }, 30);
}

async function poll() {
  if (!session) return;
  const requestSession = session;
  try {
    const query = display ? '?display=' + display.revision : '';
    const received = await api(requestSession + '/state' + query);
    if (session !== requestSession || received.sequence !== sequence) return;
    state = received;

    const title = '版本 ' + state.revision + ' · ' + statusLabels[state.status];
    const showing = state.display?.revision ?? display?.revision;
    showStatus(title + (showing && showing !== state.revision ? ' · 页面版本 ' + showing : ''), state.status === 'error');
    if (state.display) {
      applyDisplay(state.display);
      if (!edits.has(template.value)) void refreshTemplateSource(requestSession, state.display);
    }
    exportButton.disabled = !(display && state.revision === display.revision && ['success', 'warning'].includes(state.status));
    updateLocateButton();
    const list = byId('messages');
    list.replaceChildren(...state.diagnostics.map((diagnostic) => {
      const item = document.createElement('li');
      item.textContent = diagnostic.code + ' · ' + (diagnostic.message ?? diagnostic.detail ?? diagnostic.prop ?? '');
      return item;
    }));
    if (state.status === 'error') byId('diagnostics').open = true;
  } catch (error) { if (session === requestSession) showStatus(error.message, true); }
  finally { if (session === requestSession) poller = setTimeout(poll, 300); }
}

async function refreshTemplateSource(requestSession, value) {
  const name = value.manifest.template;
  const snapshot = await api(requestSession + '/snapshot?revision=' + value.revision).catch(() => null);
  if (!snapshot || requestSession !== session || display?.revision !== value.revision ||
      template.value !== name || edits.has(name)) return;
  info.templates[name + '.at'] = snapshot.templateText;
  const normalized = snapshot.templateText.replace(/\r\n?/g, '\n');
  if (templateCode.value !== normalized) templateCode.value = normalized;
}

function applyDisplay(value) {
  display = value;
  generation++;
  selectedKey = undefined;
  origins.replaceChildren();
  for (const [number, row] of rows) {
    if (number <= value.pages.length) continue;
    viewport.unobserve(row.element);
    if (row.blob) URL.revokeObjectURL(row.blob);
    row.element.remove();
    rows.delete(number);
    visiblePages.delete(number);
  }
  const anchorsByPage = Map.groupBy(value.origins, (anchor) => anchor.page);
  for (const page of value.pages) {
    const row = rows.get(page.number) ?? createPage(page.number);
    row.sheet.style.setProperty('--pt-width', page.width);
    row.sheet.style.setProperty('--pt-height', page.height);
    row.label.textContent = '第 ' + page.number + ' 页 · 正在更新';
    row.text.textContent = page.text;
    row.text.hidden = !textVisible;
    row.anchors.replaceChildren();
    row.positions = anchorsByPage.get(page.number) ?? [];
    row.generation = 0;
  }
  for (const number of visiblePages) void paint(number);
  if (!visiblePages.size) void paint(1);
  measureActivePage();
  byId('inspect').textContent = JSON.stringify({
    耗时毫秒: value.timings, 字体: value.manifest.fontsUsed, 资源清单: value.manifestHash,
    样式: value.styles,
  }, null, 2);
}

function createPage(number) {
  const element = Object.assign(document.createElement('article'), { className: 'page' });
  element.dataset.page = String(number);
  const label = document.createElement('header');
  const sheet = Object.assign(document.createElement('div'), { className: 'sheet' });
  const image = Object.assign(document.createElement('img'), { alt: '第 ' + number + ' 页的排版图像' });
  image.hidden = true;
  const anchors = document.createElement('div');
  const text = Object.assign(document.createElement('div'), { className: 'page-text' });
  sheet.append(image, anchors);
  element.append(label, sheet, text);
  pages.append(element);
  viewport.observe(element);
  const row = { element, label, sheet, image, anchors, text, positions: [] };
  rows.set(number, row);
  return row;
}

async function paint(number) {
  const row = rows.get(number);
  if (!row || !session || row.generation === generation || row.request === generation) return;
  const wanted = generation;
  row.request = wanted;
  const requestedRevision = display.revision;
  try {
    const response = await fetch(session + '/page/' + number + '?revision=' + requestedRevision, {
      headers: row.etag ? { 'If-None-Match': row.etag } : {},
    });
    if (!response.ok && response.status !== 304) return;
    const blob = response.status !== 304 ? await response.blob() : null;
    if (wanted !== generation) return;
    if (blob) {
      if (row.blob) URL.revokeObjectURL(row.blob);
      row.blob = URL.createObjectURL(blob);
      row.image.src = row.blob;
      row.image.hidden = false;
      row.etag = response.headers.get('ETag');
      await row.image.decode();
    }
    if (wanted !== generation) return;
    const page = display.pages[number - 1];
    row.anchors.replaceChildren(...row.positions.map((target) => {
      const button = document.createElement('button');
      button.className = 'anchor' + (selectedKey === target.key ? ' selected' : '');
      button.dataset.anchor = target.key;
      button.type = 'button';
      button.title = target.occurrence + ' · ' + (target.origin.kind === 'source' ? '正文' : '模板来源');
      button.setAttribute('aria-label', '定位 ' + button.title);
      button.style.left = (100 * target.x / page.width) + '%';
      button.style.top = (100 * target.y / page.height) + '%';
      button.addEventListener('click', () => { void showOrigin(target, requestedRevision); });
      return button;
    }));
    row.label.textContent = '第 ' + number + ' 页';
    row.generation = wanted;
  } catch (error) { if (wanted === generation) showStatus(error.message, true); }
  finally { if (row.request === wanted) row.request = undefined; }
}

function measureActivePage() {
  if (!display) { byId('page-summary').textContent = '—'; return; }
  const top = pages.getBoundingClientRect().top;
  const bottom = pages.getBoundingClientRect().bottom;
  let most = -1;
  for (const [number, row] of rows) {
    const bounds = row.element.getBoundingClientRect();
    const height = Math.min(bounds.bottom, bottom) - Math.max(bounds.top, top);
    if (height > most && height > 0) {
      most = height;
      activePage = number;
    }
  }
  byId('page-summary').textContent = activePage + ' / ' + display.pages.length;
}

function gotoPage(number) {
  const row = rows.get(number);
  if (!row) return;
  row.element.scrollIntoView({ block: 'start' });
  activePage = number;
  byId('page-summary').textContent = number + ' / ' + display.pages.length;
  void paint(number);
}

function selectionFor(textarea, origin, original = textarea.value) {
  const offset = (index) => original.slice(0, index).replace(/\r\n?/g, '\n').length;
  textarea.focus();
  textarea.setSelectionRange(offset(origin.start.utf16), offset(origin.end.utf16));
  textarea.scrollTop = Math.max(0, (origin.line - 2) * 20);
}

async function showOrigin(target, wanted) {
  if (!display || wanted !== display.revision) return;
  const snapshot = await api(session + '/snapshot?revision=' + wanted).catch(() => null);
  if (!snapshot || wanted !== display?.revision) return;
  const isSource = target.origin.kind === 'source';
  const field = isSource ? source : templateCode;
  const original = isSource ? snapshot.source : snapshot.templateText;
  const compatible = isSource ? filename === snapshot.filename : template.value === snapshot.template;
  if (compatible && field.value === original.replace(/\r\n?/g, '\n')) {
    tab(isSource ? 'source' : 'template');
    selectionFor(field, target.origin, original);
  } else {
    byId('snapshot-label').textContent = '版本 ' + wanted + ' · ' + target.origin.file + ' · 第 ' + target.origin.line + ' 行';
    const view = byId('snapshot-text');
    view.value = original;
    const dialog = byId('snapshot');
    if (!dialog.open) dialog.showModal();
    selectionFor(view, target.origin, original);
  }
  selectMarker(target.key);
  origins.textContent = target.occurrence + ' · 第 ' + target.origin.line + ' 行';
}

function selectMarker(key) {
  selectedKey = key;
  pages.querySelector('.anchor.selected')?.classList.remove('selected');
  // Keys contain only the layout emitter's numeric IDs and occurrence suffixes.
  pages.querySelector('[data-anchor="' + key + '"]')?.classList.add('selected');
}

function updateLocateButton() {
  locateButton.disabled = !display || !state || state.sequence !== sequence || state.revision !== display.revision;
}

async function locateFromEditor() {
  const wanted = display?.revision;
  if (!wanted) return;
  const snapshot = await api(session + '/snapshot?revision=' + wanted).catch(() => null);
  if (!snapshot || display?.revision !== wanted || locateButton.disabled) return;
  const field = activeTab === 'source' ? source : templateCode;
  const original = activeTab === 'source' ? snapshot.source : snapshot.templateText;
  if (field.value !== original.replace(/\r\n?/g, '\n')) return;
  // Convert the bound source positions to the browser editor's newline units.
  const normalize = (offset) => original.slice(0, offset).replace(/\r\n?/g, '\n').length;
  const start = field.selectionStart;
  const end = field.selectionEnd;
  const hits = display.origins.filter(({ origin }) => origin.kind === activeTab &&
    normalize(origin.start.utf16) <= end && normalize(origin.end.utf16) > start);
  if (!hits.length) { origins.textContent = '此处没有已排版的块。'; return; }
  const grouped = hits.filter((hit, i) => hits.findIndex((h) => h.occurrence === hit.occurrence && h.page === hit.page) === i);
  origins.replaceChildren(...grouped.map((hit) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = hit.occurrence + ' · 第 ' + hit.page + ' 页';
    button.addEventListener('click', () => { selectMarker(hit.key); gotoPage(hit.page); });
    return button;
  }));
  selectMarker(grouped[0].key);
  gotoPage(grouped[0].page);
}

async function openSession() {
  info = await post('session');
  session = info.id;
  sequence = 0;
  filename = info.filename;
  edits = new Map();
  source.value = info.source;
  byId('filename').textContent = filename;
  template.replaceChildren(...info.templateNames.map((name) =>
    new Option(templateLabels[name] ?? name, name)));
  templateCode.value = info.templates[template.value + '.at'];
  for (const id of fields) byId(id).value = '';
  close.textContent = '关闭会话';
  setInputs(true);
  tab('source');
  queueEdit();
  void poll();
}

function setInputs(enabled) {
  for (const id of ['open', 'refresh', 'source', 'template-code', 'template', ...fields]) byId(id).disabled = !enabled;
}

async function endSession() {
  const closed = session;
  session = undefined;
  clearTimeout(timer);
  clearTimeout(poller);
  generation++;
  display = null;
  state = null;
  for (const row of rows.values()) if (row.blob) URL.revokeObjectURL(row.blob);
  viewport.disconnect();
  rows.clear();
  visiblePages.clear();
  pages.replaceChildren();
  origins.replaceChildren();
  byId('messages').replaceChildren();
  byId('inspect').replaceChildren();
  byId('filename').replaceChildren();
  source.value = '';
  templateCode.value = '';
  setInputs(false);
  exportButton.disabled = true;
  locateButton.disabled = true;
  measureActivePage();
  if (closed) await post(closed + '/close');
  close.textContent = '重新打开';
  showStatus('会话已关闭');
  activePage = 1;
}

byId('source-tab').addEventListener('click', () => tab('source'));
byId('template-tab').addEventListener('click', () => tab('template'));
byId('before').addEventListener('click', () => gotoPage(activePage - 1));
byId('next').addEventListener('click', () => gotoPage(activePage + 1));
byId('zoom').addEventListener('change', (event) => {
  pages.style.setProperty('--zoom', event.target.value);
  gotoPage(activePage);
});
pages.addEventListener('scroll', measureActivePage, { passive: true });
byId('text-toggle').addEventListener('click', (event) => {
  textVisible = !textVisible;
  event.target.setAttribute('aria-pressed', String(textVisible));
  for (const row of rows.values()) row.text.hidden = !textVisible;
});
byId('open').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  const openSessionId = session;
  const content = await file.text();
  if (!session || openSessionId !== session) return;
  filename = file.name;
  byId('filename').textContent = filename;
  source.value = content;
  tab('source');
  queueEdit();
});
source.addEventListener('input', queueEdit);
templateCode.addEventListener('input', () => { edits.set(template.value, templateCode.value); queueEdit(); });
template.addEventListener('change', () => {
  templateCode.value = edits.get(template.value) ?? info.templates[template.value + '.at'];
  queueEdit();
});
for (const id of fields) byId(id).addEventListener('input', queueEdit);
byId('refresh').addEventListener('click', queueEdit);
locateButton.addEventListener('click', locateFromEditor);
exportButton.addEventListener('click', () => {
  if (!exportButton.disabled) location.assign(session + '/export?revision=' + display.revision);
});
close.addEventListener('click', async () => {
  close.disabled = true;
  try { await (session ? endSession() : openSession()); }
  catch (error) { showStatus(error.message, true); }
  finally { close.disabled = false; }
});
window.addEventListener('pagehide', () => {
  if (session) navigator.sendBeacon(session + '/close');
});
setInputs(false);
void openSession().catch((error) => showStatus(error.message, true));
