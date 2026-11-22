/**
 * Plan card model (plan.md Phase 7): turn the Markdown plan an agent asks
 * approval for into a title and a checklist, and flag risky steps by rule
 * (package installs / manifest edits, secret files, shell commands). Pure,
 * so it is unit-tested.
 */

export type Risk = "packages" | "secrets" | "command";

export interface PlanStep {
  text: string;
  /** File-like tokens mentioned in the step. */
  files: string[];
  risks: Risk[];
  /** Nesting level (0 = top). */
  depth: number;
}

export interface ParsedPlan {
  title: string;
  steps: PlanStep[];
  /** Plan text without list items (shown when there are no steps). */
  summary: string;
}

export const RISK_LABEL: Record<Risk, string> = {
  packages: "installs packages",
  secrets: "touches secrets",
  command: "runs a command",
};

const MANIFESTS =
  /(^|[\s`'"/(])(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.toml|Cargo\.lock|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|go\.mod|go\.sum|Gemfile(\.lock)?|composer\.json|pom\.xml|build\.gradle(\.kts)?|Package\.swift|Podfile)\b/i;
const INSTALL =
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|up|upgrade)\b|\bnpx\s|\bpip3?\s+install\b|\buv\s+(add|pip\s+install)\b|\bpoetry\s+add\b|\bcargo\s+(add|install|update)\b|\bgo\s+(get|install)\b|\bgem\s+install\b|\bbundle\s+(add|install)\b|\bbrew\s+install\b|\bapt(-get)?\s+install\b|\bcomposer\s+(require|install)\b|\b(install|add|upgrade|bump)\s+(the\s+)?(dependency|dependencies|package|packages|deps)\b/i;
const SECRETS =
  /(^|[\s`'"/(])\.env(\.[\w-]+)?\b|\b(secrets?|credentials?|api[\s_-]?keys?|private[\s_-]?keys?|access[\s_-]?tokens?)\b|\.(pem|key|p12|pfx)\b|\bid_(rsa|ed25519)\b|\.npmrc\b|\.netrc\b/i;
const COMMAND =
  /\brm\s+-[a-z]*r|\bsudo\b|\bcurl\b[^\n|]*\|\s*(ba|z)?sh\b|\bgit\s+(push|reset\s+--hard|clean|rebase|checkout\s+--|branch\s+-D)\b|\bchmod\b|\bchown\b|\bdrop\s+(table|database)\b|\btruncate\s+table\b|\b(run|apply|execute)\s+(the\s+)?(db\s+|database\s+)?migrations?\b|\bmigrate\b|\bdocker\s+(rm|system\s+prune)\b|\bkill(all)?\s|\bmkfs\b|\bdd\s+if=/i;

export function risksOf(text: string): Risk[] {
  const out: Risk[] = [];
  if (INSTALL.test(text) || MANIFESTS.test(text)) out.push("packages");
  if (SECRETS.test(text)) out.push("secrets");
  if (COMMAND.test(text)) out.push("command");
  return out;
}

const FILE_TOKEN =
  /`([^`\s]+\.[A-Za-z0-9]{1,8}(?::\d+)?)`|(?<![\w/.-])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8})\b/g;

function filesOf(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(FILE_TOKEN)) {
    const f = (m[1] ?? m[2] ?? "").replace(/:\d+$/, "");
    if (f && !/^https?:/.test(f)) found.add(f);
  }
  return [...found].slice(0, 4);
}

/** Strip Markdown emphasis and checkbox markers for display. */
function clean(text: string): string {
  return text
    .replace(/^\[[ xX]\]\s*/, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .trim();
}

const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;

export function parsePlan(markdown: string): ParsedPlan {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let title = "";
  const steps: PlanStep[] = [];
  const summary: string[] = [];
  let inFence = false;
  let last: PlanStep | undefined;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      // Code inside a step (commands) belongs to it for risk checks.
      continue;
    }
    if (inFence) {
      if (last) {
        for (const r of risksOf(line)) if (!last.risks.includes(r)) last.risks.push(r);
      } else summary.push(line);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      if (!title) title = clean(h[1] ?? "");
      last = undefined;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const text = clean(item[2] ?? "");
      if (!text) continue;
      const depth = Math.min(2, Math.floor((item[1] ?? "").replace(/\t/g, "  ").length / 2));
      last = { text, files: filesOf(text), risks: risksOf(text), depth };
      steps.push(last);
      continue;
    }
    if (line.trim() && last && /^\s{2,}/.test(line)) {
      // Continuation of a list item.
      last.text += ` ${clean(line)}`;
      for (const r of risksOf(line)) if (!last.risks.includes(r)) last.risks.push(r);
      continue;
    }
    if (line.trim()) {
      last = undefined;
      summary.push(line.trim());
    }
  }
  if (!title) {
    const first = summary.shift();
    title = first ? clean(first) : "Plan";
  }
  return { title, steps, summary: summary.join("\n") };
}
