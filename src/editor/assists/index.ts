/**
 * F1 — editor assists registry (docs/editor-plan.md). Each feature is its
 * own chunk, loaded the first time a file needs it, and lives in the tab's
 * `assists` compartment, so a settings change turns it on or off live.
 */
import type { CompletionSource } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { type FileCtx, fileCtx, isScript } from "./context";

export type { FileCtx };

/** Grammars with tags to rename. */
const TAG_LANGS = new Set(["html", "jsx", "tsx", "javascript", "typescript"]);

interface Assist {
  id: string;
  on: (c: FileCtx) => boolean;
  load: (c: FileCtx) => Promise<Extension>;
}

const project = (c: FileCtx) => c.source === "project";

const ASSISTS: Assist[] = [
  {
    id: "renameTag",
    on: (c) => c.settings["editor.autoRenameTag"] && !c.readOnly && TAG_LANGS.has(c.langId ?? ""),
    load: async () => (await import("./renameTag")).renameTag,
  },
  {
    id: "todo",
    on: (c) => c.settings["todo.enabled"],
    load: async (c) => (await import("./todoHighlight")).todoHighlight(c.settings["todo.tags"]),
  },
  {
    id: "blame",
    on: (c) => project(c) && c.settings["git.blame.inline"],
    load: async () => (await import("./blame")).inlineBlame,
  },
  {
    id: "gutter",
    on: (c) => project(c) && c.settings["git.gutter"],
    load: async () => (await import("./gitGutter")).gitGutter,
  },
  {
    id: "lint",
    on: (c) => project(c) && c.settings["lint.onSave"] !== "off",
    load: async () => (await import("./lintOnSave")).lintOnSave,
  },
  {
    id: "spell",
    on: (c) => c.settings["spell.enabled"],
    load: async (c) => (await import("./spell")).spellCheck(c.settings["spell.scope"]),
  },
  {
    id: "importCost",
    on: (c) => project(c) && c.settings["editor.importCost"] && isScript(c.langId),
    load: async () => (await import("./importCost")).importCost,
  },
  {
    id: "mergeConflicts",
    on: (c) => c.settings["editor.mergeConflicts"] && !c.readOnly,
    load: async () => (await import("./mergeConflict")).mergeConflict,
  },
  {
    id: "overviewRuler",
    on: (c) => c.settings["editor.overviewRuler"],
    load: async () => (await import("./overviewRuler")).overviewRuler,
  },
  {
    id: "stickyScroll",
    on: (c) => c.settings["editor.stickyScroll"] && !!c.langId,
    load: async () => (await import("./stickyScroll")).stickyScroll,
  },
  {
    id: "colorHighlight",
    on: (c) => c.settings["editor.colorHighlight"],
    load: async () => (await import("./colorHighlight")).colorHighlight,
  },
  {
    id: "indentRainbow",
    on: (c) => c.settings["editor.indentRainbow"],
    load: async () => (await import("./indentRainbow")).indentRainbow,
  },
  {
    id: "runtimeLogs",
    on: (c) => project(c) && c.settings["runtimeLogs.enabled"],
    load: async () => (await import("./runtimeLogs")).runtimeLogs,
  },
];

/** The assists for one file, per its settings. */
export async function assistsFor(c: FileCtx): Promise<Extension> {
  const s = c.settings;
  const wanted = ASSISTS.filter((a) => a.on(c));
  const lspOn = project(c) && s["lsp.enabled"] && !!c.langId;
  const [base, ...parts] = await Promise.all([
    Promise.all([import("./inlineHints"), import("./diagnostics")]),
    ...wanted.map((a) =>
      a.load(c).catch((e): Extension => {
        console.warn(`assist ${a.id}`, e);
        return [];
      }),
    ),
  ]);
  const [{ inlineHints }, { diagnosticsLayer }] = base;
  const out: Extension[] = [fileCtx.of(c), inlineHints, diagnosticsLayer(false), ...parts];

  let lspSource: CompletionSource | undefined;
  if (lspOn) {
    try {
      const lsp = await import("./lsp");
      out.push(lsp.lspClient);
      lspSource = lsp.lspCompletion;
    } catch (e) {
      console.warn("assist lsp", e);
    }
  }
  const words = s["editor.autocomplete"];
  const paths = s["editor.pathCompletion"] && project(c);
  if (!c.readOnly && (words || paths || lspSource)) {
    const { completion } = await import("./completion");
    out.push(completion({ words, paths, extra: lspSource ? [lspSource] : [] }));
  }
  return out;
}
