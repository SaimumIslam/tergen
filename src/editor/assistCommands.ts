/**
 * Commands for the editor assists (docs/editor-plan.md): format, problems,
 * language-server navigation, todos. The assist code itself loads lazily.
 */
import { setSidebarTab, setSidebarVisible, showToast } from "../app/state";
import type { Command } from "../commands/registry";
import { openLocalHistory } from "../git/localHistoryOpen";
import { settings } from "../settings/store";
import { problemCount } from "./problems";
import { activeTab, editorView, formatTab } from "./tabs";

const projectText = () => {
  const t = activeTab();
  return t?.kind === "text" && t.source === "project" ? t : undefined;
};

const withLint = async (fn: (m: typeof import("@codemirror/lint")) => void) => {
  const v = editorView();
  if (v) fn(await import("@codemirror/lint"));
};

/** The diagnostic on the cursor line (the first, most severe). */
async function problemAtCursor(): Promise<{ line: number; message: string } | null> {
  const v = editorView();
  if (!v) return null;
  const { forEachDiagnostic } = await import("@codemirror/lint");
  const line = v.state.doc.lineAt(v.state.selection.main.head);
  const rank = { error: 0, warning: 1, info: 2, hint: 3 } as const;
  let best: { sev: number; message: string } | null = null;
  forEachDiagnostic(v.state, (d, from) => {
    if (from < line.from || from > line.to) return;
    const sev = rank[d.severity];
    const msg = `${d.severity}: ${d.message}${d.source ? ` (${d.source})` : ""}`;
    if (!best || sev < best.sev) best = { sev, message: msg };
  });
  const b = best as { sev: number; message: string } | null;
  return b ? { line: line.number, message: b.message } : null;
}

export const assistCommands: Command[] = [
  {
    id: "editor.formatDocument",
    category: "Editor",
    title: "Format Document",
    enabled: () => !!projectText() && !projectText()?.readOnly,
    run: async () => {
      const t = projectText();
      if (t) await formatTab(t.id);
    },
  },
  {
    id: "editor.nextProblem",
    category: "Editor",
    title: "Go to Next Problem",
    enabled: () => activeTab()?.kind === "text",
    run: () => withLint((m) => m.nextDiagnostic(editorView() as never)),
  },
  {
    id: "editor.previousProblem",
    category: "Editor",
    title: "Go to Previous Problem",
    enabled: () => activeTab()?.kind === "text",
    run: () => withLint((m) => m.previousDiagnostic(editorView() as never)),
  },
  {
    id: "editor.showProblems",
    category: "Editor",
    title: "Show Problems in File",
    enabled: () => activeTab()?.kind === "text",
    run: () => withLint((m) => m.openLintPanel(editorView() as never)),
  },
  {
    id: "agent.sendProblem",
    category: "Agent",
    title: "Send Problem to Agent",
    enabled: () => !!projectText() && !!problemCount(activeTab()?.id),
    run: async () => {
      const t = projectText();
      const p = await problemAtCursor();
      if (!t || !p) {
        showToast("No problem on this line.", "info");
        return;
      }
      const { sendProblem } = await import("../terminal/send");
      sendProblem(t.path, p.line, p.message);
    },
  },
  {
    id: "editor.goToDefinition",
    category: "Editor",
    title: "Go to Definition",
    enabled: () => !!projectText() && settings()["lsp.enabled"],
    run: async () => {
      const v = editorView();
      if (v) await (await import("./assists/lsp")).goToDefinition(v);
    },
  },
  {
    id: "editor.findReferences",
    category: "Editor",
    title: "Find References",
    enabled: () => !!projectText() && settings()["lsp.enabled"],
    run: async () => {
      const v = editorView();
      if (v) await (await import("./assists/lsp")).findReferences(v);
    },
  },
  {
    id: "lsp.stopAll",
    category: "Language Servers",
    title: "Stop All Language Servers",
    enabled: () => settings()["lsp.enabled"],
    run: async () => {
      await (await import("./assists/lsp")).stopAllServers();
    },
  },
  {
    id: "editor.nextConflict",
    category: "Editor",
    title: "Go to Next Merge Conflict",
    enabled: () => activeTab()?.kind === "text" && settings()["editor.mergeConflicts"],
    run: async () => {
      const v = editorView();
      if (v && !(await import("./assists/mergeConflict")).nextConflict(v))
        showToast("No merge conflicts in this file.", "info");
    },
  },
  ...(
    [
      ["current", "Current"],
      ["incoming", "Incoming"],
      ["both", "Both"],
    ] as const
  ).map(
    ([choice, label]): Command => ({
      id: `editor.acceptAll${label}`,
      category: "Editor",
      title: `Merge Conflict: Accept All ${label}`,
      enabled: () =>
        activeTab()?.kind === "text" &&
        !activeTab()?.readOnly &&
        settings()["editor.mergeConflicts"],
      run: async () => {
        const v = editorView();
        if (!v) return;
        const n = (await import("./assists/mergeConflict")).acceptAll(v, choice);
        showToast(
          n ? `Resolved ${n} conflict${n === 1 ? "" : "s"}.` : "No merge conflicts in this file.",
          "info",
        );
      },
    }),
  ),
  {
    id: "editor.localHistory",
    category: "File",
    title: "Open Local History",
    enabled: () => !!projectText() && settings()["localHistory.enabled"],
    run: async () => {
      const t = projectText();
      if (t) openLocalHistory(t.path);
    },
  },
  {
    id: "todos.show",
    category: "View",
    title: "Show Todos",
    enabled: () => settings()["todo.enabled"],
    run: () => {
      setSidebarTab("todos");
      setSidebarVisible(true);
    },
  },
];
