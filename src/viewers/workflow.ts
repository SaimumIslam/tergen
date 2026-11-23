/**
 * GitHub Actions (and Gitea / Forgejo) workflow → pipeline, for the
 * Pipeline view. Only the file is read: run history would need the hosting
 * API, which is out of scope (features.md §15).
 */
import {
  type Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  type Node,
  parseDocument,
} from "yaml";

export interface WorkflowStep {
  label: string;
  kind: "uses" | "run" | "other";
  /** `if:` condition. */
  cond: string | null;
  line: number;
}

export interface WorkflowJob {
  id: string;
  name: string;
  needs: string[];
  runsOn: string;
  cond: string | null;
  /** "node: 3 × os: 2" */
  matrix: string | null;
  services: string[];
  /** Reusable workflow (`uses:` on the job). */
  uses: string | null;
  steps: WorkflowStep[];
  line: number;
}

export interface WorkflowTrigger {
  event: string;
  detail: string;
  line: number;
}

export interface Workflow {
  name: string;
  triggers: WorkflowTrigger[];
  jobs: WorkflowJob[];
  /** Jobs by `needs` depth: column 0 needs nothing. */
  columns: WorkflowJob[][];
  /** Needs that point at no job, or cycles. */
  problems: string[];
}

export type WorkflowParse =
  | { ok: true; workflow: Workflow }
  | { ok: false; error: string; line: number | null };

/** The document being read, so aliases (`*steps`) can be followed. */
let doc: Document | null = null;
const deref = (n: unknown): unknown => {
  if (isAlias(n) && doc) {
    try {
      return n.resolve(doc) ?? n;
    } catch {
      return n;
    }
  }
  return n;
};

const str = (node: unknown): string => {
  const n = deref(node);
  if (isScalar(n)) return n.value == null ? "" : String(n.value);
  if (isSeq(n)) return n.items.map(str).join(", ");
  if (isMap(n)) return n.items.map((p) => str(p.key)).join(", ");
  return "";
};

function get(node: unknown, key: string): Node | undefined {
  const map = deref(node);
  if (!isMap(map)) return undefined;
  const pair = map.items.find((p) => str(p.key) === key);
  return (deref(pair?.value) ?? undefined) as Node | undefined;
}

export function parseWorkflow(text: string): WorkflowParse {
  const lc = new LineCounter();
  doc = parseDocument(text, { lineCounter: lc, prettyErrors: false, uniqueKeys: false });
  try {
    return read(doc, lc);
  } finally {
    doc = null;
  }
}

function read(doc: Document, lc: LineCounter): WorkflowParse {
  const err = doc.errors[0];
  if (err) {
    const at = err.pos?.[0];
    const line = at == null ? null : lc.linePos(at).line;
    return { ok: false, error: err.message.split("\n")[0] ?? "Invalid YAML", line };
  }
  const lineOf = (n: unknown): number => {
    const r = (n as { range?: [number, number, number] } | null)?.range;
    return r ? lc.linePos(r[0]).line : 1;
  };
  const root = doc.contents;
  if (!isMap(root)) return { ok: false, error: "The workflow isn't a YAML mapping.", line: 1 };

  // `on` may parse as the boolean true in YAML 1.1; the yaml lib uses 1.2, but be safe.
  const onPair = root.items.find((p) => {
    const k = isScalar(p.key) ? p.key.value : null;
    return k === "on" || k === true;
  });
  const triggers: WorkflowTrigger[] = [];
  const on = deref(onPair?.value);
  if (isScalar(on)) triggers.push({ event: str(on), detail: "", line: lineOf(on) });
  else if (isSeq(on))
    for (const item of on.items)
      triggers.push({ event: str(item), detail: "", line: lineOf(item) });
  else if (isMap(on))
    for (const p of on.items) {
      const v = deref(p.value);
      const branches = get(v, "branches") ?? get(v, "tags");
      const cron = isSeq(v) ? v.items.map((x) => str(get(x, "cron"))).filter(Boolean) : [];
      const types = get(v, "types");
      const detail = branches
        ? str(branches)
        : cron.length
          ? cron.join(", ")
          : types
            ? str(types)
            : "";
      triggers.push({ event: str(p.key), detail, line: lineOf(p.key) });
    }

  const jobs: WorkflowJob[] = [];
  const jobsNode = get(root, "jobs");
  if (isMap(jobsNode)) {
    for (const p of jobsNode.items) {
      const id = str(p.key);
      const j = deref(p.value);
      const needsNode = get(j, "needs");
      const needs = isSeq(needsNode) ? needsNode.items.map(str) : needsNode ? [str(needsNode)] : [];
      const matrixNode = get(get(j, "strategy"), "matrix");
      let matrix: string | null = null;
      if (isMap(matrixNode)) {
        const dims = matrixNode.items
          .filter((m) => isSeq(deref(m.value)) && !["include", "exclude"].includes(str(m.key)))
          .map((m) => `${str(m.key)}: ${(deref(m.value) as { items: unknown[] }).items.length}`);
        matrix = dims.length ? dims.join(" × ") : "matrix";
      } else if (matrixNode) matrix = str(matrixNode) || "matrix";
      const stepsNode = get(j, "steps");
      const steps: WorkflowStep[] = isSeq(stepsNode)
        ? stepsNode.items.map((item) => {
            const s = deref(item);
            const name = str(get(s, "name"));
            const uses = str(get(s, "uses"));
            const run = str(get(s, "run"));
            const firstRun = run.split("\n").find((l) => l.trim()) ?? "";
            const label = name || uses || firstRun.trim() || "step";
            const cond = str(get(s, "if")) || null;
            return { label, kind: uses ? "uses" : run ? "run" : "other", cond, line: lineOf(s) };
          })
        : [];
      const services = get(j, "services");
      jobs.push({
        id,
        name: str(get(j, "name")) || id,
        needs,
        runsOn: str(get(j, "runs-on")),
        cond: str(get(j, "if")) || null,
        matrix,
        services: isMap(services) ? services.items.map((s) => str(s.key)) : [],
        uses: str(get(j, "uses")) || null,
        steps,
        line: lineOf(p.key),
      });
    }
  }

  const { columns, problems } = layout(jobs);
  return {
    ok: true,
    workflow: { name: str(get(root, "name")), triggers, jobs, columns, problems },
  };
}

/** Columns by dependency depth. Unknown needs are ignored; cycles go last. */
export function layout(jobs: WorkflowJob[]): { columns: WorkflowJob[][]; problems: string[] } {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const problems: string[] = [];
  for (const j of jobs)
    for (const n of j.needs)
      if (!byId.has(n)) problems.push(`${j.id} needs "${n}", which isn't a job in this file.`);
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  let cyclic = false;
  const visit = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) {
      cyclic = true;
      return 0;
    }
    visiting.add(id);
    const j = byId.get(id);
    let d = 0;
    for (const n of j?.needs ?? []) if (byId.has(n)) d = Math.max(d, visit(n) + 1);
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const j of jobs) visit(j.id);
  if (cyclic) problems.push("Some jobs need each other in a cycle; GitHub won't run them.");
  const columns: WorkflowJob[][] = [];
  for (const j of jobs) {
    const d = depth.get(j.id) ?? 0;
    while (columns.length <= d) columns.push([]);
    columns[d]?.push(j);
  }
  return { columns, problems };
}
