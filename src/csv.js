const HEADER_ALIASES = Object.freeze({
  id: ['id', 'bin_id', 'code', 'bin'],
  title: ['title', 'name', 'label'],
  location: ['location', 'shelf', 'zone', 'room'],
  items: ['items', 'contents', 'description', 'notes'],
  qr: ['qr', 'url', 'payload'],
  copies: ['copies'],
});

const ALIAS_TO_FIELD = new Map();
for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) {
    ALIAS_TO_FIELD.set(alias, canonical);
  }
}

/**
 * Decode string/Uint8Array input and strip a leading UTF-8 BOM if present.
 * @param {string | Uint8Array} input
 * @returns {string}
 */
function normalizeInput(input) {
  let text;
  if (typeof input === 'string') {
    text = input;
  } else if (input instanceof Uint8Array) {
    text = new TextDecoder('utf-8').decode(input);
  } else {
    throw new TypeError('CSV input must be a string or Uint8Array');
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Zero-dependency RFC-4180 CSV parser.
 * Supports UTF-8 BOM, CRLF/LF/CR line endings, quoted fields with `""` escapes,
 * embedded commas/newlines inside quotes, and skips empty lines cleanly.
 *
 * @param {string | Uint8Array} input
 * @returns {string[][]}
 */
export function parseCsvRows(input) {
  const text = normalizeInput(input);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStartedWithQuote = false;
  let justClosedQuote = false;

  const flushRow = () => {
    row.push(field);
    field = '';
    const isBlankRow =
      row.every((cell) => cell.trim() === '') &&
      !(row.length === 1 && fieldStartedWithQuote);
    if (!isBlankRow) {
      rows.push(row);
    }
    row = [];
    fieldStartedWithQuote = false;
    justClosedQuote = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        row.push(field);
        field = '';
        fieldStartedWithQuote = false;
        justClosedQuote = false;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') {
          i += 1;
        }
        flushRow();
        continue;
      }
      if (ch === ' ' || ch === '\t') {
        continue;
      }
      throw new Error(`Invalid character "${ch}" after closing quote in CSV`);
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      fieldStartedWithQuote = true;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      fieldStartedWithQuote = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      flushRow();
      continue;
    }

    field += ch;
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unterminated quoted field');
  }

  if (field.length > 0 || row.length > 0 || fieldStartedWithQuote) {
    flushRow();
  }

  return rows;
}

/**
 * Map a raw CSV header name to a canonical field name, or null if unknown.
 * @param {string} rawHeader
 * @returns {string | null}
 */
function resolveHeader(rawHeader) {
  const normalized = rawHeader.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIAS_TO_FIELD.get(normalized) ?? null;
}

/**
 * Parse a bin label CSV into normalized BinRecord objects.
 *
 * Required columns: at least `id` (or alias) or `title` (or alias).
 * Each row must provide a non-empty `id` or `title`.
 *
 * @param {string | Uint8Array} input
 * @returns {Array<{ id: string, title: string, location: string, items: string, qr: string, copies: number }>}
 */
export function parseBinsCsv(input) {
  const rows = parseCsvRows(input);
  if (rows.length === 0) {
    throw new Error('CSV is empty: expected a header row and at least one bin row');
  }

  const headerRow = rows[0];
  const columnMap = {};
  for (let colIndex = 0; colIndex < headerRow.length; colIndex += 1) {
    const fieldName = resolveHeader(headerRow[colIndex]);
    if (fieldName && columnMap[fieldName] === undefined) {
      columnMap[fieldName] = colIndex;
    }
  }

  if (columnMap.id === undefined && columnMap.title === undefined) {
    throw new Error(
      'CSV header must include an "id" (aliases: bin_id, code, bin) or "title" (aliases: name, label) column'
    );
  }

  if (rows.length < 2) {
    throw new Error('CSV contains only a header row and no bin records');
  }

  const bins = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex];
    const readCell = (fieldName) => {
      const idx = columnMap[fieldName];
      if (idx === undefined || idx >= cells.length) {
        return '';
      }
      return cells[idx].trim();
    };

    const id = readCell('id');
    const title = readCell('title');
    const location = readCell('location');
    const items = readCell('items');
    const rawQr = readCell('qr');
    const rawCopies = readCell('copies');

    if (!id && !title) {
      throw new Error(`CSV row ${rowIndex + 1} is missing required "id" or "title"`);
    }

    let copies = 1;
    if (rawCopies !== '') {
      if (!/^\d+$/.test(rawCopies)) {
        throw new Error(
          `CSV row ${rowIndex + 1} has invalid "copies" value "${rawCopies}": expected a positive integer`
        );
      }
      copies = Number.parseInt(rawCopies, 10);
      if (copies < 1) {
        throw new Error(
          `CSV row ${rowIndex + 1} has invalid "copies" value "${rawCopies}": must be at least 1`
        );
      }
    }

    const qr = rawQr || id || title;

    bins.push({
      id,
      title,
      location,
      items,
      qr,
      copies,
    });
  }

  return bins;
}

/**
 * Expand bin records according to each record's `copies` count (default 1).
 * @param {Array<{ id?: string, title?: string, location?: string, items?: string, qr?: string, copies?: number }>} bins
 */
export function expandBinCopies(bins) {
  if (!Array.isArray(bins)) {
    throw new TypeError('bins must be an array');
  }

  const expanded = [];
  for (let i = 0; i < bins.length; i += 1) {
    const bin = bins[i];
    if (!bin || typeof bin !== 'object') {
      throw new TypeError(`Bin at index ${i} must be an object`);
    }

    const id = String(bin.id ?? '').trim();
    const title = String(bin.title ?? '').trim();
    const location = String(bin.location ?? '').trim();
    const items = String(bin.items ?? '').trim();
    const qr = String(bin.qr ?? '').trim() || id || title;

    if (!id && !title && !qr) {
      throw new Error(`Bin at index ${i} must define at least "id", "title", or "qr"`);
    }

    const copies = bin.copies === undefined ? 1 : bin.copies;
    if (!Number.isInteger(copies) || copies < 1) {
      throw new RangeError(`Bin at index ${i} has invalid copies value: ${copies}`);
    }

    for (let c = 0; c < copies; c += 1) {
      expanded.push({
        id,
        title,
        location,
        items,
        qr,
        copies: 1,
      });
    }
  }

  return expanded;
}
