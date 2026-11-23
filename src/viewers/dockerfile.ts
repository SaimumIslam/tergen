/** Dockerfile → build stages, for the Layers view. */

export interface DockerInstruction {
  /** Upper-cased: FROM, RUN, COPY… */
  ins: string;
  /** Arguments with line continuations joined. */
  arg: string;
  /** 1-based line the instruction starts on. */
  line: number;
}

export interface DockerStage {
  /** `AS` name, or "stage N". */
  name: string;
  base: string;
  platform: string | null;
  line: number;
  rows: DockerInstruction[];
}

export interface DockerSummary {
  stages: DockerStage[];
  instructions: number;
  finalBase: string;
  exposes: string[];
  /** CMD / ENTRYPOINT of the final stage. */
  runs: string;
  user: string | null;
  hints: { text: string; line: number }[];
}

/** Instructions, with `\` (or the `# escape=` directive's char) continuations joined. */
export function dockerInstructions(text: string): DockerInstruction[] {
  const lines = text.split(/\r?\n/);
  let escapeChar = "\\";
  // Parser directives only appear before the first instruction or comment.
  for (const l of lines) {
    const m = /^#\s*escape\s*=\s*(\S)\s*$/i.exec(l);
    if (m?.[1]) {
      escapeChar = m[1];
      break;
    }
    if (!/^#\s*\w+\s*=/.test(l)) break;
  }
  const out: DockerInstruction[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i] ?? "";
    const start = i;
    i++;
    const t = raw.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = [t];
    let cur = t;
    // Heredocs (RUN <<EOF … EOF) run until the delimiter line.
    const heredoc = /<<-?\s*["']?(\w+)["']?/.exec(t);
    if (heredoc?.[1]) {
      const end = heredoc[1];
      while (i < lines.length && (lines[i] ?? "").trim() !== end) parts.push(lines[i++] ?? "");
      if (i < lines.length) parts.push(lines[i++] ?? "");
    } else {
      while (cur.endsWith(escapeChar) && i < lines.length) {
        parts[parts.length - 1] = cur.slice(0, -1).trimEnd();
        let next = lines[i++] ?? "";
        // Comment lines inside a continuation are dropped.
        while (/^\s*#/.test(next) && i < lines.length) next = lines[i++] ?? "";
        cur = next.trim();
        parts.push(cur);
      }
      // A continuation on the last line has nothing to join.
      if (cur.endsWith(escapeChar)) parts[parts.length - 1] = cur.slice(0, -1).trimEnd();
    }
    const joined = heredoc ? parts.join("\n") : parts.filter(Boolean).join(" ");
    const m = /^([A-Za-z]+)\s*(.*)$/s.exec(joined);
    if (!m) continue;
    out.push({ ins: (m[1] ?? "").toUpperCase(), arg: (m[2] ?? "").trim(), line: start + 1 });
  }
  return out;
}

export function parseDockerfile(text: string): DockerSummary {
  const stages: DockerStage[] = [];
  let cur: DockerStage | null = null;
  const all = dockerInstructions(text);
  for (const row of all) {
    if (row.ins === "FROM") {
      const words = row.arg.split(/\s+/);
      let platform: string | null = null;
      while (words[0]?.startsWith("--")) {
        const flag = words.shift() ?? "";
        if (flag.startsWith("--platform=")) platform = flag.slice(11);
      }
      const base = words[0] ?? "";
      const asIdx = words.findIndex((w) => w.toLowerCase() === "as");
      const name = asIdx > 0 ? (words[asIdx + 1] ?? "") : "";
      cur = {
        name: name || `stage ${stages.length + 1}`,
        base,
        platform,
        line: row.line,
        rows: [],
      };
      stages.push(cur);
      continue;
    }
    cur?.rows.push(row);
  }
  const last = stages.at(-1);
  const finalRows = last?.rows ?? [];
  const exposes = finalRows.filter((r) => r.ins === "EXPOSE").flatMap((r) => r.arg.split(/\s+/));
  const pick = (ins: string) => finalRows.filter((r) => r.ins === ins).at(-1)?.arg ?? "";
  const run = [pick("ENTRYPOINT"), pick("CMD")].filter(Boolean).map(execForm).join(" ");
  const user = finalRows.filter((r) => r.ins === "USER").at(-1)?.arg ?? null;

  const names = new Set(stages.map((s) => s.name.toLowerCase()));
  const hints: { text: string; line: number }[] = [];
  for (const s of stages) {
    const b = s.base;
    if (!b || b.toLowerCase() === "scratch" || names.has(b.toLowerCase()) || b.includes("$"))
      continue;
    if (b.includes("@sha256:")) continue;
    const tag = /:([\w.-]+)$/.exec(b.split("/").pop() ?? "")?.[1];
    if (!tag || tag === "latest")
      hints.push({
        text: `${b} has no fixed tag, so builds change whenever the image is updated.`,
        line: s.line,
      });
    else
      hints.push({
        text: `${b} isn't pinned to a digest, so builds may change when the tag moves.`,
        line: s.line,
      });
  }
  if (last && !user && last.base.toLowerCase() !== "scratch" && !/distroless/.test(last.base))
    hints.push({
      text: "The final stage has no USER, so the container runs as root.",
      line: last.line,
    });

  return {
    stages,
    instructions: all.length,
    finalBase: last?.base ?? "",
    exposes,
    runs: run,
    user,
    hints,
  };
}

/** `["node", "dist/server.js"]` → `node dist/server.js`. */
function execForm(arg: string): string {
  const t = arg.trim();
  if (!t.startsWith("[")) return t;
  try {
    const list = JSON.parse(t);
    if (Array.isArray(list)) return list.map(String).join(" ");
  } catch {
    // not valid JSON: shown as written
  }
  return t;
}
