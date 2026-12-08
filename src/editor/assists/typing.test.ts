/**
 * Typing latency with the assists on (editor-plan.md §6): 200 keystrokes in
 * a 5,000-line TSX file. Covers the parts that run per keystroke: tag
 * rename, hint and diagnostic fields, blame line tracking. (ViewPlugins only
 * schedule work on keystrokes; they're debounced and need a DOM.)
 */
import { history } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../ipc", () => ({ ipc: {}, EVENTS: {}, listen: async () => () => {} }));
vi.mock("../../ipc/assists", () => ({ assistsIpc: {} }));
vi.mock("../../app/state", () => ({ showToast: () => {} }));
vi.mock("../../git/store", () => ({ gitVersion: () => 0 }));
vi.mock("../../layout/Menu", () => ({ showMenu: () => {} }));
vi.mock("../tabs", () => ({ onSaved: () => () => {}, tabs: () => [] }));
vi.mock("../problems", () => ({ setProblemCount: () => {} }));

const { renameTag } = await import("./renameTag");
const { inlineHints, setHints } = await import("./inlineHints");
const { diagnosticsLayer, publishDiagnostics } = await import("./diagnostics");
const { blameField } = await import("./blame");

function bigTsx(lines: number): string {
  const out: string[] = ["export function App() {", "  return ("];
  for (let i = 0; out.length < lines - 3; i++) {
    out.push(`    <div className="row-${i}"><span>{value${i}}</span></div>`);
  }
  out.push("  );", "}");
  return out.join("\n");
}

function makeState(withAssists: boolean, parsed = true): EditorState {
  let state = EditorState.create({
    doc: bigTsx(5000),
    extensions: [
      parsed ? javascript({ jsx: true, typescript: true }) : [],
      history(),
      withAssists ? [renameTag, inlineHints, diagnosticsLayer(false), blameField] : [],
    ],
  });
  if (parsed) ensureSyntaxTree(state, state.doc.length, 10_000);
  if (!withAssists) return state;
  // Some hints and diagnostics, like a real file.
  const hints = Array.from({ length: 200 }, (_, i) => ({
    pos: state.doc.line(i * 20 + 1).from,
    kind: "cost" as const,
    text: "1k",
  }));
  state = state.update({ effects: setHints.of({ source: "cost", hints }) }).state;
  const diags = Array.from({ length: 200 }, (_, i) => {
    const l = state.doc.line(i * 20 + 5);
    return { from: l.from, to: l.from + 4, severity: "warning" as const, message: "x" };
  });
  return state.update(publishDiagnostics(state, "lint", diags)).state;
}

/** Types `n` keys inside a tag name mid-file; returns sorted ms per key. */
function typeKeys(state: EditorState, n: number): { state: EditorState; times: number[] } {
  let at = state.doc.line(2500).from + 5;
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    state = state.update({
      changes: { from: at, insert: "a" },
      selection: { anchor: at + 1 },
      userEvent: "input.type",
    }).state;
    times.push(performance.now() - t0);
    at++;
  }
  times.sort((a, b) => a - b);
  return { state, times };
}

const pct = (sorted: number[], p: number) => sorted[Math.floor(sorted.length * p)] ?? 0;

describe("typing latency", () => {
  it("assist state fields stay under 2 ms per keystroke (p95)", () => {
    // No grammar: what's measured is the assists' own fields.
    const warm = typeKeys(makeState(true, false), 100).state;
    const { times } = typeKeys(warm, 200);
    expect(pct(times, 0.95)).toBeLessThan(2);
  });

  // With the TSX grammar, whose incremental parse dominates and varies by
  // machine (in node it alone is near a frame), so the check is what the
  // assists add to it (median: p95 is GC noise in node). Slow: `pnpm test:perf`.
  it.skipIf(!process.env.TERGEN_PERF)(
    "add under 5 ms to a 5,000-line TSX file (median)",
    { timeout: 120_000 },
    () => {
      let base = typeKeys(makeState(false), 100).state;
      let full = typeKeys(makeState(true), 100).state;
      const b: number[] = [];
      const f: number[] = [];
      for (let round = 0; round < 4; round++) {
        const rb = typeKeys(base, 50);
        const rf = typeKeys(full, 50);
        base = rb.state;
        full = rf.state;
        b.push(...rb.times);
        f.push(...rf.times);
      }
      b.sort((x, y) => x - y);
      f.sort((x, y) => x - y);
      expect(pct(f, 0.5) - pct(b, 0.5)).toBeLessThan(5);
    },
  );
});
