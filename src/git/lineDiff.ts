/**
 * A unified, line-based diff of two texts, for Local History (feature 11).
 * Built on @codemirror/merge's chunks, so it loads with the dialog only.
 */
import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";

export interface DiffRow {
  kind: "hunk" | "ctx" | "add" | "del";
  text: string;
}

export interface LineDiff {
  rows: DiffRow[];
  added: number;
  removed: number;
}

const CONTEXT = 3;

/** Inclusive 1-based line range a chunk covers in one side, or null when empty. */
function lines(doc: Text, from: number, to: number): [number, number] | null {
  if (to <= from) return null;
  return [doc.lineAt(from).number, doc.lineAt(Math.min(to - 1, doc.length)).number];
}

export function lineDiff(before: string, after: string): LineDiff {
  const a = Text.of(before.split("\n"));
  const b = Text.of(after.split("\n"));
  const chunks = Chunk.build(a, b, { scanLimit: 20000, timeout: 1000 });
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  // Group chunks whose context would overlap into one hunk.
  type Part = { a: [number, number] | null; b: [number, number] | null; atA: number; atB: number };
  const parts: Part[] = chunks.map((c) => {
    const p: Part = {
      a: lines(a, c.fromA, c.toA),
      b: lines(b, c.fromB, c.toB),
      atA: a.lineAt(Math.min(c.fromA, a.length)).number,
      atB: b.lineAt(Math.min(c.fromB, b.length)).number,
    };
    // Chunks are whole lines: drop lines equal on both sides at their edges
    // (e.g. a line gaining a final newline).
    while (p.a && p.b && a.line(p.a[0]).text === b.line(p.b[0]).text) {
      p.atA++;
      p.atB++;
      p.a = p.a[0] < p.a[1] ? [p.a[0] + 1, p.a[1]] : null;
      p.b = p.b[0] < p.b[1] ? [p.b[0] + 1, p.b[1]] : null;
    }
    while (p.a && p.b && a.line(p.a[1]).text === b.line(p.b[1]).text) {
      p.a = p.a[0] < p.a[1] ? [p.a[0], p.a[1] - 1] : null;
      p.b = p.b[0] < p.b[1] ? [p.b[0], p.b[1] - 1] : null;
    }
    return p;
  });
  const endA = (p: Part) => (p.a ? p.a[1] : p.atA - 1);
  let i = 0;
  while (i < parts.length) {
    const first = parts[i] as Part;
    let j = i;
    let last = first;
    for (
      let next = parts[j + 1];
      next && next.atA - endA(last) <= CONTEXT * 2 + 1;
      next = parts[j + 1]
    ) {
      last = next;
      j++;
    }
    const startA = Math.max(1, first.atA - CONTEXT);
    const startB = Math.max(1, first.atB - (first.atA - startA));
    const stopA = Math.min(a.lines, endA(last) + CONTEXT);
    rows.push({ kind: "hunk", text: `@@ -${startA} +${startB} @@` });
    let lineA = startA;
    for (const p of parts.slice(i, j + 1)) {
      for (; lineA < p.atA; lineA++) rows.push({ kind: "ctx", text: a.line(lineA).text });
      if (p.a) {
        for (let n = p.a[0]; n <= p.a[1]; n++) rows.push({ kind: "del", text: a.line(n).text });
        removed += p.a[1] - p.a[0] + 1;
        lineA = p.a[1] + 1;
      }
      if (p.b) {
        for (let n = p.b[0]; n <= p.b[1]; n++) rows.push({ kind: "add", text: b.line(n).text });
        added += p.b[1] - p.b[0] + 1;
      }
    }
    for (; lineA <= stopA; lineA++) rows.push({ kind: "ctx", text: a.line(lineA).text });
    i = j + 1;
  }
  return { rows, added, removed };
}
