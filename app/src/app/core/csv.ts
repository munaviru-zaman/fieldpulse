// Shared CSV import helpers. Pure functions, so they are easy to test.

export interface ImportProblem {
  /** Line number in the file, counting the header as line 1. */
  line: number;
  message: string;
}

export interface ImportPlan<T> {
  rows: T[];
  problems: ImportProblem[];
  /** Columns we could not use, so the user knows they were ignored. */
  ignoredColumns: string[];
}

export const MAX_IMPORT_ROWS = 5000;

/** Reads one cell of the current row by field name; empty cells come back as null. */
export type CellReader<F extends string> = (field: F) => string | null;

const key = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Parses CSV text (RFC 4180 quoting; comma or semicolon separated) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // Excel adds a byte-order mark
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Matches the header to known fields (by alias), then validates each row with `read`,
 * which returns the row to import or the reason it cannot be imported.
 */
export function planRows<F extends string, T>(
  cells: string[][],
  aliases: Record<F, string[]>,
  read: (get: CellReader<F>) => T | string,
): ImportPlan<T> {
  const [header, ...body] = cells;
  if (!header) return { rows: [], problems: [{ line: 1, message: 'The file is empty.' }], ignoredColumns: [] };

  const fields = Object.keys(aliases) as F[];
  const columns = new Map<F, number>();
  const ignoredColumns: string[] = [];
  header.forEach((h, idx) => {
    const k = key(h);
    const field = fields.find((f) => aliases[f].includes(k));
    if (field && !columns.has(field)) columns.set(field, idx);
    else if (h.trim()) ignoredColumns.push(h.trim());
  });

  if (!columns.has('name' as F)) {
    return {
      rows: [],
      problems: [{ line: 1, message: 'No "Name" column found. Download the template to see the expected columns.' }],
      ignoredColumns,
    };
  }
  if (body.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      problems: [
        { line: 1, message: `The file has ${body.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.` },
      ],
      ignoredColumns,
    };
  }

  const rows: T[] = [];
  const problems: ImportProblem[] = [];
  for (const [idx, cellsOfRow] of body.entries()) {
    const get: CellReader<F> = (f) => {
      const col = columns.get(f);
      const v = col === undefined ? '' : (cellsOfRow[col] ?? '').trim();
      return v === '' ? null : v;
    };
    const row = read(get);
    if (typeof row === 'string') problems.push({ line: idx + 2, message: row });
    else rows.push(row);
  }
  return { rows, problems, ignoredColumns };
}

/** Checks every field with a length limit; returns the first problem or null. */
export function tooLong<F extends string>(
  get: CellReader<F>,
  limits: Partial<Record<F, [string, number]>>,
): string | null {
  for (const [f, [label, max]] of Object.entries(limits) as [F, [string, number]][]) {
    const v = get(f);
    if (v && v.length > max) return `${label} is longer than ${max} characters.`;
  }
  return null;
}

/** Parses numbers as people type them in spreadsheets: "1,250.50", "₹ 99", "18%". */
export function parseAmount(text: string | null): number | null | 'invalid' {
  if (text === null) return null;
  const cleaned = text.replace(/[₹,%\s]|rs\.?/gi, '');
  if (cleaned === '' || !/^-?\d*\.?\d+$/.test(cleaned)) return 'invalid';
  return Number(cleaned);
}
