// PLAN-086: validate the checked, data-only LayoutExpr before serializing the
// admitted operations to contextual Typst. This host never executes Auto.
const MAX_CALLBACKS = 64;
const MAX_PLACEMENTS = 128;
const MAX_NODES = 4096;
const MAX_DEPTH = 64;
// Bound the worst-case UTF-8 output of each expression, including repeated
// references to strings stored in locals, before Typst builds any of them.
const MAX_TEXT_BYTES = 4096;
const I32_MIN = -2147483648;
const I32_MAX = 2147483647;
const ARITH = new Map([['add_i32', '+'], ['sub_i32', '-'], ['mul_i32', '*']]);
const COMPARE = new Map([['lt_i32', '<'], ['le_i32', '<='], ['gt_i32', '>'], ['ge_i32', '>=']]);
const SUPPORTED = 'plain paragraph slots; static heading targets; no width or measure in footers; article/book views';

function invalid(path, message) {
  throw Object.assign(new Error(`publication IR invalid at ${path}: ${message}`), {
    code: 'E_IR_SCHEMA', details: { path, message },
  });
}

function unsupported(path, range, message) {
  throw Object.assign(new Error(`deferred layout unsupported at ${path}: ${message}`), {
    code: 'E_LAYOUT_CALLBACK_UNSUPPORTED',
    details: { stage: 'layout-publication', path, range, reason: message, supported: SUPPORTED },
  });
}

function record(value, keys, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    invalid(path, `expected object with fields ${keys.join(', ')}`);
  }
}

function integer(value, min, max, path) {
  if (!Number.isInteger(value) || value < min || value > max) invalid(path, `expected integer ${min}..${max}`);
}

function string(value, path, max = MAX_TEXT_BYTES, empty = true) {
  if (typeof value !== 'string' || (!empty && value.length === 0) || Buffer.byteLength(value) > max) {
    invalid(path, `expected ${empty ? '' : 'nonempty '}UTF-8 text up to ${max} bytes`);
  }
}

function sourceRange(value, path) {
  record(value, ['file', 'start', 'end'], path);
  string(value.file, `${path}.file`, 4096, false);
  integer(value.start, 0, I32_MAX, `${path}.start`);
  integer(value.end, value.start, I32_MAX, `${path}.end`);
}

function boundedArray(value, min, max, path) {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(path, `expected array of ${min}..${max} items`);
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) invalid(`${path}[${i}]`, 'missing item');
}

function type(kind, bytes = 0) { return { kind, bytes }; }

function checkExpr(expr, path, budget, facts, locals = new Map(), depth = 0) {
  if (depth >= MAX_DEPTH || ++budget.nodes > MAX_NODES) invalid(path, 'LayoutExpr expansion budget exceeded');
  if (!Array.isArray(expr) || typeof expr[0] !== 'string') invalid(path, 'expected tagged LayoutExpr array');
  const arity = (length) => {
    if (expr.length !== length) invalid(path, `expected ${length - 1} arguments for ${expr[0]}`);
    for (let i = 1; i < length; i++) if (!Object.hasOwn(expr, i)) invalid(`${path}[${i}]`, 'missing argument');
  };
  const child = (i, expected, env = locals) => {
    const info = checkExpr(expr[i], `${path}[${i}]`, budget, facts, env, depth + 1);
    if (expected && info.kind !== expected) invalid(`${path}[${i}]`, `expected ${expected}, got ${info.kind}`);
    return info;
  };
  switch (expr[0]) {
    case 'int': arity(2); integer(expr[1], I32_MIN, I32_MAX, path); return type('int');
    case 'bool': arity(2); if (typeof expr[1] !== 'boolean') invalid(path, 'expected boolean'); return type('bool');
    case 'str':
      arity(2); string(expr[1], path);
      budget.bytes += Buffer.byteLength(expr[1]);
      if (budget.bytes > MAX_TEXT_BYTES * 8) invalid(path, 'LayoutExpr literal budget exceeded');
      return type('str', Buffer.byteLength(expr[1]));
    case 'content': arity(2); return type('content', child(1, 'str').bytes);
    case 'display': arity(2); child(1, 'int'); return type('str', 11);
    case 'concat': {
      arity(3);
      const lhs = child(1, 'str');
      const rhs = child(2, 'str');
      if (lhs.bytes + rhs.bytes > MAX_TEXT_BYTES) invalid(path, 'LayoutExpr text expansion budget exceeded');
      return type('str', lhs.bytes + rhs.bytes);
    }
    case 'local':
      arity(2); integer(expr[1], 0, I32_MAX, path);
      if (!locals.has(expr[1])) invalid(path, 'unbound LayoutExpr local');
      return locals.get(expr[1]);
    case 'let': {
      arity(4); integer(expr[1], 0, I32_MAX, path);
      const value = child(2);
      return child(3, undefined, new Map(locals).set(expr[1], value));
    }
    case 'if': {
      arity(4); child(1, 'bool');
      const yes = child(2);
      const no = child(3, yes.kind);
      return type(yes.kind, Math.max(yes.bytes, no.bytes));
    }
    case 'binary': {
      arity(4);
      const op = expr[1];
      if (ARITH.has(op) || COMPARE.has(op)) {
        child(2, 'int'); child(3, 'int'); return type(ARITH.has(op) ? 'int' : 'bool');
      }
      if (op === 'eq' || op === 'ne') {
        const lhs = child(2);
        if (lhs.kind === 'content') invalid(path, 'equality is only admitted for scalar values');
        child(3, lhs.kind);
        return type('bool');
      }
      invalid(path, 'unknown LayoutExpr binary operator');
      break;
    }
    case 'not': arity(2); child(1, 'bool'); return type('bool');
    case 'and': case 'or': arity(3); child(1, 'bool'); child(2, 'bool'); return type('bool');
    case 'width': arity(1); facts.width = true; return type('int');
    case 'page': case 'total': arity(1); return type('int');
    case 'measure': arity(2); facts.width = true; child(1, 'content'); return type('int');
    case 'heading_page': case 'heading_number':
      arity(2); string(expr[1], path, 4096, false); facts.headings.add(expr[1]); return type('int');
    default: invalid(path, 'unknown LayoutExpr operation');
  }
}

export function validateDeferredLayout(pub) {
  if (!Object.hasOwn(pub, 'layout')) return null;
  const layout = pub.layout;
  record(layout, ['version', 'callbacks', 'placements', 'footer'], '$.layout');
  if (layout.version !== 1) invalid('$.layout.version', 'expected 1');
  boundedArray(layout.callbacks, 1, MAX_CALLBACKS, '$.layout.callbacks');
  boundedArray(layout.placements, 0, MAX_PLACEMENTS, '$.layout.placements');
  if (!layout.placements.length && layout.footer === null) invalid('$.layout', 'layout must have at least one slot');

  const budget = { nodes: 0, bytes: 0 };
  const facts = layout.callbacks.map((expr, idx) => {
    const path = `$.layout.callbacks[${idx}]`;
    const result = { width: false, headings: new Set() };
    if (checkExpr(expr, path, budget, result).kind !== 'content') invalid(path, 'callback must return Content');
    return result;
  });
  const targets = new Map();
  const headingsByOcc = new Map();
  for (const block of pub.content) {
    const matches = targets.get(block.id);
    if (matches) matches.push(block);
    else targets.set(block.id, [block]);
    if (block.kind === 'heading') headingsByOcc.set(block.occ, headingsByOcc.size + 1);
  }
  const entries = new Map();
  for (const entry of pub.presentation) {
    if (entries.has(entry.occurrence_id)) entries.set(entry.occurrence_id, null);
    else entries.set(entry.occurrence_id, entry);
  }
  const staticTarget = (id, kind, path, range) => {
    const matches = targets.get(id);
    if (matches?.length !== 1 || matches[0].kind !== kind) {
      unsupported(path, range, `expected one semantic ${kind} for target ${JSON.stringify(id)}`);
    }
    const target = matches[0];
    const entry = entries.get(target.occ);
    if (!entry || entry.role !== kind || entry.blocks.length !== 1 || entry.blocks[0].kind !== kind) {
      unsupported(path, range, `target ${JSON.stringify(id)} does not emit one ${kind} in its presentation`);
    }
    return target;
  };
  const headings = new Map();
  const placements = new Map();
  const used = new Set();
  const checkSlot = (slot, path, footer) => {
    record(slot, footer ? ['callback', 'range'] : ['target', 'width', 'callback', 'range'], path);
    sourceRange(slot.range, `${path}.range`);
    integer(slot.callback, 0, layout.callbacks.length - 1, `${path}.callback`);
    used.add(slot.callback);
    if (!['article', 'book'].includes(pub.view) || pub.template === 'news' || pub.page.h1_span_columns) {
      unsupported(path, slot.range, `deferred layout cannot be placed in view ${pub.view}`);
    }
    const uses = facts[slot.callback];
    if (footer && uses.width) unsupported(path, slot.range, 'footer callback uses width or measure');
    for (const id of uses.headings) {
      if (headings.has(id)) continue;
      const target = staticTarget(id, 'heading', path, slot.range);
      headings.set(id, { occurrence: target.occ, number: headingsByOcc.get(target.occ) });
    }
  };
  for (let i = 0; i < layout.placements.length; i++) {
    const slot = layout.placements[i];
    const path = `$.layout.placements[${i}]`;
    checkSlot(slot, path, false);
    string(slot.target, `${path}.target`, 4096, false);
    integer(slot.width, 1, 1000, `${path}.width`);
    const target = staticTarget(slot.target, 'paragraph', path, slot.range);
    const rows = placements.get(target.occ) ?? [];
    rows.push({ ...slot, index: i });
    placements.set(target.occ, rows);
  }
  if (layout.footer !== null) checkSlot(layout.footer, '$.layout.footer', true);
  if (used.size !== layout.callbacks.length) invalid('$.layout.callbacks', 'unreferenced callback definition');
  return { callbacks: layout.callbacks, placements, headings, footer: layout.footer };
}

export function serializeDeferredLayout(layout, quote, headingLabel) {
  if (!layout) return null;
  const local = (id) => `ad-local-${id}`;
  const cb = (id) => `ad-callback-${id}`;
  const dimension = (length) => `calc.floor(${length}.pt())`;
  const emit = (expr) => {
    const [tag, a, b, c] = expr;
    switch (tag) {
      case 'int': case 'bool': return String(a);
      case 'str': return quote(a);
      case 'content': return emit(a); // Content in this slice is plain text, never Typst source.
      case 'display': return `str(${emit(a)})`;
      case 'concat': return `(${emit(a)} + ${emit(b)})`;
      case 'local': return local(a);
      case 'let': return `{ let ${local(a)} = ${emit(b)}; ${emit(c)} }`;
      case 'if': return `(if ${emit(a)} { ${emit(b)} } else { ${emit(c)} })`;
      case 'binary': {
        const op = ARITH.get(a) ?? COMPARE.get(a) ?? (a === 'eq' ? '==' : '!=');
        const result = `(${emit(b)} ${op} ${emit(c)})`;
        return ARITH.has(a) ? `ad-i32(${result})` : result;
      }
      case 'not': return `(not ${emit(a)})`;
      case 'and': case 'or': return `(${emit(a)} ${tag} ${emit(b)})`;
      case 'width': return dimension('ad-width');
      case 'page': return 'counter(page).get().first()';
      case 'total': return 'counter(page).final().first()';
      case 'measure': return dimension(`measure(width: ad-width, text(${emit(a)})).height`);
      case 'heading_page': return `ad-heading-page(label(${quote(headingLabel(layout.headings.get(a).occurrence))}))`;
      case 'heading_number': return String(layout.headings.get(a).number);
      default: throw new Error(`Unexpected validated LayoutExpr ${tag}`);
    }
  };
  return {
    definitions: [
      `#let ad-i32(value) = if value < ${I32_MIN} or value > ${I32_MAX} { panic("PLAN-086 i32 arithmetic overflow") } else { value }`,
      // The selected heading is checked before emission; it may not be in the
      // introspection index yet on Typst's first pass.
      '#let ad-heading-page(target) = { let hit = query(target).at(0, default: none); if hit == none { here().page() } else { counter(page).at(hit.location()).first() } }',
      ...layout.callbacks.map((expr, idx) => `#let ${cb(idx)}(ad-width) = ${emit(expr)}`),
    ],
    footer: layout.footer && `context { let ad-value = ${cb(layout.footer.callback)}(none); [#metadata((kind: "footer", page: counter(page).get().first(), total: counter(page).final().first(), text: ad-value)) <autodown-deferred>#align(center, text(ad-value))] }`,
    body(occurrence, textArgs, parArgs) {
      const styles = `${textArgs.length ? `#set text(${textArgs.join(', ')}); ` : ''}${parArgs.length ? `#set par(${parArgs.join(', ')}); ` : ''}`;
      // The outer region may be a column. Clamp to that region, then let the
      // inner layout read its own actual width under the occurrence's styles.
      return (layout.placements.get(occurrence) ?? []).map((slot) => {
        const width = dimension('size.width');
        const proof = `#metadata((kind: "body", placement: ${slot.index}, target: ${quote(slot.target)}, occurrence: ${quote(occurrence)}, width: ${width}, text: ad-value)) <autodown-deferred>`;
        const display = `#layout(size => { let ad-value = ${cb(slot.callback)}(size.width); [${proof}#text(ad-value)] })`;
        return `#layout(available => block(width: calc.min(${slot.width}pt, available.width), breakable: false)[${styles}${display}])`;
      });
    },
  };
}
