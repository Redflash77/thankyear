// RFC 4180 CSV parsing and writing, with the leniency real spreadsheet exports need:
// UTF-8 byte order mark, CRLF / LF / CR line endings, quoted fields containing
// delimiters, quotes ("") and newlines, and comma, semicolon, tab or pipe delimiters.

const CANDIDATES = [',', ';', '\t', '|'];

/** Count delimiter candidates outside quotes on the first few lines; pick the most consistent. */
export function detectDelimiter(text) {
  const counts = CANDIDATES.map(() => []);
  let line = CANDIDATES.map(() => 0);
  let inQuotes = false;
  let lines = 0;
  let lineHasContent = false;
  for (let i = 0; i < text.length && lines < 10; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') { i++; continue; }
      inQuotes = !inQuotes;
      lineHasContent = true;
      continue;
    }
    if (inQuotes) continue;
    if (c === '\n' || c === '\r') {
      if (lineHasContent) {
        line.forEach((n, k) => counts[k].push(n));
        lines++;
      }
      line = CANDIDATES.map(() => 0);
      lineHasContent = false;
      continue;
    }
    const k = CANDIDATES.indexOf(c);
    if (k >= 0) line[k]++;
    if (c.trim()) lineHasContent = true;
  }
  if (lineHasContent && lines < 10) line.forEach((n, k) => counts[k].push(n));

  let best = ',';
  let bestScore = 0;
  CANDIDATES.forEach((d, k) => {
    const c = counts[k];
    if (!c.length) return;
    const first = c[0];
    if (!first) return;
    // Score: how many lines share the header's count, weighted by that count.
    const consistent = c.filter((n) => n === first).length;
    const score = consistent * 1000 + first;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  });
  return best;
}

/**
 * Parse CSV text.
 * @param {{delimiter?: string, maxRows?: number, maxColumns?: number, maxCellLength?: number}} options
 *   Limits stop parsing early (so a huge or broken file can't freeze the page) and set `error`.
 * @returns {{rows: string[][], lines: number[], delimiter: string, error?: {kind: 'rows'|'columns'|'cell', line: number}}}
 *   rows: non-empty records; lines: 1-based source line where each record starts.
 */
export function parseCSV(input, options = {}) {
  let text = typeof input === 'string' ? input : String(input ?? '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const delimiter = options.delimiter || detectDelimiter(text);
  const maxRows = options.maxRows ?? Infinity;
  const maxColumns = options.maxColumns ?? Infinity;
  const maxCellLength = options.maxCellLength ?? Infinity;

  const rows = [];
  const lines = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let lineNo = 1;
  let rowStart = 1;
  const n = text.length;

  const endRow = () => {
    row.push(field);
    if (row.some((f) => f.trim() !== '')) {
      rows.push(row);
      lines.push(rowStart);
    }
    row = [];
    field = '';
  };

  const stop = (kind, line) => ({ rows, lines, delimiter, error: { kind, line } });

  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (field.length > maxCellLength) return stop('cell', rowStart);
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) lineNo++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field.trim() === '') {
      // Opening quote (leading spaces before it are dropped).
      field = '';
      inQuotes = true;
      continue;
    }
    if (c === delimiter) {
      row.push(field);
      field = '';
      if (row.length >= maxColumns) return stop('columns', rowStart);
      continue;
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      if (rows.length > maxRows) return stop('rows', rowStart);
      lineNo++;
      rowStart = lineNo;
      continue;
    }
    field += c;
  }
  if (field.length > maxCellLength) return stop('cell', rowStart);
  if (field !== '' || row.length) endRow();
  if (rows.length > maxRows) return stop('rows', rowStart);

  return { rows, lines, delimiter };
}

/** Escape one value for CSV output. Neutralizes spreadsheet formula injection. */
export function csvCell(value) {
  if (value == null) return '';
  let s = typeof value === 'number' ? String(value) : String(value);
  const isPlainNumber = /^-?\$?\d[\d,]*(\.\d+)?$/.test(s); // numbers and money like -$25.00 are safe
  if (!isPlainNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** Build CSV text (CRLF line endings, UTF-8 BOM so Excel opens accents correctly). */
export function toCSV(rows, { bom = true } = {}) {
  const body = rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return (bom ? '\ufeff' : '') + body;
}
