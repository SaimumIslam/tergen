/** CSV / TSV files → rows, for the Table view (RFC 4180 quoting). */

export interface CsvTable {
  delimiter: string;
  /** First record; shown as the header. */
  header: string[];
  rows: string[][];
  /** 1-based source line each row starts on (quoted fields can span lines). */
  lines: number[];
  /** Widest record's field count. */
  columns: number;
  /** Rows whose field count differs from the header's. */
  ragged: number;
  /** A quote was still open at the end of the file. */
  unterminated: boolean;
}

const CANDIDATES = [",", "\t", ";", "|"];

/** Delimiter: tab for .tsv, else the candidate most consistent over the first lines. */
export function sniffDelimiter(text: string, path = ""): string {
  if (/\.tsv$/i.test(path)) return "\t";
  const sample = text.split(/\r?\n/, 20).filter((l) => l.trim());
  let best = ",";
  let bestScore = 0;
  for (const d of CANDIDATES) {
    const counts = sample.map((l) => l.split(d).length - 1);
    const first = counts[0] ?? 0;
    if (!first) continue;
    // Lines agreeing with the first, weighted by how many fields that gives.
    const score = counts.filter((c) => c === first).length * Math.min(first, 50);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

export function parseCsv(text: string, path = ""): CsvTable {
  const delimiter = sniffDelimiter(text, path);
  const records: string[][] = [];
  const starts: number[] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // skip a BOM

  const endRecord = () => {
    record.push(field);
    field = "";
    // Blank lines aren't rows.
    if (record.length > 1 || record[0] !== "") {
      records.push(record);
      starts.push(recordLine);
    }
    record = [];
  };

  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === "\n") line++;
        field += c;
      }
    } else if (c === '"' && field === "") {
      quoted = true;
    } else if (c === delimiter) {
      record.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      field += c;
    }
  }
  const unterminated = quoted;
  if (field !== "" || record.length) endRecord();

  const header = records[0] ?? [];
  const rows = records.slice(1);
  let columns = header.length;
  let ragged = 0;
  for (const r of rows) {
    if (r.length > columns) columns = r.length;
    if (r.length !== header.length) ragged++;
  }
  return { delimiter, header, rows, lines: starts.slice(1), columns, ragged, unterminated };
}

/** Numeric cells (right-aligned, sorted as numbers). */
export const isNumeric = (s: string): boolean =>
  /^\s*[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?\s*$/.test(s) && /\d/.test(s);

const toNumber = (s: string) => Number(s.replace(/,/g, ""));

/** Row indexes sorted by a column; numbers before text, blanks last. */
export function sortRows(rows: string[][], col: number, dir: 1 | -1): number[] {
  const idx = rows.map((_, i) => i);
  return idx.sort((a, b) => {
    const x = rows[a]?.[col] ?? "";
    const y = rows[b]?.[col] ?? "";
    if (!x.trim() || !y.trim()) return !x.trim() === !y.trim() ? a - b : !x.trim() ? 1 : -1;
    const nx = isNumeric(x);
    const ny = isNumeric(y);
    let r: number;
    if (nx && ny) r = toNumber(x) - toNumber(y);
    else if (nx !== ny) r = nx ? -1 : 1;
    else r = x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
    return r * dir || a - b;
  });
}
