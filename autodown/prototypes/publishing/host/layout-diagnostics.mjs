// A native convergence warning is a failed layout, not an accepted PDF with
// a warning. Match the primary Typst diagnostic, never substrings of author
// text or its secondary explanation lines.
const convergence = /^document did not converge within (?:five|\d+) attempts\.?$/i;

export function typstDiagnostics(raw) {
  let warnings;
  if (Array.isArray(raw)) {
    warnings = raw.map((item) => typeof item === 'string' ? { message: item, diagnostic: item } : item);
  } else {
    const diagnostic = (raw ?? '').replace(/\x1b\[[0-9;]*m/g, '');
    const headers = [...diagnostic.matchAll(/^(warning|error|help):[\t ]+([^\r\n]+)/gm)];
    warnings = headers.flatMap((header, index) => header[1] === 'warning' ? [{
      message: header[2].trim(),
      diagnostic: diagnostic.slice(header.index, headers[index + 1]?.index).trimEnd(),
    }] : []);
  }
  return { warnings, nonconvergence: warnings.some(({ message }) => convergence.test(message.trim())) };
}

export function readDeferredEvidence(raw) {
  let rows;
  try { rows = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { /* reported below */ }
  const valid = Array.isArray(rows) && rows.length > 0 && rows.every((row) => row && typeof row.text === 'string' && (
    row.kind === 'body' && typeof row.target === 'string' && typeof row.occurrence === 'string' &&
      Number.isSafeInteger(row.placement) && row.placement >= 0 && Number.isSafeInteger(row.width) && row.width >= 0 ||
    row.kind === 'footer' && Number.isSafeInteger(row.page) && row.page > 0 &&
      Number.isSafeInteger(row.total) && row.total > 0
  ));
  if (!valid) throw Object.assign(new Error('Invalid Typst deferred layout evidence'), {
    code: 'E_LAYOUT_EVIDENCE', details: { raw },
  });
  return rows;
}

export function layoutNonconvergence(details) {
  return Object.assign(new Error('Typst document did not converge'), {
    code: 'E_LAYOUT_NONCONVERGENCE', details,
  });
}
