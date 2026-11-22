/**
 * Turns git hunks into rows for the diff viewer (features.md §8.3): line
 * numbers, unified and side-by-side layouts, and word-level change spans
 * (design 4a). Pure functions; no DOM.
 */
import { presentableDiff } from "@codemirror/merge";
import type { DiffHunk } from "../ipc";

export { hunkTargetLine } from "./hunks";

export type RowKind = "ctx" | "add" | "del";

export interface Row {
  kind: RowKind;
  text: string;
  /** Line number on the old side (ctx, del). */
  old?: number;
  /** Line number on the new side (ctx, add). */
  new?: number;
  /** Changed character ranges within `text` (word-level highlight). */
  words?: [number, number][];
  /** The line has no newline at the end of the file. */
  noEol?: boolean;
}

/** Change blocks larger than this skip word-level highlighting. */
const WORD_DIFF_MAX_CHARS = 10_000;

export function hunkRows(h: DiffHunk): Row[] {
  const rows: Row[] = [];
  let o = h.oldStart;
  let n = h.newStart;
  for (const line of h.lines) {
    const mark = line[0];
    const text = line.slice(1);
    if (mark === "\\") {
      const last = rows.at(-1);
      if (last) last.noEol = true;
    } else if (mark === "+") rows.push({ kind: "add", text, new: n++ });
    else if (mark === "-") rows.push({ kind: "del", text, old: o++ });
    else rows.push({ kind: "ctx", text, old: o++, new: n++ });
  }
  addWordDiffs(rows);
  return rows;
}

/** Runs of removed lines directly followed by added lines. */
function changeBlocks(rows: Row[]): { del: Row[]; add: Row[] }[] {
  const blocks: { del: Row[]; add: Row[] }[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i]?.kind !== "del") {
      i++;
      continue;
    }
    const del: Row[] = [];
    const add: Row[] = [];
    while (rows[i]?.kind === "del") del.push(rows[i++] as Row);
    while (rows[i]?.kind === "add") add.push(rows[i++] as Row);
    if (add.length) blocks.push({ del, add });
  }
  return blocks;
}

const WORD = /[\p{L}\p{N}_$]/u;
const isWord = (c: string | undefined) => c !== undefined && WORD.test(c);

/** Grow a range so it never cuts a word in half ("100" → "30", not "10" → "3"). */
function widen(text: string, a: number, b: number): [number, number] {
  if (isWord(text[a]) && isWord(text[a - 1])) while (a > 0 && isWord(text[a - 1])) a--;
  if (isWord(text[b - 1]) && isWord(text[b])) while (b < text.length && isWord(text[b])) b++;
  return [a, b];
}

/** Sort and join overlapping or touching ranges. */
function merge(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Split [from, to) of the joined text back onto its lines. */
function assign(lines: Row[], from: number, to: number) {
  let start = 0;
  for (const row of lines) {
    const end = start + row.text.length;
    const a = Math.max(from, start);
    const b = Math.min(to, end);
    if (a < b) {
      row.words ??= [];
      row.words.push(widen(row.text, a - start, b - start));
    }
    start = end + 1; // the "\n" between lines
  }
}

function addWordDiffs(rows: Row[]) {
  for (const { del, add } of changeBlocks(rows)) {
    const a = del.map((r) => r.text).join("\n");
    const b = add.map((r) => r.text).join("\n");
    if (a.length + b.length > WORD_DIFF_MAX_CHARS) continue;
    for (const c of presentableDiff(a, b, { scanLimit: 500, timeout: 50 })) {
      if (c.fromA < c.toA) assign(del, c.fromA, c.toA);
      if (c.fromB < c.toB) assign(add, c.fromB, c.toB);
    }
    // A line that changed almost entirely reads better with just the line tint.
    for (const row of [...del, ...add]) {
      if (row.words) row.words = merge(row.words);
      const changed = row.words?.reduce((s, [x, y]) => s + y - x, 0) ?? 0;
      if (row.text.trim().length === 0 || changed >= row.text.length * 0.8) delete row.words;
    }
  }
}

export interface SplitRow {
  left?: Row;
  right?: Row;
}

/** Side-by-side: context on both sides; removed lines paired with added ones. */
export function splitRows(rows: Row[]): SplitRow[] {
  const out: SplitRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i] as Row;
    if (row.kind === "ctx") {
      out.push({ left: row, right: row });
      i++;
      continue;
    }
    const del: Row[] = [];
    const add: Row[] = [];
    while (rows[i]?.kind === "del") del.push(rows[i++] as Row);
    while (rows[i]?.kind === "add") add.push(rows[i++] as Row);
    for (let k = 0; k < Math.max(del.length, add.length); k++)
      out.push({ left: del[k], right: add[k] });
  }
  return out;
}

/** "Lines 20–28" range of a hunk on the new side. */
export function hunkRange(h: DiffHunk): string {
  const start = Math.max(1, h.newStart);
  const end = start + Math.max(0, h.newLines - 1);
  return h.newLines <= 1 ? `Line ${start}` : `Lines ${start}–${end}`;
}

export function hunkCounts(h: DiffHunk): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of h.lines) {
    if (l[0] === "+") added++;
    else if (l[0] === "-") removed++;
  }
  return { added, removed };
}

const GENERATED = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)bun\.lockb?$/,
  /(^|\/)Cargo\.lock$/,
  /(^|\/)go\.sum$/,
  /(^|\/)poetry\.lock$/,
  /(^|\/)uv\.lock$/,
  /(^|\/)Pipfile\.lock$/,
  /(^|\/)Gemfile\.lock$/,
  /(^|\/)composer\.lock$/,
  /\.min\.(js|css)$/,
  /\.map$/,
];

/** Lock files and minified output: collapsed by default (design 4b). */
export function isGenerated(path: string): boolean {
  return GENERATED.some((re) => re.test(path));
}

/** Lines shown before a diff is collapsed. */
export const LARGE_DIFF_LINES = 2000;
/** Generated files collapse at a lower size. */
export const GENERATED_DIFF_LINES = 200;
/** "Load first N lines" of a collapsed diff. */
export const PARTIAL_LINES = 500;

export function diffLineCount(hunks: DiffHunk[]): number {
  return hunks.reduce((s, h) => s + h.lines.length, 0);
}
