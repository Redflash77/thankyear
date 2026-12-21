// Reads the first visible worksheet of an Excel .xlsx / .xlsm workbook, entirely in the browser.
// An .xlsx file is a ZIP archive of XML files. This module reads the ZIP directory, inflates the
// few parts it needs with the browser's built-in DecompressionStream, and pulls cell values out
// of the XML. Nothing is uploaded and no library is loaded from the network.
//
// Returns { rows, lines, sheetName, sheetCount } in the same shape parseCSV() gives
// (lines = the Excel row number of each row), or { error: kind } where kind is one of
// 'corrupt', 'unsupported', 'toobig', 'nosheet', 'rows', 'columns', 'cell'.

import { excelSerialToISO } from './parse.js';

const MAX_UNZIPPED_BYTES = 80 * 1024 * 1024; // total inflated XML we are willing to read

class XlsxError extends Error {
  constructor(kind, line) {
    super(kind);
    this.kind = kind;
    this.line = line;
  }
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;

/** True when the bytes start with a ZIP local file header ("PK\3\4"). */
export function isZip(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Map of entry name -> { method, csize, local } from the ZIP central directory. */
export function listZipEntries(bytes) {
  const min = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= min; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new XlsxError('corrupt');
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new XlsxError('corrupt');
    const method = u16(bytes, p + 10);
    const csize = u32(bytes, p + 20);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    if (csize === 0xffffffff || local === 0xffffffff) throw new XlsxError('unsupported'); // ZIP64
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, csize, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function canInflate() {
  try {
    new DecompressionStream('deflate-raw'); // Chrome 103+, Safari 16.4+, Firefox 113+
    return true;
  } catch {
    return false;
  }
}

async function inflateRaw(data, budget) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    budget.left -= value.length;
    if (budget.left < 0) {
      await reader.cancel().catch(() => {});
      throw new XlsxError('toobig');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

async function readEntryText(bytes, entries, name, budget) {
  const e = entries.get(name);
  if (!e) return null;
  const p = e.local;
  if (p + 30 > bytes.length || u32(bytes, p) !== 0x04034b50) throw new XlsxError('corrupt');
  const start = p + 30 + u16(bytes, p + 26) + u16(bytes, p + 28);
  const data = bytes.subarray(start, start + e.csize);
  if (data.length !== e.csize) throw new XlsxError('corrupt');
  let raw;
  if (e.method === 0) {
    budget.left -= data.length;
    if (budget.left < 0) throw new XlsxError('toobig');
    raw = data;
  } else if (e.method === 8) {
    try {
      raw = await inflateRaw(data, budget);
    } catch (err) {
      if (err instanceof XlsxError) throw err;
      throw new XlsxError('corrupt');
    }
  } else {
    throw new XlsxError('unsupported');
  }
  return new TextDecoder('utf-8').decode(raw);
}

// ---------- XML helpers (regular expressions are enough for the machine-written XML in .xlsx) ----------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode XML entities and Excel's _xHHHH_ escapes. */
export function unescapeXml(s) {
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
      if (e[0] !== '#') return NAMED[e];
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '';
      }
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
}

function attr(tag, name) {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = re.exec(tag);
  return m ? unescapeXml(m[1] ?? m[2]) : null;
}

// <ns:tag attrs/> or <ns:tag attrs>inner</ns:tag>; group 1 = attributes, group 2 = inner XML.
const el = (tag) => new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:\\w+:)?${tag}>)`, 'g');

function textRuns(xml) {
  let s = '';
  const clean = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ''); // skip phonetic hints
  for (const m of clean.matchAll(el('t'))) s += unescapeXml(m[2] || '');
  return s;
}

export function parseSharedStrings(xml) {
  const out = [];
  for (const m of xml.matchAll(el('si'))) out.push(textRuns(m[2] || ''));
  return out;
}

// Built-in number formats that display dates (ECMA-376 18.8.30 and common locale ids).
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58]);

export function isDateFormatCode(code) {
  const c = code
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '');
  return /[dy]/i.test(c);
}

/** For each cell style index (s="n"), whether its number format shows a date. */
export function parseDateStyles(xml) {
  const custom = new Map();
  for (const m of xml.matchAll(/<(?:\w+:)?numFmt\b([^>]*?)\/?>/g)) {
    const id = attr(m[1], 'numFmtId');
    const code = attr(m[1], 'formatCode');
    if (id != null && code != null) custom.set(Number(id), code);
  }
  const block = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(xml);
  const dates = [];
  if (block) {
    for (const m of block[1].matchAll(/<(?:\w+:)?xf\b([^>]*?)\/?>/g)) {
      const id = Number(attr(m[1], 'numFmtId') || 0);
      dates.push(custom.has(id) ? isDateFormatCode(custom.get(id)) : BUILTIN_DATE_FORMATS.has(id));
    }
  }
  return dates;
}

/** "AB12" -> 27 (zero-based column index). */
export function columnIndex(ref) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.toUpperCase().charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function numberText(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  // Round away binary noise such as 25.100000000000001 without changing real values.
  return String(Number(n.toPrecision(15)));
}

export function parseSheet(xml, { shared = [], dateStyles = [], date1904 = false, maxRows = Infinity, maxColumns = Infinity, maxCellLength = Infinity } = {}) {
  const rows = [];
  const lines = [];
  let lastRow = 0;
  for (const rm of xml.matchAll(el('row'))) {
    const rAttr = attr(rm[1], 'r');
    const rowNum = rAttr ? Number(rAttr) : lastRow + 1;
    lastRow = rowNum;
    const cells = [];
    let next = 0;
    for (const cm of (rm[2] || '').matchAll(el('c'))) {
      const ref = attr(cm[1], 'r');
      const idx = ref ? columnIndex(ref) : next;
      if (idx < 0) continue;
      if (idx >= maxColumns) throw new XlsxError('columns', rowNum);
      next = idx + 1;
      const type = attr(cm[1], 't') || 'n';
      const style = Number(attr(cm[1], 's') || 0);
      const inner = cm[2] || '';
      const vm = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner);
      const v = vm ? unescapeXml(vm[1]) : '';
      let out = '';
      if (type === 's') out = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') out = textRuns(inner);
      else if (type === 'str') out = v;
      else if (type === 'b') out = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v;
      else if (type === 'e') out = '';
      else if (type === 'd') out = v.slice(0, 10);
      else if (v !== '') {
        const iso = dateStyles[style] ? excelSerialToISO(Number(v) + (date1904 ? 1462 : 0)) : null;
        out = iso || numberText(v);
      }
      if (out.length > maxCellLength) throw new XlsxError('cell', rowNum);
      cells[idx] = out;
    }
    const row = Array.from(cells, (x) => x ?? '');
    if (row.every((x) => x.trim() === '')) continue; // blank row, as the CSV parser skips blank lines
    rows.push(row);
    lines.push(rowNum);
    if (rows.length > maxRows) throw new XlsxError('rows', rowNum);
  }
  return { rows, lines };
}

function resolveTarget(target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ('xl/' + target).split('/');
  const out = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

/** Read an .xlsx / .xlsm workbook (Uint8Array or ArrayBuffer) into rows. */
export async function readXlsx(input, limits = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const budget = { left: limits.maxUnzippedBytes ?? MAX_UNZIPPED_BYTES };
  try {
    if (!isZip(bytes)) throw new XlsxError('corrupt');
    if (!canInflate()) throw new XlsxError('unsupported');
    const entries = listZipEntries(bytes);
    const workbook = await readEntryText(bytes, entries, 'xl/workbook.xml', budget);
    if (workbook == null) throw new XlsxError('nosheet');
    const rels = (await readEntryText(bytes, entries, 'xl/_rels/workbook.xml.rels', budget)) || '';
    const relTargets = new Map();
    let sharedPath = 'xl/sharedStrings.xml';
    let stylesPath = 'xl/styles.xml';
    for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)) {
      const id = attr(m[1], 'Id');
      const target = attr(m[1], 'Target');
      const type = attr(m[1], 'Type') || '';
      if (!id || !target) continue;
      relTargets.set(id, resolveTarget(target));
      if (/\/sharedStrings$/.test(type)) sharedPath = resolveTarget(target);
      if (/\/styles$/.test(type)) stylesPath = resolveTarget(target);
    }
    const sheets = [];
    for (const m of workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)) {
      const rid = /\s[\w]+:id\s*=\s*"([^"]*)"/.exec(m[1]);
      sheets.push({ name: attr(m[1], 'name') || 'Sheet1', state: attr(m[1], 'state') || 'visible', rid: rid ? rid[1] : null });
    }
    const visible = sheets.filter((s) => s.state === 'visible');
    const first = visible[0] || sheets[0];
    if (!first) throw new XlsxError('nosheet');
    const sheetPath = (first.rid && relTargets.get(first.rid)) || 'xl/worksheets/sheet1.xml';
    const sheetXml = await readEntryText(bytes, entries, sheetPath, budget);
    if (sheetXml == null) throw new XlsxError('nosheet');
    const sharedXml = await readEntryText(bytes, entries, sharedPath, budget);
    const stylesXml = await readEntryText(bytes, entries, stylesPath, budget);
    const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\sdate1904\s*=\s*"(1|true)"/.test(workbook);
    const { rows, lines } = parseSheet(sheetXml, {
      shared: sharedXml ? parseSharedStrings(sharedXml) : [],
      dateStyles: stylesXml ? parseDateStyles(stylesXml) : [],
      date1904,
      maxRows: limits.maxRows,
      maxColumns: limits.maxColumns,
      maxCellLength: limits.maxCellLength,
    });
    return { rows, lines, sheetName: first.name, sheetCount: visible.length || sheets.length };
  } catch (err) {
    if (err instanceof XlsxError) return { error: { kind: err.kind, line: err.line } };
    return { error: { kind: 'corrupt' } };
  }
}
