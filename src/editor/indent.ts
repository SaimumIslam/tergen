/** Guess a file's indentation so edits match it (falls back to settings). */
export interface Indent {
  tabs: boolean;
  size: number;
}

const SAMPLE_LINES = 2000;

export function detectIndent(text: string, fallback: Indent): Indent {
  let tabLines = 0;
  let spaceLines = 0;
  // Histogram of indentation increases between consecutive lines.
  const deltas = new Map<number, number>();
  let prev = 0;
  let n = 0;
  for (const line of text.split("\n", SAMPLE_LINES)) {
    if (++n > SAMPLE_LINES) break;
    if (!line.trim()) continue;
    if (line.startsWith("\t")) {
      tabLines++;
      prev = 0;
      continue;
    }
    const spaces = /^ */.exec(line)?.[0].length ?? 0;
    // A lone space before `*` is a block-comment continuation, not indentation.
    if (spaces > 0 && !(spaces % 2 === 1 && line.trimStart().startsWith("*"))) spaceLines++;
    const d = spaces - prev;
    if (d >= 2 && d <= 8) deltas.set(d, (deltas.get(d) ?? 0) + 1);
    prev = spaces;
  }
  if (tabLines === 0 && spaceLines === 0) return fallback;
  if (tabLines > spaceLines) return { tabs: true, size: fallback.size };
  let best = fallback.size;
  let bestCount = 0;
  for (const [d, c] of deltas) {
    if (c > bestCount || (c === bestCount && d < best)) {
      best = d;
      bestCount = c;
    }
  }
  return { tabs: false, size: bestCount ? best : fallback.size };
}
